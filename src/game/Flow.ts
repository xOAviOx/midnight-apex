import { clamp, mulberry32, type Ctx } from '../types';
import {
  closestRoad,
  depart,
  distance,
  grade,
  green,
  terrain,
  links,
  peer,
  type Street,
} from '../world/Streets';
import type { Traffic } from './Traffic';

type Car = Traffic['cars'][number];
type Journey = {
  road: Street;
  from: number;
  next: Street;
  previous?: Street;
  outer: boolean;
  along: number;
  pace: number;
  think: number;
  target: number;
};
const lane = (e: Street, outer: boolean) => -(outer && e.half >= 8 ? e.half * 0.72 : e.half > 8 ? 2.7 : 2.35);

// Interpolate the ends of two lanes as a cubic, so a turning car follows
// the corner and rotates through it instead of pivoting at a junction.
function pose(j: Journey) {
  const { road, from, along, outer } = j;
  const left = road.length - along;
  if (left >= 13 && (along >= 13 || !j.previous)) return depart(road, from, along, lane(road, outer));
  const a = left < 13 ? road : j.previous!,
    b = left < 13 ? j.next : road,
    node = left < 13 ? peer(road, from) : from;
  const t = (left < 13 ? 13 - left : along + 13) / 26,
    l = 1 - t;
  const p = depart(a, node, 13, -lane(a, outer)),
    q = depart(b, node, 13, lane(b, outer));
  const x = p.x * l * l * (1 + 2 * t) + q.x * t * t * (1 + 2 * l) - 27 * l * t * (p.tx * l + q.tx * t);
  const z = p.z * l * l * (1 + 2 * t) + q.z * t * t * (1 + 2 * l) - 27 * l * t * (p.tz * l + q.tz * t);
  const dx = 6 * l * t * (q.x - p.x) - 27 * (l * (1 - 3 * t) * p.tx + t * (2 - 3 * t) * q.tx);
  const dz = 6 * l * t * (q.z - p.z) - 27 * (l * (1 - 3 * t) * p.tz + t * (2 - 3 * t) * q.tz);
  const norm = Math.hypot(dx, dz) || 1;
  return { x, z, y: terrain(x, z), tx: dx / norm, tz: dz / norm };
}

