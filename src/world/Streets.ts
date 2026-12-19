import * as THREE from 'three';
import { bay } from './Bay';
import { clamp } from '../types';

export type Point = { x: number; z: number; y?: number };
export type Station = Point & { y: number; tx: number; tz: number; s: number };
export type Street = {
  a: number;
  b: number;
  name: string;
  kind: 'avenue' | 'flyover' | 'cut' | 'bay';
  half: number;
  points: Station[];
  length: number;
  index: number;
};
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const ease = (v: number) => {
  const x = clamp(v, 0, 1);
  return x * x * (3 - 2 * x);
};
const hill = (x: number, z: number, cx: number, cz: number, rx: number, rz: number) =>
  ease(1 - ((x - cx) / rx) ** 2 - ((z - cz) / rz) ** 2);
// The same continuous terrain backs the road mesh, suspension and architecture.
// Keep the quays and the two ends of the causeway at sea level.
export function terrain(x: number, z: number) {
  return (
    42 * hill(x, z, -280, 832, 725, 584) +
    27 * hill(x, z, 745, 264, 530, 610) +
    17 * hill(x, z, -490, -668, 505, 473) +
    13 * hill(x, z, 540, -803, 468, 442)
  );
}
const xs = [-1020, -838, -614, -386, -170, 0, 186, 391, 665, 856, 1060];
const zs = [-925, -705, -520, -281, -65, 130, 348, 529, 789, 1015];
// Centreline controls. Offset each district separately, keeping the
// waterfront and the short stretch outside the Midtown garage aligned.
const nodes: Point[] = [];
for (let j = 0; j < zs.length; j++)
  for (let i = 0; i < xs.length; i++) {
    const u = xs[i],
      v = zs[j];
    let x =
      u +
      (i === 0 ? 0 : i === 10 ? 21 : 1) *
        (i === 10
          ? Math.sin(j * 1.53)
          : 51 * Math.sin(j * 1.53 + i * 0.8) + 23 * Math.cos(i * 2.4 - j * 1.27));
    let z = v + (j === 0 || j === 9 ? 20 : 65) * Math.sin(1.26 * i - 0.92 * j) + 14 * Math.sin(i * 1.62 + j);
    if (i === 0 && (j === 0 || j === 9)) z = v;
    if (i === 5 && j >= 3 && j <= 5) {
      x = u;
      z = v;
    }
    if (j === 5 && Math.abs(i - 5) === 1) z = v;
    if (i === 4 && j >= 7 && j <= 8) x = -195;
    if (i === 4 && j === 5) x = -186;
    if (i === 4 && j === 6) {
      x = -188;
      z = 358;
    }
    if (i === 5 && j === 6) {
      x = 61;
      z = 334;
    }
    nodes.push({ x, z, y: terrain(x, z) });
  }
