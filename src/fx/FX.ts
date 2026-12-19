import * as THREE from 'three';
import { clamp01 } from '../types';
import type { Ctx, System } from '../types';
import { radialCanvas, texture } from '../render/Textures';

/**
 * Pooled particle systems (tyre smoke, sparks, nitro flames) plus continuous
 * skid-mark ribbons under the slipping rear wheels. All buffers are
 * pre-allocated; dead particles swap-remove so draw ranges stay tight.
 */

const MAX_SMOKE = 620;
const MAX_SPARK = 420;
const MAX_SKID = 320;

const _w = new THREE.Vector3();


class Particles {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private col: Float32Array;
  private alpha: Float32Array;
  private size: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private growth: Float32Array;
  private drag: Float32Array;
  private buoy: Float32Array;
  count = 0;
  private readonly cap: number;
  private readonly gravity: number;

  constructor(cap: number, additive: boolean, tex: THREE.Texture, gravity: number) {
    this.cap = cap;
    this.gravity = gravity;
    this.pos = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    this.alpha = new Float32Array(cap);
    this.size = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap);
    this.growth = new Float32Array(cap);
    this.drag = new Float32Array(cap);
    this.buoy = new Float32Array(cap);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: tex } },
      vertexShader: /* glsl */ `
        attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
        varying float vA; varying vec3 vC;
        void main() {
          vA = aAlpha; vC = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (340.0 / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying float vA; varying vec3 vC;
        void main() {
          vec4 t = texture2D(uMap, gl_PointCoord);
          float a = t.a * vA;
          if (a < 0.012) discard;
          gl_FragColor = vec4(vC * t.rgb, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number,
      size: number, r: number, g: number, b: number, life: number,
      growth: number, drag: number, buoy: number): void {
    if (this.count >= this.cap) return;
    const i = this.count++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b;
    this.size[i] = size;
    this.alpha[i] = 1;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.growth[i] = growth;
    this.drag[i] = drag;
    this.buoy[i] = buoy;
  }

  update(dt: number): void {
    for (let i = 0; i < this.count; ) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        const last = --this.count;
        if (i !== last) {
          for (let k = 0; k < 3; k++) {
            this.pos[i * 3 + k] = this.pos[last * 3 + k];
            this.vel[i * 3 + k] = this.vel[last * 3 + k];
            this.col[i * 3 + k] = this.col[last * 3 + k];
          }
          this.size[i] = this.size[last];
          this.life[i] = this.life[last];
          this.maxLife[i] = this.maxLife[last];
          this.growth[i] = this.growth[last];
          this.drag[i] = this.drag[last];
          this.buoy[i] = this.buoy[last];
          this.alpha[i] = 1;
        }
        continue;
      }
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= d;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d + this.buoy[i] * dt - this.gravity * dt;
      this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] += this.growth[i] * dt;
      this.alpha[i] = Math.pow(this.life[i] / this.maxLife[i], 0.7);
      i++;
    }
    const g = this.points.geometry;
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    g.setDrawRange(0, this.count);
  }
}

interface SkidSeg { alpha: number; age: number; }

export class FX implements System {
  private smoke!: Particles;
  private sparks!: Particles;
  private skid!: THREE.Mesh;
  private skidPos!: Float32Array;
  private skidAlpha!: Float32Array;
  private segs: SkidSeg[] = [];
  private segHead = 0;
  private lastRear = new WeakMap<object, Array<THREE.Vector3 | null>>();
  private smokeAcc = 0;


  init(ctx: Ctx): void {
    const soft = texture(radialCanvas(128, [[0, 'rgba(255,255,255,0.9)'], [0.35, 'rgba(255,255,255,0.42)'], [1, 'rgba(255,255,255,0)']]), false, 4);
    const dot = texture(radialCanvas(64, [[0, 'rgba(255,255,255,1)'], [0.5, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]), false, 4);
    this.smoke = new Particles(MAX_SMOKE, false, soft, -0.35);
    this.sparks = new Particles(MAX_SPARK, true, dot, 9.5);
    ctx.scene.add(this.smoke.points, this.sparks.points);

    // skid ribbon pool: 4 verts per segment, non-indexed quad = 6 verts
    this.skidPos = new Float32Array(MAX_SKID * 6 * 3);
    this.skidAlpha = new Float32Array(MAX_SKID * 6);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.skidPos, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.skidAlpha, 1));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute float aAlpha; varying float vA;
        void main() { vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() { if (vA < 0.01) discard; gl_FragColor = vec4(0.028, 0.03, 0.036, vA); }`,
      transparent: true,
      depthWrite: false,
    });
    this.skid = new THREE.Mesh(geo, mat);
    this.skid.frustumCulled = false;
    this.skid.renderOrder = 2;
    ctx.scene.add(this.skid);
    for (let i = 0; i < MAX_SKID; i++) this.segs.push({ alpha: 0, age: 99 });

    ctx.bus.on('ui', ({name}:{name:string}) => {
      if(name==='race-start'||name==='menu'){
        this.lastRear=new WeakMap();
        this.smoke.count=this.sparks.count=0;
        for(const s of this.segs)s.alpha=0;
      }
    });
    ctx.bus.on('collide-wall', (p: { impulse: number; x: number; y: number; z: number }) => {
      this.sparkBurst(p.x, p.y, p.z, Math.min(26, 4 + p.impulse * 1.6));
    });
    ctx.bus.on('collide-traffic', (p: { impulse: number; x: number; y: number; z: number }) => {
      this.sparkBurst(p.x, p.y, p.z, Math.min(20, 3 + p.impulse * 1.2));
    });
    ctx.bus.on('collide-car', (p: { impulse: number; x: number; y: number; z: number }) => {
      this.sparkBurst(p.x, p.y, p.z, Math.min(22, 3 + p.impulse * 1.4));
    });
    ctx.bus.on('police-hit', (p: { impulse: number; x: number; y: number; z: number }) => {
      this.sparkBurst(p.x, p.y, p.z, Math.min(26, 4 + p.impulse * 1.5));
    });
  }

  sparkBurst(x: number, y: number, z: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = 0.5 + Math.random() * 2.4;
      const sp = 3 + Math.random() * 9;
      this.sparks.spawn(
        x, y, z,
        Math.cos(a) * sp, up, Math.sin(a) * sp,
        0.045 + Math.random() * 0.05,
        1, 0.72, 0.3, 0.28 + Math.random() * 0.3,
        -0.01, 0.5, 0,
      );
    }
  }

  private emitSkid(ax: number, ay: number, az: number, bx: number, by: number, bz: number,
      alpha: number): void {
    // quad between a and b, width across the segment direction
    let dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz) || 1e-4;
    dx /= len; dz /= len;
    const w = 0.13;
    const nx = -dz * w, nz = dx * w;
    const y = Math.max(ay, by) + 0.035;
    const i = this.segHead;
    this.segHead = (this.segHead + 1) % MAX_SKID;
    const seg = this.segs[i];
    seg.alpha = alpha;
    seg.age = 0;
    const base = i * 18;
    const p = this.skidPos;
    // two triangles: a-n, b-n, b+s / a-n, b+s, a+s
    const A0 = [ax - nx, y, az - nz], B0 = [bx - nx, y, bz - nz];
    const B1 = [bx + nx, y, bz + nz], A1 = [ax + nx, y, az + nz];
    const verts = [A0, B0, B1, A0, B1, A1];
    for (let k = 0; k < 6; k++) {
      p[base + k * 3] = verts[k][0];
      p[base + k * 3 + 1] = verts[k][1];
      p[base + k * 3 + 2] = verts[k][2];
      this.skidAlpha[i * 6 + k] = alpha;
    }
  }

  update(ctx: Ctx, dt: number): void {
    const racers = ctx.race.racers;
    if (!racers) return;
    const density = ctx.settings.particleDensity;

    for (const r of racers.list) {
      if(r.finished)continue;
      const v = r.vehicle;
      const speed = Math.abs(v.st.speed);
      const grounded = v.suspension.wheels.filter((w) => w.grounded).length;
      const slipping = (v.st.drifting || (v.input.handbrake && speed > 6)
        || (v.input.throttle > 0.75 && speed < 9 && grounded > 1));

      let rear = this.lastRear.get(r);
      if (!rear) { rear = [null, null]; this.lastRear.set(r, rear); }

      for (let wi = 2; wi <= 3; wi++) {
        v.wheelWorld(wi, _w);
        if (slipping && grounded > 1) {
          const intensity = clamp01(Math.abs(v.st.slipAngle) * 2.4 + (v.input.throttle > 0.75 && speed < 9 ? 0.7 : 0));
          // smoke
          this.smokeAcc += 46 * intensity * density * dt;
          const n = Math.floor(this.smokeAcc);
          this.smokeAcc -= n;
          for (let k = 0; k < n; k++) {
            this.smoke.spawn(
              _w.x + (Math.random() - 0.5) * 0.3, _w.y + 0.08, _w.z + (Math.random() - 0.5) * 0.3,
              -v.velocity.x * 0.12 + (Math.random() - 0.5) * 1.4,
              0.7 + Math.random() * 1.1,
              -v.velocity.z * 0.12 + (Math.random() - 0.5) * 1.4,
              0.5 + Math.random() * 0.5, 0.62, 0.63, 0.66,
              0.85 + Math.random() * 0.7, 1.9, 1.1, 0.55,
            );
          }
          // skid continuity
          const last = rear[wi - 2];
          if (last) {
            const d = last.distanceTo(_w);
            if (d > 0.14 && d < 6) {
              this.emitSkid(last.x, last.y, last.z, _w.x, _w.y, _w.z, 0.34 + intensity * 0.2);
              last.copy(_w);
            } else if (d >= 6) {
              last.copy(_w);
            }
          } else {
            rear[wi - 2] = _w.clone();
          }
        } else {
          rear[wi - 2] = null;
        }
      }

      // landing dust
      if (v.st.lastLandImpact > 0.15) {
        v.st.lastLandImpact = 0;
        v.wheelWorld(0, _w);
        for (let k = 0; k < 8; k++) {
          this.smoke.spawn(_w.x, _w.y, _w.z,
            (Math.random() - 0.5) * 4, 1 + Math.random() * 2, (Math.random() - 0.5) * 4,
            0.7, 0.55, 0.55, 0.58, 0.7, 1.6, 1.6, 0.4);
        }
      }
    }

    // skid fade
    let maxAge = 0;
    for (const s of this.segs) {
      s.age += dt;
      if (s.age < maxAge) maxAge = s.age;
    }
    for (let i = 0; i < MAX_SKID; i++) {
      const s = this.segs[i];
      const fade = s.alpha * Math.max(0, 1 - s.age / 11);
      for (let k = 0; k < 6; k++) this.skidAlpha[i * 6 + k] = fade;
    }
    const g = this.skid.geometry;
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    g.setDrawRange(0, MAX_SKID * 6);

    this.smoke.update(dt);
    this.sparks.update(dt);
  }
}
