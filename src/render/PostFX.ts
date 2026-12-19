import * as THREE from 'three';
import {
  BloomEffect, BlendFunction, DepthOfFieldEffect, Effect, EffectAttribute,
  EffectComposer, EffectPass, EdgeDetectionMode, RenderPass, SMAAEffect, SMAAPreset,
  type Pass,
} from 'postprocessing';
// @ts-ignore — n8ao ships no type declarations.
import { N8AOPostPass } from 'n8ao';
import { RaceState, type Ctx } from '../types';

/**
 * The merged grade / lens pass: camera-reprojection motion blur, radial rush,
 * edge chromatic aberration, ACES with a highlight shoulder, split tone,
 * speed-line combs, vignette and grain — all in one float round trip.
 */
const GRADE_FRAGMENT = /* glsl */ `
uniform mat4 prevViewProj;
uniform mat4 invViewProj;
uniform vec4 grade;   // x exposure, y S-curve amount, z saturation, w vignette (authored base)
uniform vec4 lens;    // x aberration, y grain, z speed-line gain, w shutter
uniform vec3 rush;    // x radial blur amount, y gated speed intensity, z boost kick (0..1)
uniform vec2 vig;     // x vignette amount (speed-driven), y inner edge (closes in with speed)
uniform vec3 subject; // world-space centre of the player's car
uniform vec2 hold;    // hold-out radii about the subject: x fully sharp, y fully blurred (metres)
uniform vec3 coolTint;
uniform vec3 warmTint;
uniform vec3 shadowLift;
uniform vec4 rolloff; // x knee (scene-linear), y exponent, z highlight desat, w desat span

const vec3 KR_LUMA = vec3(0.2126, 0.7152, 0.0722);

float krHash12(vec2 p) {
  vec3 q = fract(vec3(p.x, p.y, p.x) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float krValueNoise(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(krHash12(vec2(i, 17.3)), krHash12(vec2(i + 1.0, 17.3)), f);
}

// Scene-linear highlight shoulder: a power law above the knee so chrome,
// headlamps and neon reach display white and bloom while a lit facade at 4x
// still separates from one at 20x. Gated on the brightest channel so a
// saturated highlight does not clip to a flat primary on its own.
vec3 krHighlightRolloff(vec3 c) {
  float m = max(max(c.r, c.g), c.b);
  float knee = rolloff.x;
  if (m <= knee) return c;
  float mc = knee * pow(m / knee, rolloff.y);
  vec3 scaled = c * (mc / max(m, 1e-5));
  float desat = smoothstep(knee, knee * rolloff.w, m) * rolloff.z;
  return mix(scaled, vec3(dot(scaled, KR_LUMA)), desat);
}

vec3 krRRTODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 krToneMap(vec3 c) {
  c *= grade.x / 0.6;
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = krRRTODTFit(c);
  c = mat3( 1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c;
  return clamp(c, 0.0, 1.0);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec2 fromCentre = uv - 0.5;
  vec2 aspectVec = vec2(aspect, 1.0);
  float rad = length(fromCentre * aspectVec) / (0.5 * length(aspectVec));

  // --- screen-space velocity (camera reprojection) ---
  vec4 world = invViewProj * vec4(fromCentre * 2.0, depth * 2.0 - 1.0, 1.0);
  world /= world.w;
  vec4 prevClip = prevViewProj * world;
  vec2 prevUv = prevClip.xy / max(prevClip.w, 1e-4) * 0.5 + 0.5;
  vec2 velocity = (uv - prevUv) * lens.w;
#if MB_SAMPLES < 2
  velocity = vec2(0.0);
#endif
  float camTravel = length(velocity);
  velocity *= min(camTravel, 0.016) / max(camTravel, 1e-5);

  // --- arcade zoom-blur, weighted toward the frame edge ---
  velocity += fromCentre * (rush.x * (0.30 + 0.70 * rad));

  // --- hero hold-out: a sphere in WORLD space around the player's car ---
  velocity *= smoothstep(hold.x, hold.y, distance(world.xyz, subject));

  float travel = length(velocity);
  float travelCap = 0.0125 + 0.0105 * rush.z;
  velocity *= min(travel, travelCap) / max(travel, 1e-5);
  travel = min(travel, travelCap);

  // --- lateral chromatic aberration, edge only, capped in texels ---
  float caShape = smoothstep(0.34, 1.0, rad);
  vec2 fringe = fromCentre * (lens.x * caShape * caShape);
  float fringePx = length(fringe / texelSize);
  if (fringePx < 0.05) {
    fringe = vec2(0.0);
    fringePx = 0.0;
  } else {
    fringe *= min(fringePx, CA_MAX_TEXELS) / fringePx;
  }

  vec2 lo = texelSize;
  vec2 hi = vec2(1.0) - texelSize;
  float jitter = krHash12(uv * resolution + fract(time) * 311.0) - 0.5;

  vec3 c;
  int taps = travel > 0.0040 ? SMEAR_SAMPLES : (travel > 0.0002 ? SMEAR_SAMPLES / 2 : 1);
  float fTaps = float(taps);
  c = vec3(0.0);
  for (int i = 0; i < SMEAR_SAMPLES; ++i) {
    if (i >= taps) break;
    float k = (float(i) + 0.5 + jitter) / fTaps - 0.5;
    vec2 p = uv + velocity * k;
    c.r += texture2D(inputBuffer, clamp(p + fringe, lo, hi)).r;
    c.g += texture2D(inputBuffer, clamp(p, lo, hi)).g;
    c.b += texture2D(inputBuffer, clamp(p - fringe, lo, hi)).b;
  }
  c /= fTaps;

  // --- display transform: shoulder, ACES, S-curve ---
  c = krHighlightRolloff(c);
  c = krToneMap(c);
  c = mix(c, c * c * (3.0 - 2.0 * c), grade.y);

  // --- split tone: teal-leaning shadows, warm highlights ---
  float lum = dot(c, KR_LUMA);
  float shadowW = 1.0 - smoothstep(0.0, 0.55, lum);
  float highW = smoothstep(0.40, 1.0, lum);
  c += shadowLift * shadowW;
  c *= mix(vec3(1.0), coolTint, shadowW * 0.70);
  c *= mix(vec3(1.0), warmTint, highW * 0.55);
  c = max(c, 0.0);
  lum = dot(c, KR_LUMA);

  // --- saturation with a highlight rolloff so bloom does not go neon ---
  c = max(mix(vec3(lum), c, grade.z * (1.0 - 0.40 * smoothstep(0.70, 1.0, lum))), 0.0);

  // --- speed-line combs (display referred) ---
  float streakGain = lens.z * rush.y;
  if (streakGain > 0.001) {
    float ang = atan(fromCentre.y, fromCentre.x);
    float kick = rush.z;
    float n = krValueNoise(ang * 26.0 + time * 1.6) * 0.62 + krValueNoise(ang * 63.0 - time * 2.4) * 0.38;
    float streak = smoothstep(0.55, 0.93, n);
    float band = smoothstep(mix(0.55, 0.44, kick), 0.98, rad) * (1.0 - smoothstep(1.05, 1.50, rad));
    float lines = streak * band * streakGain;
    if (kick > 0.004) {
      float n2 = krValueNoise(ang * 47.0 - time * 7.5) * 0.58 + krValueNoise(ang * 111.0 + time * 11.0) * 0.42;
      float streak2 = smoothstep(0.66, 0.99, n2);
      float band2 = smoothstep(0.42, 0.90, rad) * (1.0 - smoothstep(1.10, 1.55, rad));
      lines += streak2 * band2 * kick * lens.z * 0.42;
    }
    lines *= 0.42 + 0.58 * smoothstep(0.04, 0.42, lum);
    float head = 1.0 - 0.50 * smoothstep(0.60, 1.00, lum);
    c += (lines / (1.0 + lines * 1.2)) * head * vec3(1.0, 0.972, 0.918);
  }

  // --- vignette closes in with speed; grain last, monochrome ---
  c *= 1.0 - vig.x * smoothstep(vig.y, 1.02, rad);
  float g = krHash12(uv * resolution * 1.37 + fract(time * 0.37) * 977.0) - 0.5;
  c += g * lens.y * (1.15 - 0.75 * lum) * smoothstep(0.015, 0.14, lum);

  outputColor = vec4(max(c, 0.0), inputColor.a);
}
`;