nodes.push({ ...bay[95], y: 0 }, { ...bay[225], y: 0 });
export const junction = (i: number) => nodes[i];
export const network: Street[] = [];
export const links: Street[][] = nodes.map(() => []);
const blockSize = 40;
type Span = { e: Street; i: number; x: number; z: number; dx: number; dz: number; inv: number; len: number };
const bins = new Map<number, Span[]>();
const segments: Span[] = [];
const cell = (x: number, z: number) => Math.floor(x / blockSize) * 512 + Math.floor(z / blockSize);
function connect(a: number, b: number, path: Point[], kind: Street['kind'], name = '', half = 10.5) {
  const points: Station[] = [];
  const e: Street = { a, b, kind, name, points, length: 0, index: network.length, half };
  network.push(e);
  links[a].push(e);
  links[b].push(e);
  for (const [i, p] of path.entries()) {
    const l = path[Math.max(0, i - 1)],
      r = path[Math.min(path.length - 1, i + 1)];
    const d = distance(l, r) || 1;
    if (i) e.length += distance(l, p);
    points.push({
      x: p.x,
      z: p.z,
      y: terrain(p.x, p.z),
      tx: (r.x - l.x) / d,
      tz: (r.z - l.z) / d,
      s: e.length,
    });
  }
  for (const [i, p] of points.entries()) {
    if (kind === 'flyover') p.y += rise(e, p.s);
    if (i === 0) continue;
    const l = points[i - 1],
      len = p.s - l.s;
    const span = { e, i: i - 1, x: l.x, z: l.z, dx: p.x - l.x, dz: p.z - l.z, inv: 1 / (len * len), len };
    segments.push(span);
    for (
      let u = Math.floor((Math.min(l.x, p.x) - 24) / blockSize);
      u <= Math.floor((Math.max(l.x, p.x) + 24) / blockSize);
      u++
    )
      for (
        let v = Math.floor((Math.min(l.z, p.z) - 24) / blockSize);
        v <= Math.floor((Math.max(l.z, p.z) + 24) / blockSize);
        v++
      ) {
        const key = u * 512 + v;
        if (!bins.has(key)) bins.set(key, []);
        bins.get(key)!.push(span);
      }
  }
}
const rise = (e: Street, s: number) => 12.8 * ease((Math.min(s, e.length - s) - 30) / 168);
function spline(controls: Point[], step: number) {
  const curve = new THREE.CatmullRomCurve3(controls.map((p) => new THREE.Vector3(p.x, 0, p.z)));
  return curve.getSpacedPoints(Math.ceil(curve.getLength() / step)).map(({ x, z }) => ({ x, z }));
}
// The avenue tangents continue across successive intersections. A few streets
// terminate at parks or industrial lots instead of crossing every district.
const breaks = new Set([
  '14-25',
  '30-31',
  '56-67',
  '75-86',
  '78-79',
  '92-103',
  '7-8',
  '47-48',
  '39-40',
  '95-96',
  '27-38',
  '68-69',
]);
function avenue(ids: number[]) {
  const c = new THREE.CatmullRomCurve3(ids.map((i) => new THREE.Vector3(nodes[i].x, 0, nodes[i].z)));
  for (let k = 0; k < ids.length - 1; k++) {
    const a = ids[k],
      b = ids[k + 1];
    if (breaks.has(a + '-' + b)) continue;
    const n = Math.ceil(distance(nodes[a], nodes[b]) / 5);
    const line = Array.from({ length: n + 1 }, (_, j) => {
      const { x, z } = c.getPoint((k + j / n) / (ids.length - 1));
      if ((a === 38 || a === 49) && b - a === 11) return { x: 0, z };
      return { x, z };
    });
    connect(a, b, line, 'avenue');
  }
}
for (let i = 0; i < 11; i++) avenue(zs.map((_, j) => j * 11 + i));
for (let j = 0; j < 10; j++) avenue(xs.map((_, i) => j * 11 + i));
const viaduct = (a: number, b: number, name: string, via: number[][]) =>
  connect(a, b, spline([nodes[a], ...via.map(([x, z]) => ({ x, z })), nodes[b]], 4), 'flyover', name, 8.3);
viaduct(36, 73, 'Skyline Flyover', [
  [-258, -111],
  [-55, -32],
  [103, 38],
  [272, 202],
]);
viaduct(17, 42, 'Foundry Link', [
  [354, -567],
  [525, -524],
  [691, -420],
]);
viaduct(67, 93, 'Parkway Viaduct', [
  [-663, 477],
  [-419, 540],
  [-225, 561],
  [-105, 645],
]);
for (const [a, b, shift] of [
  [1, 13, 20],
  [12, 24, -23],
  [18, 8, 14],
  [30, 20, -13],
  [26, 38, 22],
  [27, 39, -19],
  [33, 45, 21],
  [48, 38, 14],
  [51, 41, 16],
  [58, 48, -14],
  [61, 51, -16],
  [64, 54, 12],
  [69, 81, 21],
  [75, 87, 17],
  [79, 91, 29],
  [82, 72, -13],
  [84, 96, 26],
  [90, 102, 12],
  [97, 107, 24],
]) {
  const p = nodes[a],
    q = nodes[b];
  const mid = {
    x: (p.x + q.x) / 2 + shift,
    z: (p.z + q.z) / 2 - shift * Math.sign((q.x - p.x) * (q.z - p.z)),
  };
  connect(a, b, spline([p, mid, q], 4), 'cut', 'Shortcut', 5.55);
}
connect(0, 110, [nodes[0], ...bay.slice(0, 96)], 'bay', 'Bay Expressway');
connect(110, 111, bay.slice(95, 226), 'bay', 'Bay Expressway');
connect(111, 99, [...bay.slice(225), nodes[99]], 'bay', 'Bay Expressway');
export const roadKm = network.reduce((n, e) => n + e.length, 0) / 1000;
export const flyovers = network.filter((e) => e.kind === 'flyover');
export const peer = (e: Street, node: number) => (e.a === node ? e.b : e.a);

