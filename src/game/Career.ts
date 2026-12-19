import * as THREE from 'three';
import { RaceState, clamp, wrapAngle, type Ctx } from '../types';
import { junction, distance, route, ground, grade, type Point } from '../world/Streets';
import type { Racer } from './Racers';

export type Mission = {
  name: string;
  kind: 'Run' | 'Sprint' | 'Escape' | 'Speed trap' | 'Duel';
  path: number[];
  limit: number;
  pay: number;
  opponent?: string;
};
// Each leg connects two numbered junctions. GPS plans the intervening bends.
export const events: Mission[] = [
  { name: 'First light', kind: 'Run', path: [49, 82, 80, 58], limit: 66, pay: 1800 },
  { name: 'Cross town', kind: 'Sprint', path: [58, 36, 73, 75, 87], limit: 0, pay: 2400 },
  { name: 'Red alert', kind: 'Escape', path: [87, 43], limit: 75, pay: 2600 },
  { name: 'High society', kind: 'Duel', path: [43, 40, 7, 3, 36], limit: 0, pay: 4200, opponent: 'Mara' },
  { name: 'Harbor rush', kind: 'Speed trap', path: [36, 33, 0, 110, 111, 99], limit: 178, pay: 2700 },
  { name: 'Pier to pier', kind: 'Run', path: [88, 90, 24, 22, 0, 4], limit: 112, pay: 3200 },
  { name: 'Steel district', kind: 'Sprint', path: [4, 17, 42, 52, 50, 94, 97], limit: 0, pay: 4300 },
  {
    name: 'Midnight mile',
    kind: 'Duel',
    path: [97, 53, 45, 12, 19, 41],
    limit: 0,
    pay: 6000,
    opponent: 'Voss',
  },
  { name: 'Afterburn', kind: 'Speed trap', path: [41, 96, 89], limit: 211, pay: 4400 },
  { name: 'Cold trail', kind: 'Escape', path: [89, 23], limit: 57, pay: 4900 },
  { name: 'Last call', kind: 'Run', path: [23, 31, 108, 93, 67, 33], limit: 169, pay: 6100 },
  {
    name: 'King of the port',
    kind: 'Duel',
    path: [33, 99, 109, 10, 1, 45, 49],
    limit: 0,
    pay: 12000,
    opponent: 'Kuro',
  },
];
export const chapters = ['New blood', 'Fast money', 'City crown'];
export const money = (n: number) => '$' + n.toLocaleString('en-US');
export const upgrades = ['engine', 'grip', 'boost'] as const;
export type Tune = (typeof upgrades)[number];
const key = 'apex.career.1';
const sameLevel = (a: Point, b: Point) => Math.abs((a.y ?? 0) - (b.y ?? 0)) < 5;
const unit = (p: Point, q: Point) => Math.atan2(q.x - p.x, q.z - p.z);
export function lengthOf(points: Point[]) {
  return points.slice(1).reduce((d, p, i) => d + distance(p, points[i]), 0);
}
export function goal(m: Mission) {
  if (m.kind === 'Escape') return `Lose the police in ${m.limit} s`;
  if (m.kind === 'Speed trap') return `Cross the finish at ${m.limit} km/h`;
  if (m.kind === 'Run') return `Reach the finish in ${m.limit} s`;
  return m.kind === 'Duel' ? `Beat ${m.opponent} to the finish` : 'Finish first against two rivals';
}
interface Profile {
  cash: number;
  rep: number;
  best: number[];
  tune: Record<Tune, number>;
}
const clampInt = (x: unknown, max: number) =>
  typeof x === 'number' && Number.isFinite(x) ? clamp(Math.floor(x), 0, max) : 0;
function load(): Profile {
  const record: Profile = { cash: 0, rep: 0, best: [], tune: { engine: 0, grip: 0, boost: 0 } };
  try {
    const p = JSON.parse(localStorage.getItem(key) || 'null');
    if (p) {
      record.cash = clampInt(p.cash, 1e8);
      record.rep = clampInt(p.rep, 1e7);
      for (const id of upgrades) record.tune[id] = clampInt(p.tune?.[id], 3);
      if (Array.isArray(p.best))
        for (const x of p.best.slice(0, events.length)) {
          if (!Number.isFinite(x) || x <= 0) break;
          record.best.push(x);
        }
    }
  } catch {}
  return record;
}
const v3 = new THREE.Vector3();
export class Career {
  data = load();
  selected = Math.min(events.length - 1, this.data.best.length);
  active: Mission | null = null;
  path: Point[] = [];
  waypoint: Point | null = null;
  directions: Point[] = [];
  board = false;
  cleared = false;
  reward = 0;
  rep = 0;
  result = '';
  message = '';
  messageLeft = 0;
  private ai = new Map<Racer, number>();
  private lastRoute = 0;
  private gateIndex = -1;

