import { ground } from './Streets';
import * as THREE from 'three';
import { clamp01, Surface } from '../types';
import { buildCenterline, ZONES, zoneAt, type Centerline } from './TrackLayout';

/**
 * Runtime track queries. The cross-section (crown, gutter, sidewalk, lot) is
 * the single source of truth for meshes AND physics, so wheels never float.
 */

const CROWN = 0.05;        // road camber drop at the edge (m)
const GUTTER_W = 0.35;
const LOT_W = 11;          // flat lot band past the sidewalk

export interface Probe {
  y: number;
  normal: THREE.Vector3;
  surface: Surface;
  lateral: number;
  t: number;
  edgeRatio: number;   // |lateral| / half, >1 is off the road
  station: number;
}

export interface Obstacle {
  x: number; z: number; hx: number; hz: number; rot: number;
}

export class Track {
  open=false;
  readonly cl: Centerline;
  readonly length: number;
  private grid = new Map<number, number[]>();
  private gridCell = 22;
  private probePool: Probe[] = [];
  obstacles: Obstacle[] = [];
  private obsGrid = new Map<number, Obstacle[]>();
  private obsCell = 30;

  constructor() {
    this.cl = buildCenterline();
    this.length = this.cl.length;
    // spatial buckets of stations for nearest lookups
    for (let i = 0; i < this.cl.count; i += 2) {
      const key = this.cellKey(this.cl.px[i], this.cl.pz[i]);
      let arr = this.grid.get(key);
      if (!arr) { arr = []; this.grid.set(key, arr); }
      arr.push(i);
    }
    for (let i = 0; i < 16; i++) {
      this.probePool.push({
        y: 0, normal: new THREE.Vector3(0, 1, 0), surface: Surface.Road,
        lateral: 0, t: 0, edgeRatio: 0, station: 0,
      });
    }
  }

  private cellKey(x: number, z: number): number {
    return (Math.floor(x / this.gridCell) & 0xffff) << 16 | (Math.floor(z / this.gridCell) & 0xffff);
  }

  private obsKey(x: number, z: number): number {
    return (Math.floor(x / this.obsCell) & 0xffff) << 16 | (Math.floor(z / this.obsCell) & 0xffff);
  }