export function sample(e: Street, at: number, side = 0): Station {
  const p = e.points,
    s = clamp(at, 0, e.length);
  let i = Math.min(p.length - 2, Math.floor((s / e.length) * (p.length - 1)));
  while (i > 0 && p[i].s > s) i--;
  while (i < p.length - 2 && p[i + 1].s < s) i++;
  const a = p[i],
    b = p[i + 1],
    t = (s - a.s) / (b.s - a.s);
  const tx = a.tx + (b.tx - a.tx) * t,
    tz = a.tz + (b.tz - a.tz) * t;
  const x = a.x + (b.x - a.x) * t + tz * side,
    z = a.z + (b.z - a.z) * t - tx * side;
  return { x, z, tx, tz, s, y: terrain(x, z) + (e.kind === 'flyover' ? rise(e, s) : 0) };
}
export function depart(e: Street, node: number, d: number, lateral = 0) {
  const dir = node === e.a ? 1 : -1;
  const p = sample(e, dir === 1 ? d : e.length - d, lateral * dir);
  p.tx *= dir;
  p.tz *= dir;
  return p;
}

type Projection = Station & { e: Street; dist: number; gap: number; side: number };
// The address of a road includes its deck height. Without that third coordinate
// the GPS, tire probes and walls could jump to a street below an overpass.
export function closestRoad(x: number, z: number, y?: number, edge = false, ignore?: Street): Projection {
  let best = Infinity,
    win: Span | undefined,
    f = 0,
    dist = 0;
  const base = terrain(x, z),
    level = y === undefined ? 0 : y - base;
  const test = (list: Span[]) => {
    for (const l of list) {
      if (l.e === ignore) continue;
      const dx = x - l.x,
        dz = z - l.z;
      const t = clamp((dx * l.dx + dz * l.dz) * l.inv, 0, 1);
      const u = dx - t * l.dx,
        v = dz - t * l.dz,
        d = u * u + v * v;
      const h = l.e.kind === 'flyover' ? rise(l.e, l.e.points[l.i].s + t * l.len) : 0;

      const dy = y === undefined ? 0 : Math.max(0, Math.abs(level - h) - 1.4);
      const rank = (edge ? Math.sqrt(d) - l.e.half : d) + (edge ? dy * 3 : dy * dy * 9);
      if (rank < best) {
        best = rank;
        win = l;
        f = t;
        dist = Math.sqrt(d);
      }
    }
  };
  const local = bins.get(cell(x, z));
  if (local) test(local);
  if (!win && ignore) return { gap: Infinity, dist: Infinity } as Projection;
  if (!win || (dist > 24 && !ignore && !edge)) test(segments);
  const l = win!,
    e = l.e;
  const s = e.points[l.i].s + f * l.len;
  const tx = l.dx / l.len,
    tz = l.dz / l.len;
  return {
    x: l.x + l.dx * f,
    z: l.z + l.dz * f,
    y: base + (e.kind === 'flyover' ? rise(e, s) : 0),
    e,
    s,
    tx,
    tz,
    dist,
    gap: dist - e.half,
    side: (x - l.x) * tz - (z - l.z) * tx,
  };
}
export function ground(x: number, z: number, y?: number) {
  const base = terrain(x, z);
  const list = bins.get(cell(x, z));
  if (!list) return base;
  let dist = Infinity,
    h = 0;
  for (const l of list) {
    if (l.e.kind !== 'flyover') continue;
    const dx = x - l.x,
      dz = z - l.z,
      t = clamp((dx * l.dx + dz * l.dz) * l.inv, 0, 1);
    const d = (dx - t * l.dx) ** 2 + (dz - t * l.dz) ** 2;
    if (d > 13 ** 2 || d >= dist) continue;
    dist = d;
    h = rise(l.e, l.e.points[l.i].s + t * l.len);
  }
  return h > 3 && y !== undefined && y < base + h * 0.5 ? base : base + h;
}
export function grade(p: Point, yaw: number) {
  const u = Math.sin(yaw),
    v = Math.cos(yaw);
  const pitch = (ground(p.x + u, p.z + v, p.y) - ground(p.x - u, p.z - v, p.y)) * 0.5;
  const bank = (ground(p.x + v, p.z - u, p.y) - ground(p.x - v, p.z + u, p.y)) * 0.5;
  return { pitch, bank };
}
export function onStreet(p: Point, yaw: number) {
  const q = closestRoad(p.x, p.z, p.y);
  const dir = Math.sin(yaw) * q.tx + Math.cos(yaw) * q.tz < 0 ? -1 : 1;
  const at = sample(q.e, q.s, -dir * 2.65);
  return { ...at, yaw: Math.atan2(dir * at.tx, dir * at.tz) };
}
export function district(p: Point) {
  const { x, z } = p;
  if (x < -1045) return 'Bay Expressway';
  const q = closestRoad(x, z, p.y);
  if (q.e.kind === 'flyover' && q.s > 25 && q.e.length - q.s > 25) return q.e.name;
  return x < -720
    ? 'Bayside'
    : z > 640
      ? 'North Park'
      : z < -580
        ? 'Ironworks'
        : x > 480
          ? 'Old Quarter'
          : x < -312
            ? 'Market Row'
            : 'Midtown';
}
export function solid(x: number, z: number, margin = 0, y?: number) {
  return closestRoad(x, z, y, true).gap + margin > 0;
}
export function clear(a: Point, b: Point, margin = 0) {
  if (a.y !== undefined && b.y !== undefined && Math.abs(a.y - b.y) > 4 + distance(a, b) * 0.31) return false;
  const n = Math.ceil(distance(a, b) / 5);
  for (let i = 1; i < n; i++) {
    const t = i / n,
      x = a.x + (b.x - a.x) * t,
      z = a.z + (b.z - a.z) * t;
    const y = a.y === undefined || b.y === undefined ? undefined : a.y + (b.y - a.y) * t;
    const q = closestRoad(x, z, y, true);
    if (q.gap + margin > 0 || (y !== undefined && Math.abs(q.y - y) > 4)) return false;
  }
  return true;
}
export function snap(p: Point): Point {
  const q = closestRoad(p.x, p.z, p.y);
  return sample(q.e, q.s);
}
// All-pairs paths between junctions. Runtime queries only need to compare the
// four ways to join the two partial streets, plus the same-street direct path.
const N = nodes.length,
  costs = Array.from({ length: N }, (_, i) => nodes.map((_, j) => (i === j ? 0 : Infinity)) as number[]);
