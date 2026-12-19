import * as THREE from 'three';
import { mulberry32 } from '../types';
import type { Settings } from '../core/Settings';

/** Tileable road surfaces, architecture, and small decals. */

let CAP = 4096;
export function setTextureCap(cap: number): void {
  CAP = cap;
}
export function texSize(req: number): number {
  let s = 1;
  while (s < req) s *= 2;
  return Math.min(s, Math.max(64, CAP));
}

// ---------------------------------------------------------------- noise ----

const permCache = new Map<number, Uint8Array>();
function perm(seed: number): Uint8Array {
  let p = permCache.get(seed);
  if (!p) {
    p = new Uint8Array(512);
    const rng = mulberry32(seed);
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i++) base[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const t = base[i];
      base[i] = base[j];
      base[j] = t;
    }
    for (let i = 0; i < 512; i++) p[i] = base[i & 255];
    permCache.set(seed, p);
  }
  return p;
}

function vnoise(x: number, y: number, period: number, p: Uint8Array): number {
  const xi = Math.floor(x),
    yi = Math.floor(y);
  const fx = x - xi,
    fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx),
    uy = fy * fy * (3 - 2 * fy);
  const m = (v: number) => ((v % period) + period) % period;
  const h = (ix: number, iy: number) => p[(p[m(ix) & 255] + m(iy)) & 255] / 255;
  const a = h(xi, yi),
    b = h(xi + 1, yi),
    c = h(xi, yi + 1),
    d = h(xi + 1, yi + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export interface FbmOpts {
  freq?: number;
  octaves?: number;
  gain?: number;
  lacunarity?: number;
  ridged?: boolean;
  seed?: number;
}

/** Tileable fbm in 0..1, computed at `freq` base frequency. */
export function fbmField(size: number, opts: FbmOpts = {}): Float32Array {
  const { freq = 4, octaves = 4, gain = 0.5, lacunarity = 2, ridged = false, seed = 7 } = opts;
  const out = new Float32Array(size * size);
  let amp = 1,
    total = 0;
  for (let o = 0; o < octaves; o++) {
    const f = freq * Math.pow(lacunarity, o);
    const p = perm(seed + o * 131);
    const inv = 1 / size;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let v = vnoise(x * inv * f, y * inv * f, f, p);
        if (ridged) v = 1 - Math.abs(v * 2 - 1);
        out[y * size + x] += v * amp;
      }
    }
    total += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Histogram stretch so each surface's speckle does not read identically. */
export function normalizeField(f: Float32Array): Float32Array {
  const lo = new Float32Array(f.length);
  lo.set(f);
  const bins = new Float32Array(512);
  for (let i = 0; i < lo.length; i++) bins[Math.min(511, (lo[i] * 511) | 0)]++;
  const clip = lo.length * 0.02;
  let acc = 0,
    min = 0,
    max = 511;
  for (let i = 0; i < 512; i++) {
    acc += bins[i];
    if (acc > clip) {
      min = i / 511;
      break;
    }
  }
  acc = 0;
  for (let i = 511; i >= 0; i--) {
    acc += bins[i];
    if (acc > clip) {
      max = i / 511;
      break;
    }
  }
  const span = Math.max(1e-4, max - min);
  for (let i = 0; i < lo.length; i++) lo[i] = Math.min(1, Math.max(0, (lo[i] - min) / span));
  return lo;
}

// --------------------------------------------------------------- helpers ----

export function canvasFrom(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, s: number) => void,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  draw(ctx, size);
  return c;
}