  addObstacle(o: Obstacle): void {
    this.obstacles.push(o);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const key = this.obsKey(o.x + dx * this.obsCell, o.z + dz * this.obsCell);
      let arr = this.obsGrid.get(key);
      if (!arr) { arr = []; this.obsGrid.set(key, arr); }
      arr.push(o);
    }
  }

  obstaclesNear(x: number, z: number): Obstacle[] {
    return this.obsGrid.get(this.obsKey(x, z)) ?? [];
  }

  /** Interpolated station sample at normalised lap position t. */
  sample(t: number, out?: THREE.Vector3): THREE.Vector3 {
    const cl = this.cl;
    const L = cl.length;
    let s = ((t % 1) + 1) % 1 * L;
    const f = s / cl.ds;
    const i = Math.floor(f) % cl.count;
    const fr = f - Math.floor(f);
    const v = out ?? new THREE.Vector3();
    v.set(
      cl.px[i] + (cl.px[(i + 1) % cl.count] - cl.px[i]) * fr,
      cl.py[i] + (cl.py[(i + 1) % cl.count] - cl.py[i]) * fr,
      cl.pz[i] + (cl.pz[(i + 1) % cl.count] - cl.pz[i]) * fr,
    );
    return v;
  }

  stationT(i: number): number { return (i * this.cl.ds) / this.cl.length; }

  nearestStation(x: number, z: number): number {
    const cl = this.cl;
    const cx = Math.floor(x / this.gridCell), cz = Math.floor(z / this.gridCell);
    let best = -1, bestD = Infinity;
    for (let r = 1; r <= 3; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        const arr = this.grid.get(((cx + dx) & 0xffff) << 16 | ((cz + dz) & 0xffff));
        if (!arr) continue;
        for (const i of arr) {
          const d = (cl.px[i] - x) ** 2 + (cl.pz[i] - z) ** 2;
          if (d < bestD) { bestD = d; best = i; }
        }
      }
      if (best >= 0 && r >= 2) break;
    }
    if (best < 0) {
      for (let i = 0; i < cl.count; i += 8) {
        const d = (cl.px[i] - x) ** 2 + (cl.pz[i] - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    return best;
  }

  /** Hint-accelerated station search around a known progress. */
  findStation(x: number, z: number, hintT: number): number {
    const cl = this.cl;
    const hint = Math.round(((hintT % 1) + 1) % 1 * cl.count);
    let best = hint, bestD = Infinity;
    for (let o = -90; o <= 90; o += 6) {
      const i = (hint + o + cl.count) % cl.count;
      const d = (cl.px[i] - x) ** 2 + (cl.pz[i] - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    for (let o = -8; o <= 8; o++) {
      const i = (best + o + cl.count) % cl.count;
      const d = (cl.px[i] - x) ** 2 + (cl.pz[i] - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (bestD > 160 * 160) return this.nearestStation(x, z);
    return best;
  }

  /** Cross-section height offset from the road plane at lateral L. */
  crossOffset(i: number, L: number): number {
    const cl = this.cl;
    const hw = cl.half[i];
    const a = Math.abs(L);
    const zone = ZONES[cl.zone[i]];
    if (a <= hw) return -CROWN * (a / hw) ** 2;
    const q0 = a - hw;
    if (q0 <= GUTTER_W) return -CROWN - q0 * 0.12;
    const sw = zone.sidewalk;
    if (q0 <= GUTTER_W + sw) return -CROWN - GUTTER_W * 0.12 + 0.15;
    return 0.15;
  }

  /** World point at (station i, lateral L), L beyond the road uses horizontal right. */
  crossPoint(i: number, L: number, out?: THREE.Vector3): THREE.Vector3 {
    const cl = this.cl;
    const v = out ?? new THREE.Vector3();
    const j = i % cl.count;
    v.set(
      cl.px[j] + cl.hx[j] * L,
      cl.py[j] + cl.hy[j] * L,
      cl.pz[j] + cl.hz[j] * L,
    );
    v.y += this.crossOffset(j, L);
    return v;
  }

  surfaceY(i: number, L: number, sOff: number): number {
    const cl = this.cl;
    const j = ((i % cl.count) + cl.count) % cl.count;
    return cl.py[j] + cl.ty[j] * sOff + this.crossOffset(j, L);
  }

  /** Full ground probe. hintT is the caller's last known lap progress. */
  probe(p: THREE.Vector3, hintT: number, out?: Probe): Probe {
    const cl = this.cl;
    const r = out ?? this.probePool[0];
    if(this.open){
      r.y=ground(p.x,p.z,p.y);
      r.lateral=r.t=r.station=r.edgeRatio=0;
      r.surface=Surface.Road;
      r.normal.set(0,1,0);
      return r;
    }
    let i = this.findStation(p.x, p.z, hintT);
    const j = i % cl.count;
    let dx = p.x - cl.px[j], dy = p.y - cl.py[j], dz = p.z - cl.pz[j];
    let sOff = dx * cl.tx[j] + dy * cl.ty[j] + dz * cl.tz[j];
    const shift = Math.round(sOff / cl.ds);
    if (shift !== 0) {
      i = (i + shift + cl.count * 4) % cl.count;
      const k = i;
      dx = p.x - cl.px[k]; dy = p.y - cl.py[k]; dz = p.z - cl.pz[k];
      sOff = dx * cl.tx[k] + dy * cl.ty[k] + dz * cl.tz[k];
    }
    const k = i % cl.count;
    let L = dx * cl.hx[k] + dz * cl.hz[k];
    const hw = cl.half[k];
    const zone = ZONES[cl.zone[k]];
    const edge = hw + GUTTER_W + zone.sidewalk;

    // blend heights across the two straddling stations
    const fi = i + sOff / cl.ds;
    const i0 = ((Math.floor(fi) % cl.count) + cl.count) % cl.count;
    const fr = fi - Math.floor(fi);
    const yA = this.surfaceY(i0, L, (fr) * cl.ds);
    const yB = this.surfaceY(i0 + 1, L, (fr - 1) * cl.ds);
    let y = yA + (yB - yA) * fr;
    if (Math.abs(L) > edge + LOT_W) y = 0.15;

    r.y = y;
    r.lateral = L;
    r.edgeRatio = L / hw;
    r.station = i;
    let t = (i * cl.ds + sOff) / cl.length;
    t -= Math.floor(t);
    r.t = t;

    const a = Math.abs(L);
    if (a <= hw) r.surface = Surface.Road;
    else if (a <= hw + GUTTER_W) r.surface = Surface.Road;
    else if (a <= edge) r.surface = Surface.Sidewalk;
    else if (zone.kind === 'park') r.surface = Surface.Grass;
    else if (zone.kind === 'docks') r.surface = Surface.Dirt;
    else r.surface = Surface.OffTrack;

    // surface normal: crowned road tilts toward its edge, off-road is flat
    const slope = a <= hw ? -(2 * CROWN * (L / hw)) / hw : 0;
    r.normal.set(-slope * cl.hx[k], 1, -slope * cl.hz[k]).normalize();
    return r;
  }

  groundAt(p: THREE.Vector3, hintT: number): number {
    return this.probe(p, hintT).y;
  }

  /** Analytic wall collision at the zone walls (tunnel, parapets, guardrails). */
  collideWalls(p: THREE.Vector3, radius: number, hintT: number,
      out: { push: THREE.Vector3; normal: THREE.Vector3; hit: boolean }): void {
    out.hit = false;
    const cl = this.cl;
    const i = this.findStation(p.x, p.z, hintT);
    const j = i % cl.count;
    const zone = ZONES[cl.zone[j]];
    const hw = cl.half[j];
    const dx = p.x - cl.px[j], dz = p.z - cl.pz[j];
    const L = dx * cl.hx[j] + dz * cl.hz[j];
    for (const side of [-1, 1] as const) {
      const off = side < 0 ? zone.wallL : zone.wallR;
      const wallL = hw + (off || 0.78);
      const pen = radius - (wallL - side * L);
      if (pen <= 0) continue;
      const footY = this.crossPoint(j, side * wallL).y;
      if (p.y > footY + 5) continue;
      out.hit = true;
      out.normal.set(cl.hx[j], 0, cl.hz[j]).normalize().multiplyScalar(-side);
      out.push.copy(out.normal).multiplyScalar(pen);
      return;
    }
  }

  /** Push out of registered static obstacles (building footprints, props). */
  collideObstacles(p: THREE.Vector3, radius: number,
      out: { push: THREE.Vector3; normal: THREE.Vector3; hit: boolean }): void {
    out.hit = false;
    const list = this.obstaclesNear(p.x, p.z);
    for (const o of list) {
      const c = Math.cos(-o.rot), s = Math.sin(-o.rot);
      const lx = (p.x - o.x) * c - (p.z - o.z) * s;
      const lz = (p.x - o.x) * s + (p.z - o.z) * c;
      const px = o.hx + radius - Math.abs(lx);
      const pz = o.hz + radius - Math.abs(lz);
      if (px <= 0 || pz <= 0) continue;
      // push along the axis of least penetration, in world space
      let nx = 0, nz = 0, mag = 0;
      if (px < pz) { nx = Math.sign(lx) || 1; mag = px; } else { nz = Math.sign(lz) || 1; mag = pz; }
      const cw = Math.cos(o.rot), sw = Math.sin(o.rot);
      const wx = nx * cw - nz * sw, wz = nx * sw + nz * cw;
      out.hit = true;
      out.normal.set(wx, 0, wz);
      out.push.set(wx * mag, 0, wz * mag);
      return;
    }
  }

  /** Racing-line lateral offset at t. */
  raceAt(t: number): number {
    const cl = this.cl;
    const i = Math.round(((t % 1) + 1) % 1 * cl.count) % cl.count;
    return cl.race[i];
  }

  checkpointAt(t: number): number {
    return Math.floor(((t % 1) + 1) % 1 * 36);
  }

  /** Start grid slot k (0 = pole), on the road. */
  gridSlot(k: number, out: THREE.Vector3): { yaw: number } {
    const cl = this.cl;
    const row = Math.floor(k / 2), col = k % 2;
    const back = 13 + row * 9 + col * 2;
    const t = ((1 - back / cl.length) % 1 + 1) % 1;
    const i = Math.round(t * cl.count) % cl.count;
    const lat = (col === 0 ? -1 : 1) * 2.7;
    this.crossPoint(i, lat, out);
    out.y += 0.52;
    return { yaw: Math.atan2(cl.tx[i], cl.tz[i]) };
  }

  minimapPath(): Array<{ x: number; z: number }> {
    const cl = this.cl;
    const out: Array<{ x: number; z: number }> = [];
    for (let i = 0; i < cl.count; i += 12) out.push({ x: cl.px[i], z: cl.pz[i] });
    return out;
  }

  zoneIndexAt(t: number): number { return zoneAt(t); }
}