const via: Street[][] = nodes.map(() => []);
for (const e of network) {
  costs[e.a][e.b] = costs[e.b][e.a] = e.length;
  via[e.a][e.b] = via[e.b][e.a] = e;
}
for (let k = 0; k < N; k++)
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const d = costs[i][k] + costs[k][j];
      if (costs[i][j] > d) {
        costs[i][j] = d;
        via[i][j] = via[i][k];
      }
    }
export function route(a: Point, b: Point): Point[] {
  const p = closestRoad(a.x, a.z, a.y),
    q = closestRoad(b.x, b.z, b.y);
  let best = p.e === q.e ? Math.abs(p.s - q.s) : Infinity,
    start = -1,
    end = -1;
  const left = (p: Projection, j: number) => (j === p.e.a ? p.s : p.e.length - p.s);
  for (const i of [p.e.a, p.e.b])
    for (const j of [q.e.a, q.e.b]) {
      const cost = left(p, i) + costs[i][j] + left(q, j);
      if (cost < best) {
        best = cost;
        start = i;
        end = j;
      }
    }
  const out: Point[] = [];
  const append = (e: Street, from: number, to: number) => {
    const count = Math.ceil(Math.abs(to - from) / 15);
    for (let i = 1; i <= count; i++) {
      const v = sample(e, from + ((to - from) * i) / count);
      if (!out.length && distance(a, v) < 6) continue;
      out.push(v);
    }
  };
  if (start === -1) append(p.e, p.s, q.s);
  else {
    append(p.e, p.s, start === p.e.a ? 0 : p.e.length);
    while (start !== end) {
      const e = via[start][end];
      append(e, start === e.a ? 0 : e.length, start === e.a ? e.length : 0);
      start = peer(e, start);
    }
    append(q.e, end === q.e.a ? 0 : q.e.length, q.s);
  }
  if (out.length && distance(out.at(-1)!, b) < 4) out.pop();
  out.push(b);
  return out;
}

// Signals pair opposing approaches. A short all-red interval clears the box.
export function green(e: Street, node: number, time: number) {
  if (e.kind === 'bay' || links[node].length <= 2) return true;
  const phase = (time + ((node * 7) % 16)) % 20;
  const vertical = Math.abs(e.a - e.b) === 11;
  return vertical ? phase < 9 : phase >= 10 && phase < 19;
}
