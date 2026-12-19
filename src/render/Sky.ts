import * as THREE from 'three';
import { System, type Ctx } from '../types';

/**
 * Blue-hour city sky: analytic gradient dome with an amber sunset band, a hot
 * afterglow around the sun's azimuth, a city-light horizon band and point
 * stars. Outputs SCENE-LINEAR HDR; the grade pass tone maps it. The same dome
 * is baked into a PMREM environment so car paint reflects the dusk.
 */

const SUN_AZ = 0.48;

const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
  gl_Position = p.xyww;
}
`;

const DOME_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform sampler2D dusk;
varying vec3 vDir;
void main() {
  vec3 dir = normalize(vDir);
  float az = atan(dir.x, dir.z) - atan(uSunDir.x, uSunDir.z);
  vec2 uv = vec2(0.5 + az / 6.2831853, 0.508 + asin(dir.y) / 3.1415926);
  vec3 col = texture2D(dusk, uv).rgb;
  // Blend the small exposure difference at the wrap behind the start grid.
  float edge = abs(fract(uv.x)-.5);
  col = mix(col,texture2D(dusk,vec2(1.-uv.x,uv.y)).rgb,.5*smoothstep(.46,.5,edge));
  float alignment = max(0., dot(dir, uSunDir));
  col *= 1.32 + 1.3 * pow(col.r, 4.);
  col += vec3(1.5,0.54,0.08) * pow(alignment, 360.);
  col += vec3(.025,.04,.07) * exp(-max(dir.y,0.) * 4.);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const FOG_COOL = new THREE.Color();
const FOG_WARM = new THREE.Color();

export class Sky implements System {
  private domeMat!: THREE.ShaderMaterial;
  private envScene = new THREE.Scene();
  private envRT: THREE.WebGLRenderTarget | null = null;
  private cubeRT: THREE.WebGLCubeRenderTarget | null = null;
  private key!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  private fog!: THREE.FogExp2;
  private readonly sunDirection = new THREE.Vector3();
  private readonly glowDir = new THREE.Vector3();
  private shadowExtent = 90;

  async init(ctx: Ctx): Promise<void> {
    const dusk = await new THREE.TextureLoader().loadAsync('/dusk.png');
    dusk.colorSpace = THREE.SRGBColorSpace;
    dusk.wrapS = THREE.RepeatWrapping;
    this.sunDirection.set(Math.sin(SUN_AZ), 0.66, Math.cos(SUN_AZ)).normalize();   // key light
    this.glowDir.set(Math.sin(SUN_AZ), 0.045, Math.cos(SUN_AZ)).normalize(); // afterglow
    ctx.sunDirection.copy(this.sunDirection);

    this.domeMat = new THREE.ShaderMaterial({
      vertexShader: DOME_VERT,
      fragmentShader: DOME_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      uniforms: {
        uSunDir: { value: this.glowDir.clone() },
        dusk: { value: dusk },
      },
    });

    const geo = new THREE.BoxGeometry(1, 1, 1);
    const dome = new THREE.Mesh(geo, this.domeMat);
    dome.name='sky';
    dome.frustumCulled = false;
    dome.renderOrder = -1000;
    ctx.scene.add(dome);
    const envDome = new THREE.Mesh(geo, this.domeMat);
    envDome.frustumCulled = false;
    this.envScene.add(envDome);

    // --- lights: cool key from the sunset side, warm/cool hemisphere ---
    this.key = new THREE.DirectionalLight(0xffc8a4, 1.75);
    this.key.position.copy(this.sunDirection).multiplyScalar(200);
    ctx.scene.add(this.key);
    ctx.scene.add(this.key.target);
    ctx.sun = this.key;

    if (ctx.settings.shadows) {
      const s = this.key.shadow;
      s.mapSize.setScalar(ctx.settings.qualityNum >= 3 ? 3072 : 2048);
      s.bias = -0.00035;
      s.normalBias = 0.055;
      s.camera.near = 10;
      s.camera.far = 520;
      this.setShadowExtent(this.shadowExtent);
    } else {
      this.key.castShadow = false;
    }

    this.hemi = new THREE.HemisphereLight(0xabcfff, 0x555869, 1.38);
    ctx.scene.add(this.hemi);

    // --- fog, warm toward the afterglow ---
    FOG_COOL.setRGB(0.075, 0.125, 0.20, THREE.LinearSRGBColorSpace);
    FOG_WARM.setRGB(0.42, 0.175, 0.11, THREE.LinearSRGBColorSpace);
    this.fog = new THREE.FogExp2(0x000000, 0.00265);
    ctx.scene.fog = this.fog;


  }

  private setShadowExtent(ext: number): void {
    this.shadowExtent = ext;
    const cam = this.key.shadow.camera;
    cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext;
    cam.updateProjectionMatrix();
    this.key.shadow.camera.updateProjectionMatrix();
  }

  private buildEnvironment(ctx: Ctx): void {
    const renderer = ctx.renderer;
    const size = ctx.settings.qualityNum >= 2 ? 512 : 256;
    if (!this.cubeRT || this.cubeRT.width !== size) {
      this.cubeRT?.dispose();
      this.cubeRT = new THREE.WebGLCubeRenderTarget(size, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        generateMipmaps: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    }
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = true;
    const cubeCam = new THREE.CubeCamera(0.2, 1800, this.cubeRT);
    cubeCam.position.copy(ctx.track.sample(0.018)).y += 1.65;
    cubeCam.update(renderer, ctx.scene);
    renderer.autoClear = prevAutoClear;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const rt = pmrem.fromCubemap(this.cubeRT.texture, this.envRT ?? null);
    pmrem.dispose();
    this.envRT?.dispose();
    this.envRT = rt;
    ctx.envMap = rt.texture;
    ctx.scene.environment = rt.texture;
    ctx.scene.environmentIntensity = 1.18;
  }

  update(ctx: Ctx, _dt: number): void {

    this.key.castShadow = ctx.settings.shadows;

    // follow the player with the shadow frustum, texel-snapped in light space
    const focus = ctx.race?.player?.position ?? ctx.camera.position;
    const ext = this.shadowExtent;
    const texel = (ext * 2) / this.key.shadow.mapSize.width;
    const lightRight = new THREE.Vector3().crossVectors(
      new THREE.Vector3(0, 1, 0), this.sunDirection).normalize();
    const lightUp = new THREE.Vector3().crossVectors(
      this.sunDirection, lightRight).normalize();
    const snapped = focus.clone();
    const rx = snapped.dot(lightRight), ry = snapped.dot(lightUp);
    snapped.addScaledVector(lightRight, Math.round(rx / texel) * texel - rx);
    snapped.addScaledVector(lightUp, Math.round(ry / texel) * texel - ry);
    this.key.position.copy(snapped).addScaledVector(this.sunDirection, 240);
    this.key.target.position.copy(snapped);
    this.key.target.updateMatrixWorld();

    // per-azimuth fog colour: warm toward the afterglow, cool away from it
    const fwd = ctx.camera.getWorldDirection(_v);
    const w = 0.5 + 0.5 * (fwd.x * this.glowDir.x + fwd.z * this.glowDir.z);
    const t = Math.pow(THREE.MathUtils.clamp(w, 0, 1), 1.6);
    this.fog.color.copy(FOG_COOL).lerp(FOG_WARM, t * 0.85);
  }

  refreshEnvironment(ctx: Ctx): void { this.buildEnvironment(ctx); }

  dispose(): void {
    this.envRT?.dispose();
    this.cubeRT?.dispose();
    this.domeMat?.dispose();
  }
}

const _v = new THREE.Vector3();
