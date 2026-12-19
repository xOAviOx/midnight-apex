import * as THREE from 'three';

/**
 * The circuit is authored as a curvature schedule (street legs), not as
 * control points: each leg is [length m, turn deg]. The curvature array is
 * box-blurred into clothoid transitions, integrated into a centreline, sheared
 * closed, then resampled to true 3D arc length so UVs, stripes and progress
 * are uniform. Zones carry the city character per section.
 */

// len m, turn deg (+ = right). Net ≈ -355°, normalised to exactly -360°.
const LEGS: Array<[number, number]> = [
  [300, 0], [130, -90], [210, 0], [160, -75], [280, 0],
  [120, -90], [90, 0], [60, +150], [140, 0], [150, -80],
  [320, 0], [110, -80], [120, 0], [100, -90], [230, 0],
  [80, +130], [70, -130], [260, 0], [180, 0],
];

export const STATION_DS = 0.5;        // target station spacing (metres)

export const PLAN_LENGTH = LEGS.reduce((a, [l]) => a + l, 0);

/** Cyclic Catmull-Rom over [t, value] keys (t in 0..1, wrapping). */
function cyclicChannel(keys: Array<[number, number]>, t: number): number {
  const n = keys.length;
  const u = ((t % 1) + 1) % 1;
  let i = 0;
  while (i < n && keys[i][0] <= u) i++;
  const k1 = keys[((i - 1) % n + n) % n], k2 = keys[i % n];
  const k0 = keys[((i - 2) % n + n) % n], k3 = keys[(i + 1) % n];
  const span = (k2[0] - k1[0] + 1) % 1;
  const f = THREE.MathUtils.clamp((u - k1[0]) / (span > 1e-6 && span < 0.5 ? span : 0.1), 0, 1);
  const p0 = k0[1], p1 = k1[1], p2 = k2[1], p3 = k3[1];
  const f2 = f * f, f3 = f2 * f;
  return 0.5 * ((2 * p1) + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * f3);
}

/** Monotone cubic (Fritsch-Carlson) over [t, value]; no overshoot. */
function monotoneChannel(keys: Array<[number, number]>, t: number): number {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  while (i < n - 1 && keys[i + 1][0] <= t) i++;
  const [t0, y0] = keys[i], [t1, y1] = keys[i + 1];
  const h = t1 - t0;
  const x = (t - t0) / h;
  const s01 = (y1 - y0) / h;
  const d0 = i === 0 ? s01 : (keys[i][1] - keys[i - 1][1]) / (keys[i][0] - keys[i - 1][0]);
  const d1 = i === n - 2 ? s01 : (keys[i + 2][1] - keys[i + 1][1]) / (keys[i + 2][0] - keys[i + 1][0]);
  const t0f = Math.sign(d0) === Math.sign(s01) ? Math.min(Math.abs(d0), 3 * Math.abs(s01)) * Math.sign(d0) : 0;
  const t1f = Math.sign(d1) === Math.sign(s01) ? Math.min(Math.abs(d1), 3 * Math.abs(s01)) * Math.sign(d1) : 0;
  const h00 = 2 * x ** 3 - 3 * x ** 2 + 1, h10 = x ** 3 - 2 * x ** 2 + x;
  const h01 = -2 * x ** 3 + 3 * x ** 2, h11 = x ** 3 - x ** 2;
  return h00 * y0 + h10 * h * t0f + h01 * y1 + h11 * h * t1f;
}

function cyclicBoxBlur(src: Float32Array, half: number, passes: number): Float32Array {
  const n = src.length;
  let a = new Float32Array(src);
  for (let p = 0; p < passes; p++) {
    const b = new Float32Array(n);
    const w = half * 2 + 1;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = -half; k <= half; k++) s += a[((i + k) % n + n) % n];
      b[i] = s / w;
    }
    a = b;
  }
  return a;
}

// ------------------------------------------------------------- channels ----

const ELEVATION_KEYS: Array<[number, number]> = [
  [0.00, 0.0], [0.08, 0.5], [0.25, 0.9], [0.40, 0.3], [0.45, -3.2],
  [0.50, 0.1], [0.62, 0.6], [0.78, 0.4], [0.85, 2.2], [0.90, 8.3],
  [0.945, 4.2], [0.98, 0.9],
];

const WIDTH_KEYS: Array<[number, number]> = [
  [0.00, 7.6], [0.08, 7.6], [0.14, 8.4], [0.21, 7.8], [0.30, 8.6],
  [0.42, 7.8], [0.48, 8.2], [0.56, 8.8], [0.64, 8.2], [0.72, 7.8],
  [0.80, 8.0], [0.86, 7.8], [0.93, 7.6], [1.00, 7.6],
];

