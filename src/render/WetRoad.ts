import { grade, ground } from '../world/Streets';
import * as THREE from 'three';
import type { Ctx } from '../types';

/** A small reflection buffer, mirrored in the local plane of the street.
 * The asphalt normal and roughness break up the reflection at grazing angles. */
export class WetRoad {
  private mirror = new THREE.PerspectiveCamera();
  private matrix = new THREE.Matrix4();
  private buffer!: THREE.WebGLRenderTarget;
  private hidden: THREE.Object3D[] = [];
  private direction = new THREE.Vector3();
  private normal = new THREE.Vector3();
  private point = new THREE.Vector3();

  refresh(ctx: Ctx) {
    this.hidden = [];
    ctx.scene.traverse((o) => {
      if (/^(road|ground|sidewalk|harbor|markings)/.test(o.name)) this.hidden.push(o);
    });
  }

  init(ctx: Ctx) {
    if (ctx.settings.qualityNum === 0) return;
    const width = ctx.settings.qualityNum >= 2 ? 640 : 384;
    this.buffer = new THREE.WebGLRenderTarget(width, width / 2, { type: THREE.HalfFloatType });
    this.refresh(ctx);
    const road = ctx.scene.getObjectByName('road') as THREE.Mesh;
    const mat = road.material as THREE.MeshStandardMaterial;
    const patch = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      patch.call(mat, shader, renderer);
      shader.uniforms.reflectedStreet = { value: this.buffer.texture };
      shader.uniforms.mirrorProjection = { value: this.matrix };
      shader.vertexShader =
        'uniform mat4 mirrorProjection; varying vec4 mirrorCoord;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          `
          #include <project_vertex>
          mirrorCoord = mirrorProjection * modelMatrix * vec4(transformed,1.);
        `,
        );
      shader.fragmentShader =
        'uniform sampler2D reflectedStreet; varying vec4 mirrorCoord;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
          vec2 uvReflect = 0.5 + 0.5 * mirrorCoord.xy / max(mirrorCoord.w,0.001);
          vec2 roughNoise = texture2D(normalMap,vNormalMapUv).xy - 0.5;
          float ripple = texture2D(roughnessMap,vRoughnessMapUv*0.28).g;
          uvReflect += roughNoise * vec2(0.022,0.095) + vec2(0.0,(ripple-0.56)*0.08);
          vec3 mirrorLight = texture2D(reflectedStreet,uvReflect).rgb;
          float fresnel = pow(1.0-clamp(dot(normal,normalize(vViewPosition)),0.0,1.0),3.0);
          float puddle = 1.-smoothstep(0.46,0.68,ripple+vRoughAdj);
          float visibility = 1.-smoothstep(36.,96.,mirrorCoord.w);
          float wet = visibility * (0.06 + 0.4*fresnel) * (0.4 + 0.68*puddle);
          outgoingLight = mix(outgoingLight, min(mirrorLight,vec3(4.0)),wet);
          #include <opaque_fragment>
        `,
        );
    };
    mat.needsUpdate = true;
  }

  render(ctx: Ctx) {
    if (!this.buffer) return;
    const { scene, renderer, camera, track } = ctx;
    const v = ctx.racers.player.vehicle;
    const cl = track.cl;
    const i = track.open ? 0 : track.findStation(v.position.x, v.position.z, v.hintT);
    this.normal.set(cl.nx[i], cl.ny[i], cl.nz[i]);
    this.point.set(cl.px[i], cl.py[i], cl.pz[i]);
    if (track.open) {
      const p = v.position,
        slope = grade(p, 0);
      this.normal.set(-slope.bank, 1, -slope.pitch).normalize();
      this.point.set(p.x, ground(p.x, p.z, p.y), p.z);
    }
    const m = this.mirror;
    m.position.copy(camera.position).sub(this.point).reflect(this.normal).add(this.point);
    m.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(this.normal).negate();
    m.lookAt(camera.getWorldDirection(this.direction).reflect(this.normal).add(m.position));
    m.projectionMatrix.copy(camera.projectionMatrix);
    m.projectionMatrix.elements[9] *= -1;
    m.updateMatrixWorld();
    this.matrix.multiplyMatrices(m.projectionMatrix, m.matrixWorldInverse);
    const target = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    const shadow = renderer.shadowMap.autoUpdate;
    this.hidden.forEach((o) => (o.visible = false));
    try {
      renderer.autoClear = true;
      renderer.shadowMap.autoUpdate = !ctx.sun?.shadow.map;
      renderer.setRenderTarget(this.buffer);
      renderer.render(scene, m);
    } finally {
      renderer.setRenderTarget(target);
      renderer.shadowMap.autoUpdate = shadow;
      renderer.autoClear = auto;
      this.hidden.forEach((o) => (o.visible = true));
    }
  }
}