export interface GradeOptions {
  samples: number;
  exposure: number;
  contrast: number;
  saturation: number;
  vignette: number;
  grain: number;
}

const CA_REST = 0.00045;
const CA_BOOST = 0.0019;
const STREAK_REST = 0.0;
const STREAK_BOOST = 0.15;
const VIGNETTE_SPEED = 0.14;
const VIGNETTE_INNER_REST = 0.30;
const VIGNETTE_INNER_FAST = 0.16;
const IGNITE_TAU = 0.42;
const IGNITE_GAIN = 2.1;
const SPEED_FLATOUT = 1.07;
const KICK_LO = 0.12;
const KICK_HI = 0.95;
const SUBJECT_HOLD = 2.6;
const SUBJECT_FADE = 4.2;

export class GradeEffect extends Effect {
  constructor(opts: GradeOptions) {
    super('ApexGrade', GRADE_FRAGMENT, {
      attributes: EffectAttribute.CONVOLUTION | EffectAttribute.DEPTH,
      blendFunction: BlendFunction.SRC,
      defines: new Map([
        ['MB_SAMPLES', String(Math.max(1, Math.round(opts.samples)))],
        ['CA_MAX_TEXELS', '2.0'],
        ['SMEAR_SAMPLES', String(Math.max(3, Math.round(opts.samples)))],
      ]),
      uniforms: new Map<string, THREE.Uniform>([
        ['prevViewProj', new THREE.Uniform(new THREE.Matrix4())],
        ['invViewProj', new THREE.Uniform(new THREE.Matrix4())],
        ['grade', new THREE.Uniform(new THREE.Vector4(opts.exposure, opts.contrast, opts.saturation, opts.vignette))],
        ['lens', new THREE.Uniform(new THREE.Vector4(CA_REST, opts.grain, STREAK_REST, 0.0))],
        ['rush', new THREE.Uniform(new THREE.Vector3(0, 0, 0))],
        ['vig', new THREE.Uniform(new THREE.Vector2(opts.vignette, VIGNETTE_INNER_REST))],
        ['subject', new THREE.Uniform(new THREE.Vector3())],
        ['hold', new THREE.Uniform(new THREE.Vector2(-2, -1))],
        ['coolTint', new THREE.Uniform(new THREE.Vector3(0.900, 1.010, 1.045))],
        ['warmTint', new THREE.Uniform(new THREE.Vector3(1.115, 1.005, 0.878))],
        ['shadowLift', new THREE.Uniform(new THREE.Vector3(-0.0009, 0.0025, 0.0030))],
        ['rolloff', new THREE.Uniform(new THREE.Vector4(0.90, 0.72, 0.16, 30.0))],
      ]),
    });
  }

