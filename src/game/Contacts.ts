import * as THREE from 'three';
import type { Vehicle } from '../car/Vehicle';
import { clamp, wrapAngle, type Ctx } from '../types';
import { closestRoad } from '../world/Streets';
import type { Traffic } from './Traffic';

type Civilian = Traffic['cars'][number];
type Body = {
  p: THREE.Vector3;
  v: THREE.Vector3;
  x: number;
  z: number;
  hw: number;
  hl: number;
  inv: number;
  car?: Vehicle;
  traffic?: Civilian;
  cop?: boolean;
  block?: { v: THREE.Vector3; spin: number; t: number };
};
function body(p: THREE.Vector3, v: THREE.Vector3, yaw: number, hw: number, hl: number, mass: number): Body {
  return { p, v, x: Math.sin(yaw), z: Math.cos(yaw), hw, hl, inv: mass ? 1 / mass : 0 };
}
function radius(a: Body, x: number, z: number) {
  return Math.abs(a.x * x + a.z * z) * a.hl + Math.abs(a.z * x - a.x * z) * a.hw;
}
function angular(a: Body, delta: number) {
  if (a.car) a.car.yawRate = clamp(a.car.yawRate + delta, -2.6, 2.6);
  if (a.block) a.block.spin = clamp(a.block.spin + delta, -3, 3);
  if (a.traffic) a.traffic.kspin = clamp(a.traffic.kspin + delta, -3.7, 3.7);
}
function contactVelocity(a: Body) {
  return a.traffic?.kspin ?? a.car?.yawRate ?? a.block?.spin ?? 0;
}
function push(a: Body, x: number, z: number, d: number) {
  a.p.x += x * d;
  a.p.z += z * d;
}
const normal = new THREE.Vector3();
const wall = { push: new THREE.Vector3(), normal, hit: false };
function wallHit(ctx: Ctx, a: Body, x: number, z: number, d: number) {
  push(a, x, z, d + 0.001);
  const closing = -a.v.x * x - a.v.z * z;
  if (closing <= 0) return;
  a.v.x += x * closing * 1.11;
  a.v.z += z * closing * 1.11;
  const friction = Math.min(0.45, closing * 0.017);
  a.v.x *= 1 - friction;
  a.v.z *= 1 - friction;
  const v = a.car;
  if (v) {
    const angle = wrapAngle(Math.atan2(-z, x) - v.yaw);
    const align = angle - Math.round(angle / Math.PI) * Math.PI;
    if (Math.abs(align) < 1.32) v.yaw += align * Math.min(0.48, 0.04 + closing * 0.04);
    a.x = Math.sin(v.yaw);
    a.z = Math.cos(v.yaw);
    v.yawRate *= 0.41;
    if (closing > 2.6 && v.isPlayer) {
      v.st.impact = Math.min(14, closing * 0.5);
      ctx.shake(Math.min(0.74, closing / 25));
      ctx.bus.emit('collide-wall', { impulse: Math.min(26, closing), x: a.p.x, y: a.p.y + 0.4, z: a.p.z });
    }
  }
  if (a.traffic) a.traffic.kspin *= 0.49;
}
function solveWalls(ctx: Ctx, a: Body) {
  if (!a.inv) return;
  if (a.traffic && !a.traffic.knocked) return;
  const p = a.p;
  if (!ctx.track.open) {
    const t = ctx.track,
      i = t.findStation(p.x, p.z, a.car?.hintT ?? a.traffic?.t ?? a.block!.t);
    const r = radius(a, t.cl.hx[i], t.cl.hz[i]);
    t.collideWalls(p, r, i / t.cl.count, wall);
    if (wall.hit) wallHit(ctx, a, normal.x, normal.z, wall.push.length());
    return;
  }
  // Constrain all four corners to the union of roads on this deck. A lane
  // opening in an intersection remains traversable even on a diagonal.
  const near = closestRoad(p.x, p.z, p.y, true);
  if (near.gap < -2.9) return;
  for (let pass = 0; pass < 2; pass++) {
    let depth = 0,
      nx = 0,
      nz = 0;
    for (const u of [-a.hw, a.hw])
      for (const v of [-a.hl, a.hl]) {
        const x = p.x + u * a.z + v * a.x,
          z = p.z - u * a.x + v * a.z;
        const q = closestRoad(x, z, p.y, true);
        const pen = q.gap + (q.e.kind === 'flyover' || q.e.kind === 'bay' ? 0.26 : 0.06);
        if (pen > depth) {
          depth = pen;
          nx = (q.x - x) / q.dist;
          nz = (q.z - z) / q.dist;
        }
      }
    if (!depth) break;
    wallHit(ctx, a, nx, nz, depth);
  }
}
// Four separating axes, then a normal impulse and Coulomb-limited tire/body friction.
// The contact sits at the centre of the overlapping edge interval, so corner
// strikes induce yaw without spinning cars on a square bumper hit.
function pair(ctx: Ctx, a: Body, b: Body) {
  const dx = b.p.x - a.p.x,
    dz = b.p.z - a.p.z;
  if (dx * dx + dz * dz > 32 || a.inv + b.inv === 0 || Math.abs(b.p.y - a.p.y) > 2.05) return false;
  let depth = Infinity,
    nx = 0,
    nz = 0;
  for (let k = 0; k < 4; k++) {
    const q = k < 2 ? a : b;
    const x = k % 2 ? q.z : q.x,
      z = k % 2 ? -q.x : q.z;
    const dot = dx * x + dz * z;
    const pen = radius(a, x, z) + radius(b, x, z) - Math.abs(dot);
    if (pen <= 0) return false;
    if (pen < depth) {
      depth = pen;
      nx = x * (dot < 0 ? -1 : 1);
      nz = z * (dot < 0 ? -1 : 1);
    }
  }
  if (a.block || b.block) ctx.police.blocks.hit();
  const inv = a.inv + b.inv;
  push(a, nx, nz, (-(depth + 0.001) * a.inv) / inv);
  push(b, nx, nz, ((depth + 0.001) * b.inv) / inv);
  for (const o of [a, b]) {
    if (o.traffic && !o.traffic.knocked) {
      o.traffic.knocked = true;
      o.traffic.ktime = 3.4;
      o.traffic.kspin = 0;
    }
  }
  const tx = nz,
    tz = -nx;
  const sep = dx * tx + dz * tz;
  const ra = radius(a, tx, tz),
    rb = radius(b, tx, tz);
  const along = (Math.min(ra, sep + rb) + Math.max(-ra, sep - rb)) * 0.5;
  const armA = -along,
    armB = sep - along;
  const inertiaA = (a.inv * 3) / (a.hw * a.hw + a.hl * a.hl);
  const inertiaB = (b.inv * 3) / (b.hw * b.hw + b.hl * b.hl);
  const vx = b.v.x - a.v.x,
    vz = b.v.z - a.v.z;
  const closing = -(vx * nx + vz * nz + contactVelocity(b) * armB - contactVelocity(a) * armA);
  if (closing <= 0) return true;
  const j = ((1 + (closing > 3 ? 0.14 : 0)) * closing) / (inv + inertiaA * armA ** 2 + inertiaB * armB ** 2);
  const f = clamp(-(vx * tx + vz * tz) / inv, -j * 0.24, j * 0.24);
  const ix = nx * j + tx * f,
    iz = nz * j + tz * f;
  a.v.x -= ix * a.inv;
  a.v.z -= iz * a.inv;
  b.v.x += ix * b.inv;
  b.v.z += iz * b.inv;
  angular(a, -j * armA * inertiaA);
  angular(b, j * armB * inertiaB);
  if (closing > 2.4) {
    const impulse = Math.min(27, closing * 0.72);
    if (a.car) a.car.st.impact = impulse * 0.62;
    if (b.car) b.car.st.impact = impulse * 0.62;
    if (a.car?.isPlayer || b.car?.isPlayer) {
      const event =
        a.cop || b.cop ? 'police-hit' : a.traffic || b.traffic ? 'collide-traffic' : 'collide-car';
      ctx.bus.emit(event, { impulse, x: (a.p.x + b.p.x) / 2, y: a.p.y + 0.45, z: (a.p.z + b.p.z) / 2 });
      ctx.shake(Math.min(0.79, impulse / 30));
    }
  }
  return true;
}
export function contacts(ctx: Ctx) {
  const all: Body[] = [];
  function add(v: Vehicle, cop: boolean) {
    const a = body(v.position, v.velocity, v.yaw, cop ? 1.065 : 1.075, cop ? 2.385 : 2.49, v.spec.mass);
    a.car = v;
    a.cop = cop;
    all.push(a);
  }
  for (const r of ctx.racers.list) if (!r.finished) add(r.vehicle, false);
  for (const u of ctx.police.units) if (u.active) add(u.vehicle, true);
  for (const c of ctx.traffic.cars)
    if (c.group.visible && c.active) {
      const a = body(c.pos, c.kvel, c.yaw, 0.995, 2.265, 1510);
      a.traffic = c;
      all.push(a);
    }
  for (const [i, { group }] of ctx.police.blocks.pair.entries())
    if (group.visible) {
      const m = ctx.police.blocks.motion[i];
      const a = body(group.position, m.v, group.rotation.y, 1.07, 2.39, 2200);
      a.block = m;
      a.cop = true;
      all.push(a);
    }
  for (let iter = 0; iter < 10; iter++) {
    let overlap = false;
    for (const a of all) solveWalls(ctx, a);
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        if (pair(ctx, all[i], all[j])) overlap = true;
      }
    if (!overlap) break;
  }
  for (const a of all) {
    if (a.car) a.car.st.speed = a.v.x * Math.sin(a.car.yaw) + a.v.z * Math.cos(a.car.yaw);
    if (a.traffic) {
      a.traffic.group.position.copy(a.p);
      a.traffic.group.rotation.y = a.traffic.yaw;
    }
  }
}