  private plans = new Map<Racer, { points: Point[]; time: number }>();
  private start: { x: number; z: number; y?: number; yaw: number } = { x: -3, z: -134, yaw: 0 };
  private rivalTime = 0;
  private driving = false;
  private edge = 0;
  private siren = false;
  private velocity = 0;
  private streetMode: 'roam' | 'career' = 'career';
  get count() {
    return this.data.best.length;
  }
  get index() {
    return this.edge;
  }
  get opponents() {
    return this.active?.kind === 'Duel' ? 1 : this.active?.kind === 'Sprint' ? 2 : 0;
  }
  get next() {
    return this.active && this.active.kind !== 'Escape' ? this.path[this.edge] : this.waypoint;
  }
  get carSpeed() {
    return this.velocity;
  }
  get rank() {
    return this.count === events.length ? 'Champion' : chapters[Math.floor(this.count / 4)];
  }
  get objective() {
    return this.active ? goal(this.active) : '';
  }
  get destination() {
    return this.waypoint;
  }
  get mode() {
    return this.streetMode;
  }
  get available() {
    return !this.active && this.driving;
  }
  get unlocked() {
    return Math.min(this.count, events.length - 1);
  }
  price(k: Tune) {
    return [1500, 3900, 7300, 0][this.data.tune[k]];
  }
  save() {
    try {
      localStorage.setItem(key, JSON.stringify(this.data));
      return true;
    } catch {
      this.toast('Storage unavailable · session only', 6);
      return false;
    }
  }
  buy(k: Tune) {
    const fee = this.price(k);
    if (!fee || fee > this.data.cash || this.active) return;
    this.data.cash -= fee;
    this.data.tune[k]++;
    this.save();
  }
  toast(s: string, t = 3) {
    this.message = s;
    this.messageLeft = t;
  }
  enter(ctx: Ctx, mode: 'career' | 'roam') {
    this.streetMode = mode;
    this.selected = this.unlocked;
    this.start = { x: -3, z: -134, yaw: 0 };
    this.waypoint = null;
    this.cruise(ctx, false);
    if (mode === 'career') this.openBoard(ctx);
    else this.toast('M   City map     /     H   Start chase', 4);
  }
  cruise(ctx: Ctx, here = true) {
    const v = ctx.racers.player.vehicle;
    if (here) this.start = { x: v.position.x, z: v.position.z, y: v.position.y, yaw: v.yaw };
    this.active = null;
    this.driving = true;
    this.path = [];
    this.ai.clear();
    this.plans.clear();
    this.board = false;
    this.messageLeft = 0;
    this.lastRoute = 0;
    this.directions = [];
    ctx.race.start(ctx, this.streetMode, 1);
    ctx.race.state = RaceState.Racing;
    ctx.race.countdown = 0;
    this.refreshRoute(ctx);
  }
  openBoard(ctx: Ctx) {
    if (this.active || !ctx.race.racing) return;
    this.board = true;
    ctx.race.pauseToggle();
  }
  closeBoard(ctx: Ctx) {
    if (!this.board) return;
    this.board = false;
    if (ctx.race.state === RaceState.Paused) ctx.race.pauseToggle();
  }
  leave() {
    this.board = false;
    this.active = null;
    this.driving = false;
    this.waypoint = null;
    this.directions = [];
  }
  travel(ctx: Ctx, p: Point | null) {
    this.waypoint = p;
    this.closeBoard(ctx);
    this.refreshRoute(ctx);
  }
  begin(ctx: Ctx, i = this.selected) {
    if (
      !Number.isInteger(i) ||
      i < 0 ||
      i > this.unlocked ||
      (ctx.police.heat && this.driving && !this.active)
    )
      return;
    this.selected = i;
    this.board = false;
    this.driving = false;
    this.active = events[i];
    this.path = this.active.path.map(junction);
    this.waypoint = null;
    this.directions = [];
    this.cleared = false;
    this.result = '';
    this.reward = this.rep = this.messageLeft = 0;
    this.ai.clear();
    this.plans.clear();
    this.rivalTime = 0;
    this.gateIndex = -1;
    this.edge = 1;
    this.siren = false;
    ctx.race.start(ctx, 'career', 1);
    this.refreshRoute(ctx);
  }
  place(r: Racer, i: number) {
    const v = r.vehicle;
    v.tune = r.isPlayer ? this.data.tune : { engine: 0, grip: 0, boost: 0 };
    if (this.active) {
      const p = this.path[0],
        yaw = unit(p, route(p, this.path[1])[0]);
      const side = [-2.8, 2.8, 6.7][i],
        back = i === 2 ? 7 : 0;
      v.placeAt(
        v3.set(
          p.x + Math.cos(yaw) * side - Math.sin(yaw) * back,
          p.y + 0.52,
          p.z - Math.sin(yaw) * side - Math.cos(yaw) * back,
        ),
        yaw,
      );
      if (i) {
        this.ai.set(r, 1);
        r.name = this.active.opponent ?? ['', 'Rin', 'Cole'][i];
      }
    } else
      v.placeAt(
        v3.set(this.start.x, ground(this.start.x, this.start.z, this.start.y) + 0.52, this.start.z),
        this.start.yaw,
      );
    const pos = v.position;
    pos.y = ground(pos.x, pos.z, pos.y) + 0.52;
    const slope = grade(pos, v.yaw);
    v.st.bodyPitch = slope.pitch;
    v.st.bodyRoll = -slope.bank;
  }
  driveAI(ctx: Ctx, r: Racer, dt: number) {
    const v = r.vehicle,
      idx = this.ai.get(r) ?? 1,
      p = this.path[idx];
    if (!p || !this.active) return;
    const d = distance(p, v.position),
      speed = Math.abs(v.st.speed);
    const next = this.path[idx + 1],
      offset = r.place === 2 ? 2.6 : -2.6;
    let plan = this.plans.get(r);
    if (!plan || ctx.race.time - plan.time > 0.105) {
      plan = { points: route(v.position, p), time: ctx.race.time };
      this.plans.set(r, plan);
    }
    const path = plan.points,
      look = clamp(8 + speed * 0.44, 10, 37);
    const goal = path.find((q) => distance(q, v.position) > look) ?? p;
    const yaw = unit(v.position, goal);
    const bias = offset * Math.min(1, d / 24);
    const x = goal.x + Math.cos(yaw) * bias,
      z = goal.z - Math.sin(yaw) * bias;
    const error = wrapAngle(Math.atan2(x - v.position.x, z - v.position.z) - v.yaw);
    let target = 43 + this.selected * 1.45;
    if (next) target = Math.min(target, Math.sqrt(106 + Math.max(0, d - 14) * 27));
    for (let i = 1; i < path.length - 1 && i < 9; i++) {
      const a = path[i - 1],
        b = path[i],
        c = path[i + 1];
      const bend = Math.abs(wrapAngle(unit(b, c) - unit(a, b)));
      const cap = bend > 0.48 ? 9 : Math.sqrt((21 * distance(a, b)) / Math.max(0.001, bend));
      target = Math.min(target, Math.sqrt(cap * cap + 25 * Math.max(0, distance(b, v.position) - 15)));
    }
    if (Math.abs(error) > 0.49) target = 10;
    const input = v.input;
    input.steer = clamp(
      ((error - v.st.slipAngle * 0.46) * 3.9) / Math.max(0.55, v.steeringRate(speed)),
      -1,
      1,
    );
    input.brake = speed > target ? clamp((speed - target) * 0.55, 0, 1) : 0;
    input.throttle = clamp((target - speed) * 0.47, 0, 1);
    input.handbrake = false;
    input.nitro = this.selected > 5 && speed > 28 && d > 170 && target > speed + 10;
    if (v.stuckTimer > 1.5) {
      // Recover in the lane already driven, away from the player.
      if (distance(v.position, ctx.racers.player.position) > 23) {
        v.respawnToTrack(ctx.track);
        v.yaw = yaw;
      } else {
        input.brake = 1;
        input.throttle = 0;
        input.steer *= -1;
      }
    }
    if (d < (next ? 10 : 12)) {
      this.ai.set(r, idx + 1);
      this.plans.delete(r);
      if (!next) {
        this.rivalTime = ctx.race.time;
        r.finished = true;
      }
    }
  }
  nearby(p: Point) {
    return events.findIndex(
      (m, i) =>
        i <= this.unlocked && distance(p, junction(m.path[0])) < 20 && sameLevel(p, junction(m.path[0])),
    );
  }
  challenge(ctx: Ctx) {
    if (!ctx.race.racing || this.active || ctx.police.heat) return;
    const i = this.nearby(ctx.racers.player.position);
    if (i >= 0) this.begin(ctx, i);
  }
  private finish(ctx: Ctx, won: boolean, reason: string) {
    const m = this.active;
    if (!ctx.race.racing || !m) return;
    this.cleared = won;
    this.result = reason;
    if (won) {
      const first = this.selected === this.count;
      const prev = this.data.best[this.selected];
      const metric = m.kind === 'Speed trap' ? this.velocity : ctx.race.time;
      if (!prev || (m.kind === 'Speed trap' ? metric > prev : metric < prev))
        this.data.best[this.selected] = metric;
      this.reward = Math.round(m.pay * (first ? 1 : 0.25));
      this.rep = first ? (m.kind === 'Duel' ? 500 : 200) : 50;
      this.data.cash += this.reward;
      this.data.rep += this.rep;
      this.save();
      ctx.bus.emit('finish', { place: 1 });
    }
    ctx.race.state = RaceState.Results;
    ctx.bus.emit('ui', { name: 'results' });
  }
  arrest(ctx: Ctx) {
    ctx.bus.emit('busted');
    if (this.active) {
      this.finish(ctx, false, 'Busted');
      return;
    }
    ctx.police.release();
    ctx.racers.player.vehicle.respawnToTrack(ctx.track);
    this.toast('Busted  /  Released on patrol warning', 4);
  }
  escape(ctx: Ctx) {
    if (this.active?.kind === 'Escape') this.finish(ctx, true, 'Escaped');
    else if (!this.active) {
      this.data.cash += 400;
      this.data.rep += 60;
      this.toast('Escaped    +$400   /   +60 REP', 4);
      this.save();
    } else this.toast('Police evaded');
  }
  refreshRoute(ctx: Ctx) {
    const start = ctx.racers.player.position;
    const target = this.next;
    this.directions = target ? route(start, target) : [];
    this.lastRoute = ctx.time;
  }
  update(ctx: Ctx, dt: number) {
    const p = ctx.racers.player.position;
    if (!ctx.race.racing) return;
    this.messageLeft -= dt;
    const m = this.active;
    if (m) {
      if (m.kind === 'Escape') {
        if (!this.siren) {
          ctx.police.startChase(this.selected > 5 ? 3 : 1);
          this.siren = true;
        }
        if (ctx.race.time >= m.limit) this.finish(ctx, false, 'Time expired');
      } else {
        if (m.kind === 'Run' && ctx.race.time > m.limit) {
          this.finish(ctx, false, 'Time expired');
          return;
        }
        if (this.rivalTime) {
          this.finish(ctx, false, 'Outrun');
          return;
        }
        const target = this.path[this.edge];
        if (distance(p, target) < 13.6 && sameLevel(p, target)) {
          this.edge++;
          ctx.bus.emit('checkpoint');
          if (this.edge === this.path.length) {
            this.velocity = Math.round(Math.abs(ctx.racers.player.vehicle.st.speed) * 3.6);
            const win = m.kind !== 'Speed trap' || this.velocity >= m.limit;
            this.finish(ctx, win, win ? 'Event won' : 'Below target');
            return;
          }
          this.refreshRoute(ctx);
        }
      }
    } else if (this.waypoint && distance(p, this.waypoint) < 14 && sameLevel(p, this.waypoint)) {
      this.waypoint = null;
      this.toast('Destination reached');
      this.refreshRoute(ctx);
    }
    if (ctx.time - this.lastRoute > 0.3) this.refreshRoute(ctx);
  }
  showMarkers(ctx: Ctx) {
    const { gate, beacon } = ctx.district;
    const next = this.next;
    gate.visible = !!(this.active && next);
    if (next && gate.visible && this.gateIndex !== this.edge) {
      this.gateIndex = this.edge;
      gate.position.set(next.x, next.y ?? 0, next.z);
      const incoming = route(next, this.path[this.edge - 1])[0];
      const yaw = unit(incoming, next),
        slope = grade(next, yaw);
      gate.rotation.set(-slope.pitch, yaw, slope.bank, 'YXZ');
    }
    let marker = next;
    if (!this.active && !marker && !ctx.police.heat) {
      const p = ctx.racers.player.position;
      let best = 220;
      for (let i = 0; i <= this.unlocked; i++) {
        const q = junction(events[i].path[0]),
          d = distance(p, q);
        if (d < best) {
          best = d;
          marker = q;
        }
      }
    }
    beacon.visible = !!marker && distance(ctx.racers.player.position, marker) > 15;
    if (marker) beacon.position.set(marker.x, marker.y ?? 0, marker.z);
  }
}