  private uCache: Record<string, THREE.Uniform> | null = null;

  /** The uniforms Map flattened to a record (postprocessing stores a Map). */
  get u(): Record<string, THREE.Uniform> {
    if (!this.uCache) {
      this.uCache = {};
      (this.uniforms as unknown as Map<string, THREE.Uniform>)
        .forEach((v, k) => { this.uCache![k] = v; });
    }
    return this.uCache;
  }
}

export interface PostFXOptions { software?: boolean; }

export class PostFX {
  grade: GradeEffect | null = null;
  bloom: BloomEffect | null = null;
  dof: DepthOfFieldEffect | null = null;
  ao: any = null;
  private gradePass: EffectPass | null = null;
  private speed = 0;
  private punch = 0;
  private punchSlow = 0;
  private primed = false;
  private readonly lastViewProj = new THREE.Matrix4();
  private readonly dofTarget = new THREE.Vector3();
  private readonly viewProj = new THREE.Matrix4();

  build(ctx: Ctx, composer: EffectComposer, opts: PostFXOptions = {}): void {
    const s = ctx.settings;
    const high = s.qualityNum >= 2;

    composer.addPass(new RenderPass(ctx.scene, ctx.camera));

    if (s.ssao) {
      const ao = new N8AOPostPass(ctx.scene, ctx.camera, ctx.width, ctx.height);
      const cfg = ao.configuration;
      cfg.aoRadius = 1.4;
      cfg.distanceFalloff = 1.0;
      cfg.intensity = 2.0;
      cfg.aoSamples = high ? 16 : 8;
      cfg.denoiseSamples = 8;
      cfg.denoiseRadius = 2;
      cfg.denoiseIterations = 1;
      cfg.color = new THREE.Color(0x101c2a);
      cfg.colorMultiply = true;
      cfg.screenSpaceRadius = false;
      cfg.depthAwareUpsampling = true;
      cfg.halfRes = true;
      cfg.accumulate = false;
      cfg.neuralDenoise = false;
      ao.autoDetectTransparency = false;
      cfg.transparencyAware = false;
      this.ao = ao;
      composer.addPass(ao);
    }

    let dofEffect: DepthOfFieldEffect | null = null;
    if (s.dof) {
      const dof = new DepthOfFieldEffect(ctx.camera, {
        focusDistance: 12, focusRange: 90, bokehScale: 1.15, resolutionScale: 0.5,
      });
      this.dof = dof;
      dofEffect = dof;
    }

    if (s.bloom) {
      this.bloom = new BloomEffect({
        blendFunction: BlendFunction.ADD,
        luminanceThreshold: 1.55,
        luminanceSmoothing: 0.32,
        mipmapBlur: true,
        intensity: 0.9,
        radius: 0.72,
        levels: 6,
      });
    }

    const merged: Effect[] = [];
    if (dofEffect) merged.push(dofEffect);
    if (this.bloom) merged.push(this.bloom);
    if (merged.length > 0) composer.addPass(new EffectPass(ctx.camera, ...merged));

    // Shutter is a runtime uniform. Allow enabling blur after loading with it off.
    const samples = opts.software ? 1 : (high ? 6 : 4);
    this.grade = new GradeEffect({
      samples,
      exposure: 1.0,
      contrast: 0.13,
      saturation: 1.1,
      vignette: 0.24,
      grain: 0.009,
    });
    this.gradePass = new EffectPass(ctx.camera, this.grade);
    composer.addPass(this.gradePass);

    const smaa = new SMAAEffect({
      preset: high ? SMAAPreset.ULTRA : SMAAPreset.HIGH,
      edgeDetectionMode: EdgeDetectionMode.LUMA,
    });
    const smaaPass = new EffectPass(ctx.camera, smaa);
    smaaPass.dithering = true;
    composer.addPass(smaaPass);

    this.primed = false;
  }