export class Flow {
  private routes = new WeakMap<Car, Journey>();
  private rng = mulberry32(38475);
  private limit = 0;
  private choose(e: Street, node: number) {
    const choices = links[node].filter((k) => k !== e && k.kind !== 'cut');
    if (!choices.length) return links[node].find((k) => k !== e) ?? e;
    const incoming = depart(e, node, 10);
    if (this.rng() < 0.68) {
      let best = -Infinity,
        road = choices[0];
      for (const other of choices) {
        const q = depart(other, node, 10),
          dot = -q.tx * incoming.tx - q.tz * incoming.tz;
        if (dot > best) {
          best = dot;
          road = other;
        }
      }
      return road;
    }
    return choices[Math.floor(this.rng() * choices.length)];
  }
  reset(ctx: Ctx, cars: Car[]) {
    this.routes = new WeakMap();
    this.limit = ctx.career.active ? Math.round(cars.length * 0.39) : cars.length;
    for (const c of cars) c.group.visible = c.active = false;
    for (let i = 0; i < this.limit; i++) this.spawn(ctx, cars[i], true, i);
  }
  spawn(ctx: Ctx, c: Car, initial = false, idx = -1) {
    const v = ctx.racers.player.vehicle,
      origin = v.position;
    const free = !ctx.career.active;
    c.active = c.group.visible = false;
    this.routes.delete(c);
    for (let n = 0; n < 14; n++) {
      const first = initial && free && origin.x === -3 && origin.z === -134 && idx < 5 && n === 0;
      const ahead = this.rng() < 0.32,
        theta = v.yaw + (ahead ? (this.rng() - 0.5) * 0.4 : this.rng() * Math.PI * 2);
      const d = initial ? 70 + this.rng() * 305 : 190 + this.rng() * 215;
      const x = first ? 0 : origin.x + Math.sin(theta) * d;
      const z = first ? [-30, -4, 34, 84, 110][idx] : origin.z + Math.cos(theta) * d;
      const q = closestRoad(x, z);
      const road = q.e;
      if (road.kind === 'cut' || q.dist > 110) continue;
      const reverse = first ? idx === 0 || idx === 2 || idx === 4 : this.rng() < 0.5;
      const from = reverse ? road.b : road.a;
      const along = clamp(reverse ? road.length - q.s : q.s, 24, road.length - 24);
      const pace = 12 + this.rng() * 8;
      const j: Journey = {
        road,
        from,
        along,
        outer: first ? idx < 2 : this.rng() < 0.55,
        pace,
        target: pace,
        think: 0,
        next: this.choose(road, peer(road, from)),
      };
      const p = pose(j),
        range = distance(p, origin);
      if (range < (initial ? (free ? 53 : 112) : 170) || range > 425) continue;
      if (ctx.traffic.cars.some((o) => o !== c && o.active && distance(o.pos, p) < 14)) continue;
      if (
        ctx.racers.list.some((o) => distance(o.position, p) < 16) ||
        ctx.police.units.some((o) => o.active && distance(o.vehicle.position, p) < 15)
      )
        continue;
      this.routes.set(c, j);
      c.speed = pace;
      c.knocked = false;
      c.kspin = 0;
      c.active = c.group.visible = true;
      this.sync(c, p);
      return;
    }
  }
  private sync(c: Car, p: ReturnType<typeof pose>) {
    c.pos.set(p.x, p.y, p.z);
    c.yaw = Math.atan2(p.tx, p.tz);
    c.kvel.set(c.speed * p.tx, 0, c.speed * p.tz);
    c.group.position.copy(c.pos);
    const s = grade(c.pos, c.yaw);
    c.group.rotation.set(-s.pitch, c.yaw, s.bank, 'YXZ');
  }
  move(ctx: Ctx, c: Car, index: number, dt: number) {
    if (index >= this.limit) return;
    if (!c.active || distance(ctx.racers.player.position, c.pos) > 482) {
      if (dt > 0) this.spawn(ctx, c);
      return;
    }
    if (!dt) return;
    const j = this.routes.get(c);
    if (!j || distance(pose(j), c.pos) > 3) {
      // A car displaced from its path retains momentum until it comes to rest.
      c.knocked = true;
      c.ktime = 3;
      c.pos.addScaledVector(c.kvel, dt);
      return;
    }
    const { road, along, from } = j;
    const left = road.length - along,
      node = peer(road, from);
    j.think -= dt;
    if (j.think <= 0) {
      j.think = 0.09 + this.rng() * 0.05;
      let want = j.pace * (road.kind === 'avenue' ? 1 : 1.35);
      if (left < 65) {
        const d = depart(j.next, node, 13),
          turn = d.tx * Math.sin(c.yaw) + d.tz * Math.cos(c.yaw);
        if (turn < 0.6) want = Math.min(want, Math.sqrt(42 + Math.max(left - 14, 0) * 9));
        if (!green(road, node, ctx.race.time) && left > 17 + c.speed * 0.42) {
          want = Math.min(want, Math.sqrt(13 * Math.max(0, left - 19)));
        }
      }
      const x = Math.sin(c.yaw),
        z = Math.cos(c.yaw);
      // Keep a rolling gap when the driver is parked or braking in the lane.
      for (const r of ctx.racers.list) {
        const dx = r.position.x - c.pos.x,
          dz = r.position.z - c.pos.z;
        const gap = dx * x + dz * z;
        if (
          gap <= 0 ||
          gap > 49 ||
          Math.abs(dx * z - dz * x) > 2.25 ||
          Math.abs(c.pos.y - r.position.y) > 2.8
        )
          continue;
        const lead = r.vehicle.velocity.x * x + r.vehicle.velocity.z * z;
        if (lead >= -1) want = Math.min(want, Math.max(0, lead + 0.83 * (gap - 7 - c.speed * 0.62)));
      }
      for (const other of ctx.traffic.cars) {
        if (!other.active || other === c || Math.abs(c.pos.y - other.pos.y) > 2.6) continue;
        const dx = other.pos.x - c.pos.x,
          dz = other.pos.z - c.pos.z;
        const gap = dx * x + dz * z;
        // Give an occupied intersection time to clear before merging.
        if (left > 13 && left < 40 && dx * dx + dz * dz < left * left && !other.knocked) {
          const plan = this.routes.get(other);
          if (
            plan &&
            ((plan.from === node && plan.along < 10) ||
              (peer(plan.road, plan.from) === node && plan.road.length - plan.along < 12))
          )
            want = Math.min(want, Math.sqrt(13 * Math.max(0, left - 15)));
        }
        if (gap <= 0 || gap > 42 || Math.abs(dx * z - dz * x) > 2.35) continue;
        const lead = Math.max(0, x * other.kvel.x + z * other.kvel.z);
        want = Math.min(want, Math.max(0, lead + (gap - 7 - c.speed * 0.58) * 0.9));
      }
      j.target = want;
      c.group.userData.stopLights.emissiveIntensity = want < c.speed - 1 || c.speed < 1 ? 5 : 1.5;
    }
    c.speed += clamp(j.target - c.speed, -8.8 * dt, 3.5 * dt);
    j.along += dt * c.speed;
    if (j.along >= road.length) {
      j.previous = road;
      j.along -= road.length;
      j.road = j.next;
      j.from = node;
      j.next = this.choose(j.road, peer(j.road, node));
    }
    this.sync(c, pose(j));
    c.wheelSpin = (c.wheelSpin + (dt * c.speed) / 0.32) % (2 * Math.PI);
    for (const w of c.wheels) w.rotation.x = c.wheelSpin;
  }
}