export type ZoneKind = 'downtown' | 'midtown' | 'waterfront' | 'docks' | 'park' | 'approach';

export interface ZoneDef {
  t0: number; t1: number; kind: ZoneKind;
  sidewalk: number;         // metres of raised sidewalk past the road edge
  wallL: number;            // wall offset past the road edge, 0 = open
  wallR: number;
  setback: [number, number]; // building setback range from road edge (m)
  floors: [number, number];
}

export const ZONES: ZoneDef[] = [
  { t0: 0.00, t1: 0.205, kind: 'downtown', sidewalk: 3.6, wallL: 0, wallR: 0, setback: [11, 26], floors: [7, 18] },
  { t0: 0.205, t1: 0.415, kind: 'midtown',  sidewalk: 3.4, wallL: 0, wallR: 0, setback: [10, 20], floors: [4, 10] },
  { t0: 0.415, t1: 0.482, kind: 'midtown',  sidewalk: 1.2, wallL: 1.4, wallR: 1.4, setback: [30, 60], floors: [5, 12] }, // tunnel
  { t0: 0.482, t1: 0.635, kind: 'waterfront', sidewalk: 3.4, wallL: 0, wallR: 1.1, setback: [12, 24], floors: [4, 9] },
  { t0: 0.635, t1: 0.815, kind: 'docks',    sidewalk: 3.0, wallL: 0, wallR: 0, setback: [14, 30], floors: [2, 5] },
  { t0: 0.815, t1: 0.94, kind: 'park',      sidewalk: 3.0, wallL: 0, wallR: 0, setback: [26, 60], floors: [3, 6] },
  { t0: 0.94, t1: 1.00, kind: 'approach',   sidewalk: 3.4, wallL: 0, wallR: 0, setback: [12, 22], floors: [4, 8] },
];

export const TUNNEL_T: [number, number] = [0.418, 0.472];
export const OVERPASS_T: [number, number] = [0.855, 0.945];

export interface Centerline {
  count: number;
  ds: number;
  length: number;
  px: Float32Array; py: Float32Array; pz: Float32Array;
  tx: Float32Array; ty: Float32Array; tz: Float32Array;
  hx: Float32Array; hy: Float32Array; hz: Float32Array;  // horizontal right
  nx: Float32Array; ny: Float32Array; nz: Float32Array;  // up
  half: Float32Array;
  curv: Float32Array;
  zone: Uint8Array;
  race: Float32Array;   // racing-line lateral offset
  head: number;         // start heading (radians)
}

export function zoneAt(t: number): number {
  for (let i = 0; i < ZONES.length; i++) {
    if (t >= ZONES[i].t0 && t < ZONES[i].t1) return i;
  }
  return ZONES.length - 1;
}

