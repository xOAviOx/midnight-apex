import * as THREE from 'three';
import type { Ctx } from '../types';

// Reflect nearby façades in the player's clearcoat and glass. Only scenery
// participates in this pass. Refresh a single cube face per frame while moving.
const layer = 3;
export class CityReflections {
  private cube = new THREE.WebGLCubeRenderTarget(192, { type: THREE.HalfFloatType });
  private camera = new THREE.CubeCamera(1, 380, this.cube);
  private strength = { value: 0 };
  private face = 0;
  private last = new THREE.Vector3();
  private car?: THREE.Group;
  private initialized = false;

  private coat(material: THREE.MeshPhysicalMaterial, glass: boolean) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.cityCube = { value: this.cube.texture };
      shader.uniforms.cityAmount = this.strength;
      shader.fragmentShader =
        'uniform samplerCube cityCube; uniform float cityAmount;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        vec3 ray = inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
        vec3 reflected = textureCube(cityCube,ray).rgb;
        float grazing = pow(1.0-abs(dot(normalize(vViewPosition),normal)),3.0);
        outgoingLight += min(reflected,vec3(2.4)) * cityAmount * (${glass ? '0.24 + grazing * 0.44' : '0.048 + grazing * 0.21'});
        #include <opaque_fragment>
      `,
        );
    };
    material.customProgramCacheKey = () => (glass ? 'city-glass' : 'city-paint');
    material.needsUpdate = true;
  }

  render(ctx: Ctx) {
    if (!ctx.track.open) {
      this.strength.value = 0;
      return;
    }
    const { renderer, scene } = ctx;
    const { group, paint, glass } = ctx.racers.player.visual;
    if (!this.initialized) {
      scene.traverse((o) => {
        if (
          o.name === 'Architecture' ||
          o.name === 'sky' ||
          o instanceof THREE.HemisphereLight ||
          o instanceof THREE.DirectionalLight ||
          o.name === 'city-lamps'
        )
          o.layers.enable(layer);
      });
      this.camera.layers.set(layer);
      this.camera.coordinateSystem = renderer.coordinateSystem;
      this.camera.updateCoordinateSystem();
      this.initialized = true;
    }
    if (this.car !== group) {
      this.coat(paint, false);
      this.coat(glass, true);
      this.car = group;
    }
    const d = this.last.distanceTo(group.position);
    if (d < 0.1 && this.strength.value && this.face === 0) return;
    const fill = !this.strength.value || d > 28;
    this.strength.value = 1;
    this.last.copy(group.position);
    this.camera.position.copy(group.position).y += 1.4;
    this.camera.updateMatrixWorld();
    const target = renderer.getRenderTarget(),
      shadow = renderer.shadowMap.autoUpdate,
      auto = renderer.autoClear;
    try {
      renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = true;
      for (let i = 0; i < (fill ? 6 : 1); i++) {
        renderer.setRenderTarget(this.cube, this.face);
        renderer.render(scene, this.camera.children[this.face] as THREE.Camera);
        this.face = (this.face + 1) % 6;
      }
    } finally {
      renderer.setRenderTarget(target);
      renderer.shadowMap.autoUpdate = shadow;
      renderer.autoClear = auto;
    }
  }
}