export function texture(canvas: HTMLCanvasElement, srgb: boolean, aniso = 8): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Wrap a Float32 height field into a Sobel-derived normal map texture. */
export function normalFromHeight(h: Float32Array, size: number, strength: number): THREE.DataTexture {
  const data = new Uint8ClampedArray(size * size * 4);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx =
        at(x - 1, y + 1) +
        2 * at(x, y + 1) +
        at(x + 1, y + 1) -
        at(x - 1, y - 1) -
        2 * at(x, y - 1) -
        at(x + 1, y - 1);
      const gy =
        at(x + 1, y - 1) +
        2 * at(x + 1, y) +
        at(x + 1, y + 1) -
        at(x - 1, y - 1) -
        2 * at(x - 1, y) -
        at(x - 1, y + 1);
      let nx = -gx * strength,
        ny = gy * strength;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      nx *= inv;
      ny *= inv;
      const i = (y * size + x) * 4;
      data[i] = (nx * 0.5 + 0.5) * 255;
      data[i + 1] = (ny * 0.5 + 0.5) * 255;
      data[i + 2] = (inv * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  return dataTexture(data, size);
}

export function dataTexture(
  data: Uint8ClampedArray | Uint8Array,
  size: number,
  srgb = false,
): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export interface PbrMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

/** Build an sRGB albedo canvas from per-pixel callback returning [r,g,b] 0..255. */
export function albedoCanvas(
  size: number,
  fn: (x: number, y: number, n: (f: Float32Array) => number) => [number, number, number],
): HTMLCanvasElement {
  return canvasFrom(size, (ctx, s) => {
    const img = ctx.createImageData(s, s);
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        const [r, g, b] = fn(x, y, (f) => f[y * s + x]);
        const i = (y * s + x) * 4;
        img.data[i] = r;
        img.data[i + 1] = g;
        img.data[i + 2] = b;
        img.data[i + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
  });
}

export function grayCanvas(
  size: number,
  fn: (x: number, y: number, n: (f: Float32Array) => number) => number,
): HTMLCanvasElement {
  return canvasFrom(size, (ctx, s) => {
    const img = ctx.createImageData(s, s);
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        const v = fn(x, y, (f) => f[y * s + x]);
        const i = (y * s + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v * 255;
        img.data[i + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
  });
}

// ------------------------------------------------------------- surfaces ----

export interface SurfaceMaps extends PbrMaps {
  macro?: THREE.Texture;
}

/**
 * Wet dusk asphalt: dark blue-grey speckle, tar patches, spatially varying
 * roughness (the #1 tell of an amateur scene is constant roughness).
 */
export function asphaltMaps(s: Settings): SurfaceMaps {
  const size = texSize(512);
  const speck = normalizeField(fbmField(size, { freq: 96, octaves: 3, gain: 0.55, seed: 11 }));
  const patch = normalizeField(fbmField(size, { freq: 3, octaves: 3, gain: 0.5, seed: 23 }));
  const seam = normalizeField(fbmField(size, { freq: 8, octaves: 2, gain: 0.5, ridged: true, seed: 31 }));
  const albedo = albedoCanvas(size, (_x, _y, n) => {
    const sp = n(speck),
      pa = n(patch),
      se = n(seam);
    let r = 24 + sp * 24 + pa * 9,
      g = 26 + sp * 26 + pa * 10,
      b = 33 + sp * 28 + pa * 12;
    const tar = Math.max(0, se - 0.72) * 2.4;
    r *= 1 - tar * 0.35;
    g *= 1 - tar * 0.35;
    b *= 1 - tar * 0.3;
    return [r, g, b];
  });
  const rough = grayCanvas(size, (_x, _y, n) => {
    const sp = n(speck),
      pa = n(patch);
    return Math.min(1, 0.57 + sp * 0.25 - pa * 0.23);
  });
  const height = new Float32Array(size * size);
  for (let i = 0; i < height.length; i++) height[i] = speck[i] * 0.7 + seam[i] * 0.3;
  return {
    map: texture(albedo, true, 8),
    normalMap: normalFromHeight(height, size, 0.32),
    roughnessMap: texture(rough, false),
  };
}

/** Concrete sidewalk with slab seams. */
export function concreteMaps(): SurfaceMaps {
  const size = texSize(256);
  const grain = normalizeField(fbmField(size, { freq: 48, octaves: 3, gain: 0.5, seed: 41 }));
  const slabs = new Float32Array(size * size);
  const cell = size / 4; // 4x4 slabs per tile
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = Math.min(x % cell, cell - (x % cell)) / cell;
      const dy = Math.min(y % cell, cell - (y % cell)) / cell;
      const edge = Math.min(dx, dy);
      slabs[y * size + x] = edge < 0.045 ? 0 : 1;
    }
  const albedo = albedoCanvas(size, (_x, _y, n) => {
    const g = n(grain),
      sl = n(slabs);
    let v = 96 + g * 34;
    if (sl < 0.5) v *= 0.42;
    return [v * 0.98, v, v * 1.05];
  });
  const height = new Float32Array(size * size);
  for (let i = 0; i < height.length; i++) height[i] = grain[i] * 0.55 + (slabs[i] < 0.5 ? -0.45 : 0.15);
  return {
    map: texture(albedo, true, 4),
    normalMap: normalFromHeight(height, size, 0.68),
    roughnessMap: texture(
      grayCanvas(size, (_x, _y, n) => 0.72 + n(grain) * 0.18),
      false,
    ),
  };
}

export interface FacadeMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  emissiveMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

/**
 * Office/apartment facade: window grid on a panel wall. The emissive map holds
 * the warm lit windows (~38% at dusk); the albedo keeps glass dark and cool.
 */
export function facadeMaps(seed: number, floors: number, cols: number, litFrac: number): FacadeMaps {
  const size = texSize(512);
  const rng = mulberry32(seed * 7919 + 13);
  const px = size / cols,
    py = size / floors;
  const glass = seed % 3 !== 1;
  const height = new Float32Array(size * size);
  const roughness = new Uint8ClampedArray(size * size * 4);
  const albedo = canvasFrom(size, (g) => {
    g.fillStyle = glass ? '#263143' : '#6b6970';
    g.fillRect(0, 0, size, size);
  });
  const a = albedo.getContext('2d')!;
  const emissive = canvasFrom(size, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, size, size);
    for (let j = 0; j < floors; j++) {
      const y = j * py;
      const office = glass || rng() > 0.65;
      const brightness = 0.25 + rng() * 0.75;
      const border = office ? 0.028 : 0.135;
      const panes = office ? 3 : 2;
      const pad = px * border,
        sill = py * (office ? 0.12 : 0.21);
      const h = py - sill * 1.72;
      const w = (px - 2 * pad) / panes;
      const tone = rng() > 0.55 ? '#fbc389' : '#aedaff';
      a.fillStyle = '#101622';
      a.fillRect(0, y, size, py * 0.042);
      a.fillStyle = '#56606a';
      a.fillRect(0, y + py * 0.955, size, py * 0.04);
      for (let i = 0; i < cols; i++) {
        const x = i * px;
        const lit = rng() < litFrac;
        const litColor = rng() < 0.23 ? '#ffdda6' : tone;
        const blinds = rng();
        a.fillStyle = '#101319';
        a.fillRect(x + pad * 0.6, y + sill * 0.75, px - pad * 1.2, h + 0.06 * py);
        for (let k = 0; k < panes; k++) {
          const u = x + pad + w * k,
            v = y + sill;
          const shade = a.createLinearGradient(u, v, u, v + h);
          shade.addColorStop(0, office ? '#405061' : '#253244');
          shade.addColorStop(1, '#111825');
          a.fillStyle = shade;
          a.fillRect(u, v, w * 0.93, h);
          a.fillStyle = '#818183';
          a.fillRect(u - 0.7, v, 0.7, h);
          g.globalAlpha = 1;
          if (lit || rng() < 0.05) {
            const cover = rng() > 0.75 ? rng() * 0.76 : blinds * 0.3;
            const light = g.createLinearGradient(u, v, u, v + h);
            light.addColorStop(0, litColor);
            light.addColorStop(0.4, litColor);
            light.addColorStop(1, '#493b38');
            g.fillStyle = light;
            g.globalAlpha = brightness * (0.53 + rng() * 0.46);
            g.fillRect(u, v, w * 0.91, h * (1 - cover));
            g.fillStyle = '#fff';
            g.fillRect(u + w * 0.08, v + h * 0.085, w * 0.69, py * 0.032);
            g.fillStyle = '#000';
            g.globalAlpha = 0.56;
            for (let b = 0; b < 3; b++)
              g.fillRect(u + rng() * w * 0.62, v + h * (0.56 + rng() * 0.25), w * 0.28, h * 0.18);
            if (blinds > 0.66) for (let b = 1; b < 8; b++) g.fillRect(u, v + h * 0.1 * b, w, h * 0.018);
          }
        }
        a.fillStyle = '#101923';
        a.fillRect(x, y, px * 0.018, py);
      }
    }
    g.globalAlpha = 1;
  });
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (x % px) / px,
        v = (y % py) / py;
      const pane = u > 0.046 && u < 0.95 && v > 0.13 && v < 0.91;
      height[y * size + x] = pane ? -0.27 : 0.15;
      const n = (y * size + x) * 4;
      roughness[n] = roughness[n + 1] = roughness[n + 2] = pane ? 72 : 225;
      roughness[n + 3] = 255;
    }
  return {
    map: texture(albedo, true, 4),
    normalMap: normalFromHeight(height, size, 0.23),
    emissiveMap: texture(emissive, true, 4),
    roughnessMap: dataTexture(roughness, size),
  };
}

/** Simple radial gradient sprite (light pools, contact shadows, glows). */
export function radialCanvas(size: number, stops: Array<[number, string]>, power = 1): HTMLCanvasElement {
  return canvasFrom(size, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    for (const [o, c] of stops) g.addColorStop(Math.min(1, o ** power), c);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });
}

/** Text plate canvas for billboards and neon signs. */
export function signCanvas(
  w: number,
  h: number,
  bg: string,
  fg: string,
  text: string,
  skew = 0,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.transform(1, 0, skew, 1, 0, 0);
  ctx.fillStyle = fg;
  const fs = Math.min(h * 0.62, (w * 1.6) / Math.max(4, text.length));
  ctx.font = `900 ${fs}px "Arial Black", "Avenir Next", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, h * 0.05);
  ctx.restore();
  return c;
}