  /** Per-frame uniform sync, called immediately before composer.render(). */
  sync(ctx: Ctx, dt: number): void {
    const grade = this.grade;
    if (!grade) return;
    const camera = ctx.camera;
    camera.updateMatrixWorld();

    this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!this.primed) { this.lastViewProj.copy(this.viewProj); this.primed = true; }
    const u = grade.u;
    (u.invViewProj.value as THREE.Matrix4).copy(this.viewProj).invert();
    (u.prevViewProj.value as THREE.Matrix4).copy(this.lastViewProj);
    this.lastViewProj.copy(this.viewProj);

    const target = THREE.MathUtils.clamp(ctx.speedIntensity, 0, 1.4);
    this.speed += (target - this.speed) * (1 - Math.exp(-dt / 0.11));
    const speed = this.speed;

    const kickTarget = THREE.MathUtils.clamp((ctx.fovPunch - KICK_LO) / (KICK_HI - KICK_LO), 0, 1);
    this.punch += (kickTarget - this.punch) *
      (1 - Math.exp(-dt / (kickTarget > this.punch ? 0.05 : 0.28)));
    const kick = this.punch;
    this.punchSlow += (kick - this.punchSlow) * (1 - Math.exp(-dt / IGNITE_TAU));
    const ignite = THREE.MathUtils.clamp((kick - this.punchSlow) * IGNITE_GAIN, 0, 1);

    const fast = Math.min(speed / SPEED_FLATOUT, 1);
    const drive = Math.max(fast, kick);
    const shutter = ctx.settings.motionBlur
      ? (0.22 + 0.22 * fast) * THREE.MathUtils.clamp(1 / 60 / Math.max(dt, 1e-4), 0.2, 2)
      : 0;

    const lens = u.lens.value as THREE.Vector4;
    lens.x = CA_REST + (CA_BOOST - CA_REST) * Math.min(1.35, drive + ignite * 0.55);
    lens.z = STREAK_REST + (STREAK_BOOST - STREAK_REST) * Math.min(1.30, drive + ignite * 0.45);
    lens.w = shutter;

    const vig = u.vig.value as THREE.Vector2;
    const baseVig = (u.grade.value as THREE.Vector4).w;
    vig.x = baseVig + VIGNETTE_SPEED * drive + 0.07 * ignite;
    vig.y = VIGNETTE_INNER_REST + (VIGNETTE_INNER_FAST - VIGNETTE_INNER_REST) *
      Math.min(1, drive + ignite * 0.6);

    const rush = u.rush.value as THREE.Vector3;
    rush.x = shutter > 0
      ? Math.max(0.0075 * Math.pow(fast, 1.5), 0.0125 * speed * speed + 0.015 * kick * speed) + 0.0085 * ignite
      : 0;
    rush.y = Math.max(THREE.MathUtils.smoothstep(fast, 0.52, 1.0), kick, ignite);
    rush.z = Math.min(1.25, kick + ignite * 0.55);

    const pass = this.gradePass as any;
    if (pass?.fullscreenMaterial?.time > 600) pass.fullscreenMaterial.time = 0;

    if (this.bloom) {
      this.bloom.intensity = 0.56 + 0.06 * fast + 0.14 * kick + 0.18 * ignite;
    }

    const player = ctx.race?.player;
    const hold = u.hold.value as THREE.Vector2;
    if (player) {
      (u.subject.value as THREE.Vector3).copy(player.position);
      hold.set(SUBJECT_HOLD, SUBJECT_FADE);
    } else {
      hold.set(-2, -1);
    }

    if (this.dof) {
      this.dof.blendMode.opacity.value = ctx.race?.state === RaceState.Menu ? 0 : 1;
      this.dof.target = player ? this.dofTarget.copy(player.position) : null;
    }
  }

  dispose(): void {
    this.grade = null;
    this.bloom = null;
    this.dof = null;
    this.ao = null;
    this.gradePass = null;
  }
}