export function buildCenterline(): Centerline {
  // 1. curvature schedule
  const n0 = Math.round(PLAN_LENGTH / 0.25);
  const DS0 = PLAN_LENGTH / n0;
  const raw = new Float32Array(n0);
  let s = 0;
  for (const [len, turn] of LEGS) {
    const k = (turn * THREE.MathUtils.DEG2RAD) / len;
    const i0 = Math.round(s / DS0), i1 = Math.min(n0, Math.round((s + len) / DS0));
    for (let i = i0; i < i1; i++) raw[i] = k;
    s += len;
  }
  // clothoid transitions: 30 m window, 2 passes
  const kap = cyclicBoxBlur(raw, Math.max(1, Math.round(15 / DS0)), 2);
  let ksum = 0;
  for (let i = 0; i < n0; i++) ksum += kap[i] * DS0;
  const kscale = (-2 * Math.PI) / ksum;
  for (let i = 0; i < n0; i++) kap[i] *= kscale;

  // 2. integrate headings, shear closed
  const head = 1.15;
  const X = new Float32Array(n0 + 1), Z = new Float32Array(n0 + 1);
  let th = head, x = 0, z = 0;
  for (let i = 0; i < n0; i++) {
    X[i] = x; Z[i] = z;
    x += Math.cos(th) * DS0; z += Math.sin(th) * DS0;
    th += kap[i] * DS0;
  }
  X[n0] = x; Z[n0] = z;
  for (let i = 0; i <= n0; i++) {
    const f = i / n0;
    X[i] -= x * f; Z[i] -= z * f;
  }

  // 3. elevation + width channels on the dense polyline
  const elev = (u: number) => cyclicChannel(ELEVATION_KEYS, u) +
    0.42 * Math.sin(2 * Math.PI * 5 * u + 0.9) + 0.18 * Math.sin(2 * Math.PI * 11 * u + 2.4);
  const width = (u: number) => monotoneChannel(WIDTH_KEYS, u);

  // 4. cumulative 3D arc length
  const cum = new Float64Array(n0 + 1);
  for (let i = 1; i <= n0; i++) {
    cum[i] = cum[i - 1] +
      Math.hypot(X[i] - X[i - 1], elev(i / n0) - elev((i - 1) / n0), Z[i] - Z[i - 1]);
  }
  const length = cum[n0];
  const count = Math.max(64, Math.round(length / STATION_DS));
  const ds = length / count;

  // 5. resample stations at even arc length
  const sx = new Float32Array(count + 1), sy = new Float32Array(count + 1), sz = new Float32Array(count + 1);
  let j = 0;
  for (let k = 0; k <= count; k++) {
    const d = k * ds;
    while (j < n0 - 1 && cum[j + 1] < d) j++;
    const seg = Math.max(1e-6, cum[j + 1] - cum[j]);
    const f = THREE.MathUtils.clamp((d - cum[j]) / seg, 0, 1);
    sx[k] = X[j] + (X[j + 1] - X[j]) * f;
    sy[k] = elev(THREE.MathUtils.lerp(j / n0, (j + 1) / n0, f));
    sz[k] = Z[j] + (Z[j + 1] - Z[j]) * f;
  }

  const cl: Centerline = {
    count, ds, length,
    px: sx.slice(0, count + 1), py: sy, pz: sz.slice(0, count + 1),
    tx: new Float32Array(count + 1), ty: new Float32Array(count + 1), tz: new Float32Array(count + 1),
    hx: new Float32Array(count + 1), hy: new Float32Array(count + 1), hz: new Float32Array(count + 1),
    nx: new Float32Array(count + 1), ny: new Float32Array(count + 1), nz: new Float32Array(count + 1),
    half: new Float32Array(count + 1), curv: new Float32Array(count + 1),
    zone: new Uint8Array(count + 1), race: new Float32Array(count + 1),
    head,
  };

  for (let i = 0; i <= count; i++) {
    const i0 = (i - 1 + count) % count, i1 = (i + 1) % count;
    let tx = sx[i1] - sx[i0], ty = sy[i1] - sy[i0], tz = sz[i1] - sz[i0];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    cl.tx[i] = tx; cl.ty[i] = ty; cl.tz[i] = tz;
    let hx = -tz, hz = tx;
    const hl = Math.hypot(hx, hz) || 1;
    cl.hx[i] = hx / hl; cl.hy[i] = 0; cl.hz[i] = hz / hl;
    cl.nx[i] = -cl.hz[i] * ty;
    cl.ny[i] = cl.hz[i] * tx - cl.hx[i] * tz;
    cl.nz[i] = cl.hx[i] * ty;
    const nn = Math.hypot(cl.nx[i], cl.ny[i], cl.nz[i]) || 1;
    cl.nx[i] /= nn; cl.ny[i] /= nn; cl.nz[i] /= nn;
    const u = (i * ds) / length;
    cl.half[i] = width(u);
    cl.zone[i] = zoneAt(u);
  }

  // signed curvature of the XZ path
  for (let i = 0; i <= count; i++) {
    const a = (i - 2 + count) % count, b = (i + 2) % count;
    const cross = cl.tx[a] * cl.tz[b] - cl.tz[a] * cl.tx[b];
    const dot = cl.tx[a] * cl.tx[b] + cl.tz[a] * cl.tz[b];
    cl.curv[i] = Math.atan2(cross, dot) / (4 * ds);
  }

  // 6. racing line: minimum-curvature lateral offset, relaxed, then blended
  //    24% toward an inside-hugging line.
  {
    const n = count;
    const off = new Float32Array(n);
    const lim = new Float32Array(n);
    for (let i = 0; i < n; i++) lim[i] = Math.max(0.5, cl.half[i] - 2.4);
    for (let pass = 0; pass < 260; pass++) {
      for (let i = 0; i < n; i++) {
        const a = (i - 1 + n) % n, b = (i + 1) % n;
        const mx = (cl.px[a] + cl.px[b]) * 0.5 - cl.px[i];
        const mz = (cl.pz[a] + cl.pz[b]) * 0.5 - cl.pz[i];
        const want = mx * cl.hx[i] + mz * cl.hz[i];
        off[i] = THREE.MathUtils.clamp(off[i] + (want - off[i]) * 0.32, -lim[i], lim[i]);
      }
    }
    for (let i = 0; i < n; i++) {
      const k = cl.curv[i];
      const inside = Math.sign(k) * Math.min(1, Math.abs(k) * 130) * cl.half[i] * 0.5;
      off[i] = THREE.MathUtils.clamp(off[i] * 0.76 + inside * 0.24, -lim[i], lim[i]);
    }
    for (let i = 0; i <= count; i++) cl.race[i] = off[i % count];
  }
  return cl;
}
