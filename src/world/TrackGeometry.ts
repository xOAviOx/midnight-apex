import * as THREE from 'three';
import { hash1, mulberry32, Surface, type Ctx, type System } from '../types';
import { Track } from './Track';
import { GUTTER_W } from './TrackShared';
import { TUNNEL_T, OVERPASS_T, ZONES } from './TrackLayout';
import { asphaltMaps, concreteMaps, signCanvas, texture, albedoCanvas, grayCanvas, normalizeField, fbmField, texSize } from '../render/Textures';

/**
 * Sweeps the track cross-section into meshes: the road ribbon (with racing
 * wear and per-vertex roughness), a single decal mesh holding every lane
 * marking/crosswalk/manhole, sidewalks, guardrails, the tunnel shell and the
 * overpass girders. One cross-section function feeds everything.
 */

class MeshBuilder {
  pos: number[] = [];
  norm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  rough: number[] = [];
  idx: number[] = [];
  private v = 0;

  quad(ax: number, ay: number, az: number, bx: number, by: number, bz: number,
       cx: number, cy: number, cz: number, dx: number, dy: number, dz: number,
       ua: number, va: number, ub: number, vb: number,
       r = 0.5, g = 0.5, b = 0.5, a = 1, ra = 0): void {
    this.push(ax, ay, az, ua, va, r, g, b, a, ra);
    this.push(bx, by, bz, ub, va, r, g, b, a, ra);
    this.push(cx, cy, cz, ub, vb, r, g, b, a, ra);
    this.push(dx, dy, dz, ua, vb, r, g, b, a, ra);
    const n0 = this.v;
    this.idx.push(n0, n0 + 1, n0 + 2, n0, n0 + 2, n0 + 3);
    this.v += 4;
  }

  private push(x: number, y: number, z: number, u: number, v2: number,
      r: number, g: number, b: number, a: number, ra: number): void {
    this.pos.push(x, y, z);
    this.uv.push(u, v2);
    this.col.push(r, g, b, a);
    this.rough.push(ra);
    this.norm.push(0, 1, 0);
  }

  /** Accumulate smooth normals from adjacent faces of a quad grid. */
  build(vertexAlpha: boolean, withRough: boolean): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(vertexAlpha ? this.col : this.col.filter((_,i)=> i%4 !== 3), vertexAlpha ? 4 : 3));
    if (withRough) g.setAttribute('aRough', new THREE.Float32BufferAttribute(this.rough, 1));
    g.setIndex(this.idx);
    // face normals
    const p = g.getAttribute('position');
    const n = new Float32Array(p.count * 3);
    for (let i = 0; i < this.idx.length; i += 3) {
      const a = this.idx[i], b = this.idx[i + 1], c = this.idx[i + 2];
      const ax = p.getX(a), ay = p.getY(a), az = p.getZ(a);
      const e1x = p.getX(b) - ax, e1y = p.getY(b) - ay, e1z = p.getZ(b) - az;
      const e2x = p.getX(c) - ax, e2y = p.getY(c) - ay, e2z = p.getZ(c) - az;
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      for (const vi of [a, b, c]) { n[vi * 3] += nx; n[vi * 3 + 1] += ny; n[vi * 3 + 2] += nz; }
    }
    const normalAttr = new THREE.Float32BufferAttribute(n, 3);
    g.setAttribute('normal', normalAttr);
    for (let i = 0; i < p.count; i++) {
      const l = Math.hypot(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]) || 1;
      normalAttr.setXYZ(i, n[i * 3] / l, n[i * 3 + 1] / l, n[i * 3 + 2] / l);
    }
    return g;
  }
}

/** Inject a per-vertex roughness offset into a MeshStandardMaterial. */
function patchRoughness(mat: THREE.Material): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRough;\nvarying float vRoughAdj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoughAdj = aRough;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRoughAdj;')
      .replace('#include <lights_physical_fragment>',
        'roughnessFactor = clamp(roughnessFactor + vRoughAdj, 0.06, 1.0);\n#include <lights_physical_fragment>');
  };
}

const T_COL = 0.03;   // tar tint

export class TrackGeometry implements System {
  init(ctx: Ctx): void {
    const track = ctx.track;
    const cl = track.cl;
    const scene = ctx.scene;
    const rng = mulberry32(0x5eed);

    // ------------------------------------------------------------- road ----
    const asph = asphaltMaps(ctx.settings);
    const roadMat = new THREE.MeshStandardMaterial({
      map: asph.map, normalMap: asph.normalMap, roughnessMap: asph.roughnessMap,
      roughness: 1, metalness: 0.06, vertexColors: true,
      envMapIntensity: 0.28,
    });
    patchRoughness(roadMat);

    const step = 3;
    const ringCount = Math.ceil(cl.count / step);
    const COLS = 21;
    const roadBuilder = new MeshBuilder();
    for (let r = 0; r < ringCount; r++) {
      const i0 = (r * step) % cl.count, i1 = Math.min((r + 1) * step, cl.count) % cl.count;
      const dist = r * step * cl.ds;
      for (let c = 0; c < COLS - 1; c++) {
        const hw0 = cl.half[i0], hw1 = cl.half[i1];
        const L0a = ((c / (COLS - 1)) * 2 - 1) * hw0;
        const L0b = (((c + 1) / (COLS - 1)) * 2 - 1) * hw0;
        const L1a = ((c / (COLS - 1)) * 2 - 1) * hw1;
        const L1b = (((c + 1) / (COLS - 1)) * 2 - 1) * hw1;
        const p0 = track.crossPoint(i0, L0a), p1 = track.crossPoint(i0, L0b);
        const p2 = track.crossPoint(i1, L1b), p3 = track.crossPoint(i1, L1a);
        // wear & grime colouring
        const race0 = cl.race[i0], race1 = cl.race[i1];
        const midL = (L0a + L1b) / 2, midRace = (race0 + race1) / 2;
        const dLine = Math.abs(midL - midRace);
        const wear = Math.max(0, 1 - dLine / 4.4);
        const edgeF = THREE.MathUtils.clamp((Math.abs(midL) / ((hw0 + hw1) / 2) - 0.72) / 0.28, 0, 1);
        let cr = 1 - wear * 0.24, cg = 1 - wear * 0.24, cb = 1 - wear * 0.16;
        cr = cr * (1 - edgeF * 0.12) + 0.06 * edgeF;
        cg = cg * (1 - edgeF * 0.10) + 0.05 * edgeF;
        cb = cb * (1 - edgeF * 0.06) + 0.045 * edgeF;
        const slab = 1 + (hash1(Math.floor(dist / 42)) - 0.5) * 0.12;
        const ra = -wear * 0.07 + edgeF * 0.05 + (slab - 1) * 0.3;
        roadBuilder.quad(
          p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z,
          (L0a) / 3.5, dist / 3.5, (L0b) / 3.5, (dist + step * cl.ds) / 3.5,
          cr * slab, cg * slab, cb * slab, 1, ra);
      }
    }
    const roadGeo = roadBuilder.build(false, true);
    if (roadGeo) {
      const mesh = new THREE.Mesh(roadGeo, roadMat);
      mesh.receiveShadow = true;
      mesh.name = 'road';
      scene.add(mesh);
    }

    // --------------------------------------------------------- markings ----
    // One transparent decal mesh: edge lines, dashed lanes, double yellow,
    // crosswalks, start checker, manholes, tar seams. Lifted 8..24 mm.
    const mk = new MeshBuilder();
    const markMat = new THREE.MeshStandardMaterial({
      vertexColors: true, transparent: true, roughness: 0.55, metalness: 0,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
      polygonOffsetUnits: -4, envMapIntensity: 0.3,
    });

    const putStrip = (i: number, L: number, w: number, len: number, lift: number,
        r: number, g: number, b: number, a: number) => {
      // quad along the tangent at station i, lateral [L, L+w]
      const cl0 = track.cl;
      const t = cl0.tx[i], tz = cl0.tz[i];
      const hx = cl0.hx[i], hz = cl0.hz[i];
      const rise = cl0.ty[i] * len;
      const c = track.crossPoint(i, L);
      const e = track.crossPoint(i, L + w);
      mk.quad(
        c.x, c.y + lift, c.z, e.x, e.y + lift, e.z,
        e.x + t * len, e.y + lift + rise, e.z + tz * len,
        c.x + t * len, c.y + lift + rise, c.z + tz * len,
        0, 0, 1, 1, r, g, b, a, 0);
    };

    const inTunnel = (t: number) => t > TUNNEL_T[0] && t < TUNNEL_T[1];
    for (let i = 0; i < cl.count; i += 2) {
      const t = (i * cl.ds) / cl.length;
      const dist = i * cl.ds;
      const hw = cl.half[i];


      // solid white edge lines, 0.34 m, 0.45 m inside the edge
      const el = 0.18;
      const ew = 0.45;
      const eAlpha = 0.58 + hash1(Math.floor(dist / 9)) * 0.25;
      putStrip(i, -hw + ew, el, 2.1 * cl.ds, 0.012, 0.93, 0.92, 0.86, eAlpha);
      putStrip(i, hw - ew - el, el, 2.1 * cl.ds, 0.012, 0.93, 0.92, 0.86, eAlpha);

      // dashed white lane separators at ±quarter points (3 m dash, 6 m gap)
      if (i % 18 === 0) {
        putStrip(i, -hw / 2 - 0.09, 0.18, 3, 0.014, 0.9, 0.89, 0.83, 0.62);
        putStrip(i, hw / 2 - 0.09, 0.18, 3, 0.014, 0.9, 0.89, 0.83, 0.62);
      }

      // double yellow centre line (two solid 0.12 m lines)
      {
        putStrip(i, -0.21, 0.12, 2.1 * cl.ds, 0.011, 0.85, 0.62, 0.12, 0.6);
        putStrip(i, 0.09, 0.12, 2.1 * cl.ds, 0.011, 0.85, 0.62, 0.12, 0.6);
      }

      // tar seams: two wobbly longitudinal joints
      const seamA = (hash1(Math.floor(dist / 64)) - 0.5) * 1.2;
      if (Math.floor(dist / 2) % 3 === 0) {
        putStrip(i, -hw * 0.5 + seamA - 0.06, 0.12, 2, 0.009, T_COL, T_COL + 0.005, T_COL + 0.02, 0.32);
        putStrip(i, hw * 0.5 + seamA - 0.06, 0.12, 2, 0.009, T_COL, T_COL + 0.005, T_COL + 0.02, 0.32);
      }
    }

    // crosswalks at tight corners: zebra across the road just past the apex
    const zebra = (i: number) => {
      const hw = cl.half[i];
      for (let z = -hw + 0.6; z < hw - 0.6; z += 1.1) {
        putStrip(i, z, 0.62, 2.6, 0.016, 0.92, 0.91, 0.85, 0.72);
      }
    };
    for (let i = 0; i < cl.count; i += 1) {
      if (i % 7 !== 0) continue;
      const k = cl.curv[i];
      if (Math.abs(k) > 0.0125 && Math.abs(cl.curv[(i + 30) % cl.count]) < Math.abs(k) * 0.4) {
        zebra((i + 24) % cl.count);
      }
    }

    // manholes
    for (let m = 0; m < 26; m++) {
      const i = Math.floor(hash1(m * 3.7) * cl.count);
      const hw = cl.half[i];
      const L = (hash1(m * 9.1) * 2 - 1) * (hw - 1.2);
      const p = track.crossPoint(i, L);
      const r = 0.5;
      mk.quad(p.x - r, p.y + 0.01, p.z - r, p.x + r, p.y + 0.01, p.z - r,
        p.x + r, p.y + 0.01, p.z + r, p.x - r, p.y + 0.01, p.z + r,
        0, 0, 1, 1, 0.16, 0.16, 0.18, 0.8, 0);
    }

    // start line: checker band at t = 0
    {
      const i = 0;
      const hw = cl.half[i];
      for (let c = 0; c < 12; c++) {
        const L0 = -hw + (c / 12) * hw * 2;
        const dark = c % 2 === 0;
        putStrip(i, L0, (hw * 2) / 12, 0.85, 0.013,
          dark ? 0.16 : 0.95, dark ? 0.16 : 0.94, dark ? 0.19 : 0.88, dark ? 0.8 : 0.85);
      }
    }

    const mkGeo = mk.build(true, false);
    if (mkGeo) {
      const mesh = new THREE.Mesh(mkGeo, markMat);
      mesh.renderOrder = 2;
      mesh.receiveShadow = true;
      mesh.name = 'markings';
      scene.add(mesh);
    }

    // --------------------------------------------------------- sidewalks ----
    const conc = concreteMaps();
    const concMat = new THREE.MeshStandardMaterial({
      map: conc.map, normalMap: conc.normalMap, roughnessMap: conc.roughnessMap,
      side: THREE.DoubleSide, roughness: 1, metalness: 0, vertexColors: true, envMapIntensity: 0.35,
    });
    for (const side of [-1, 1] as const) {
      const sw = new MeshBuilder();
      for (let r = 0; r < ringCount; r++) {
        const i0 = (r * step) % cl.count, i1 = Math.min((r + 1) * step, cl.count) % cl.count;
        const dist = r * step * cl.ds;
        const z0 = ZONES[cl.zone[i0]], z1 = ZONES[cl.zone[i1]];
        const prof = (i: number, zone: typeof z0) => {
          const hw = cl.half[i];
          const inner = track.crossPoint(i, side * hw);
          const gutter = track.crossPoint(i, side * (hw + GUTTER_W));
          const top1 = track.crossPoint(i, side * (hw + GUTTER_W + zone.sidewalk));
          const lot = track.crossPoint(i, side * (hw + GUTTER_W + zone.sidewalk + 9));
          return [
            { p: inner, u: 0 },
            { p: gutter, u: 0.35 },
            { p: gutter.clone().setY(gutter.y + 0.19), u: 0.55 },
            { p: top1, u: zone.sidewalk },
            { p: top1.clone().setY(top1.y + 0.19 - 0.15), u: zone.sidewalk + 0.1 },
            { p: lot, u: zone.sidewalk + 9 },
          ];
        };
        const a = prof(i0, z0), b = prof(i1, z1);
        for (let c = 0; c < a.length - 1; c++) {
          const ao = 1 - 0.35 * (c === 2 || c === 3 ? 1 : 0);
          sw.quad(a[c].p.x, a[c].p.y, a[c].p.z, a[c + 1].p.x, a[c + 1].p.y, a[c + 1].p.z,
            b[c + 1].p.x, b[c + 1].p.y, b[c + 1].p.z, b[c].p.x, b[c].p.y, b[c].p.z,
            a[c].u / 2, dist / 2, a[c + 1].u / 2, (dist + step * cl.ds) / 2,
            ao, ao, ao, 1, 0);
        }
      }
      const g = sw.build(false, false);
      if (g) {
        const mesh = new THREE.Mesh(g, concMat);
        mesh.receiveShadow = true;
        mesh.name = 'sidewalk' + side;
        scene.add(mesh);
      }
    }

    // ------------------------------------------------------------ tunnel ----
    {
      const tb = new MeshBuilder();
      const i0 = Math.floor(TUNNEL_T[0] * cl.count), i1 = Math.ceil(TUNNEL_T[1] * cl.count);
      const H = 6.8;
      for (let i = i0; i < i1; i += 2) {
        const zone = ZONES[cl.zone[i]];
        const w = zone.wallL;
        for (const side of [-1, 1] as const) {
          const base = track.crossPoint(i, side * (cl.half[i] + w));
          const topOuter = base.clone(); topOuter.y += H;
          const topInner = track.crossPoint(i, side * (cl.half[i] + 1.4)); topInner.y += H;
          const innerBottom = track.crossPoint(i, side * (cl.half[i] + 1.4));
          const end = track.crossPoint(i + 2, side * (cl.half[i+2] + 1.4));
          tb.quad(innerBottom.x, innerBottom.y, innerBottom.z, topInner.x, topInner.y, topInner.z,
            end.x, end.y + H, end.z, end.x, end.y, end.z, 0, 0, 2, 0.4, 0.44, 0.46, 0.52);
          // ceiling strip from inner walls
          const mid = track.crossPoint(i, 0); mid.y += H;
          const ni = track.crossPoint(i + 2, side * (cl.half[i] + 1.4)); ni.y += H;
          const nmid = track.crossPoint(i + 2, 0); nmid.y += H;
          tb.quad(topInner.x, topInner.y, topInner.z, mid.x, mid.y, mid.z,
            nmid.x, nmid.y, nmid.z, ni.x, ni.y, ni.z,
            0, 0, 1, 1, 0.55, 0.55, 0.6, 1, 0);
        }
      }
      const g = tb.build(false, false);
      if (g) {
        const mat = new THREE.MeshStandardMaterial({
          map: conc.map, normalMap: conc.normalMap, roughness: 0.9, metalness: 0,
          vertexColors: true, envMapIntensity: 0.25, side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(g, mat);
        mesh.receiveShadow = true;
        mesh.name = 'tunnel';
        scene.add(mesh);
      }
      // ceiling light bars, every ~18 m
      const barMat = new THREE.MeshStandardMaterial({
        color: 0x2a2c30, emissive: 0xffb46b, emissiveIntensity: 5.5, roughness: 0.4,
      });
      const barGeo = new THREE.BoxGeometry(1.1, 0.12, 9);
      const bars = new THREE.InstancedMesh(barGeo, barMat, 40);
      let n = 0;
      const m4 = new THREE.Matrix4();
      for (let i = i0; i < i1; i += Math.round(18 / cl.ds)) {
        if (n >= 40) break;
        const p = track.crossPoint(i, 0);
        m4.makeRotationY(Math.atan2(cl.hx[i],cl.hz[i])).setPosition(p.x,p.y+6.5,p.z);
        bars.setMatrixAt(n++, m4);
      }
      bars.count = n;
      scene.add(bars);
    }

    // ------------------------------------------------------- guardrails ----
    {
      const zoneR = ZONES[3]; // waterfront
      const gb = new MeshBuilder();
      const railMat = new THREE.MeshStandardMaterial({
        color: 0x9aa2ad, metalness: 0.85, roughness: 0.38, envMapIntensity: 1.1,
      });
      for (let r = 0; r < ringCount; r++) {
        const i0 = (r * step) % cl.count, i1 = Math.min((r + 1) * step, cl.count) % cl.count;
        const t = (i0 * cl.ds) / cl.length;
        if (!(t > ZONES[3].t0 && t < ZONES[3].t1)) continue;
        const w = zoneR.wallR;
        for (const lift of [0.55, 0.95]) {
          const a = track.crossPoint(i0, cl.half[i0] + w); a.y += lift;
          const b = track.crossPoint(i0, cl.half[i0] + w + 0.06); b.y += lift;
          const c = track.crossPoint(i1, cl.half[i1] + w + 0.06); c.y += lift;
          const d = track.crossPoint(i1, cl.half[i1] + w); d.y += lift;
          gb.quad(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z, 0, 0, 1, 1, 1, 1, 1, 1, 0);
        }
      }
      const g = gb.build(false, false);
      if (g) {
        const mesh = new THREE.Mesh(g, railMat);
        mesh.castShadow = false;
        scene.add(mesh);
      }
      // posts
      const postGeo = new THREE.CylinderGeometry(0.07, 0.08, 1.05, 6);
      const posts = new THREE.InstancedMesh(postGeo, railMat, 140);
      let n = 0;
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < cl.count && n < 140; i += Math.round(4.5 / cl.ds)) {
        const t = (i * cl.ds) / cl.length;
        if (!(t > ZONES[3].t0 && t < ZONES[3].t1)) continue;
        const p = track.crossPoint(i, cl.half[i] + zoneR.wallR + 0.03);
        m4.makeTranslation(p.x, p.y + 0.5, p.z);
        posts.setMatrixAt(n++, m4);
      }
      posts.count = n;
      scene.add(posts);
    }

    // -------------------------------------------------------- overpass ----
    {
      const girdMat = new THREE.MeshStandardMaterial({
        color: 0x4c5158, metalness: 0.6, roughness: 0.6, vertexColors: true,
      });
      const gb = new MeshBuilder();
      const i0 = Math.floor((OVERPASS_T[0] + 0.01) * cl.count);
      const i1 = Math.ceil((OVERPASS_T[1] - 0.01) * cl.count);
      const mid = Math.floor((i0 + i1) / 2);
      for (const [ia, ib] of [[i0, mid], [mid, i1]] as Array<[number, number]>) {
        for (let i = ia; i < ib; i += Math.round(8 / cl.ds)) {
          // cross girder under the road
          const L = cl.half[i] + 1.2;
          const a = track.crossPoint(i, -L); a.y -= 0.5;
          const b = track.crossPoint(i, L); b.y -= 0.5;
          const along = cl.ds * Math.round(8 / cl.ds);
          const a2 = track.crossPoint(i + Math.round(8 / cl.ds), -L); a2.y -= 0.5;
          const b2 = track.crossPoint(i + Math.round(8 / cl.ds), L); b2.y -= 0.5;
          gb.quad(a.x, a.y, a.z, b.x, b.y, b.z, b2.x, b2.y, b2.z, a2.x, a2.y, a2.z,
            0, 0, 1, 1, 1, 1, 1, 1, 0);
          // deck depth: side skirts
          for (const side of [-1, 1] as const) {
            const top = track.crossPoint(i, side * L);
            const bot = top.clone(); bot.y -= 1.3;
            const top2 = track.crossPoint(i + Math.round(8 / cl.ds), side * L);
            const bot2 = top2.clone(); bot2.y -= 1.3;
            gb.quad(bot.x, bot.y, bot.z, top.x, top.y - 0.02, top.z,
              top2.x, top2.y - 0.02, top2.z, bot2.x, bot2.y, bot2.z,
              0, 0, 1, 1, 0.8, 0.8, 0.82, 1, 0);
          }
        }
      }
      const g = gb.build(false, false);
      if (g) {
        const mesh = new THREE.Mesh(g, girdMat);
        mesh.castShadow = true;
        scene.add(mesh);
      }
      // pillars at both ends and the middle
      const pillGeo = new THREE.CylinderGeometry(1.1, 1.4, 22, 10);
      const pillMat = new THREE.MeshStandardMaterial({ map: conc.map, roughness: 0.9 });
      for (const i of [i0 + 8, mid, i1 - 8]) {
        for (const side of [-1, 1] as const) {
          const p = track.crossPoint(i, side * (cl.half[i] - 2));
          const mesh = new THREE.Mesh(pillGeo, pillMat);
          mesh.position.set(p.x, p.y - 12, p.z);
          mesh.castShadow = true;
          scene.add(mesh);
        }
      }
    }

    // ---------------------------------------------------------- gantry ----
    {
      const i = 0;
      const hw = cl.half[i] + 2;
      const postMat = new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.7, roughness: 0.5 });
      for (const side of [-1, 1] as const) {
        const base = track.crossPoint(i, side * hw);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 8.2, 0.5), postMat);
        post.position.set(base.x, base.y + 4.1, base.z);
        post.castShadow = true;
        scene.add(post);
      }
      const a = track.crossPoint(i, -hw), b = track.crossPoint(i, hw);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 1.6, 0.7), postMat);
      beam.position.set((a.x + b.x) / 2, a.y + 7.6, (a.z + b.z) / 2);
      beam.rotation.y = Math.atan2(b.x - a.x, b.z - a.z) - Math.PI / 2;
      scene.add(beam);
      const bannerTex = texture(signCanvas(1536, 145, '#100f14', '#ff4b21', '///   M I D N I G H T    A P E X   ///', -0.25), true, 2);
      const bannerMat = new THREE.MeshStandardMaterial({
        map: bannerTex, emissiveMap: bannerTex, emissive: 0xffffff, emissiveIntensity: 1.6,
        roughness: 0.6,
      });
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, 1.62), bannerMat);
      banner.position.set((a.x + b.x) / 2, a.y + 7.6, (a.z + b.z) / 2);
      banner.rotation.y = Math.atan2(b.x - a.x, b.z - a.z) - Math.PI / 2;
      banner.translateZ(0.365);
      scene.add(banner);
    }

    // Continuous concrete barriers keep the driveable ribbon legible, and
    // raised chevrons mark the outside of bends in the direction of travel.
    const barrier = new MeshBuilder();
    const boards = new MeshBuilder();
    for (let i = 0; i < cl.count; i += 4) {
      const j = (i + 4 >= cl.count) ? 0 : i+4;
      const zone = ZONES[cl.zone[i]];
      if (inTunnel(i/cl.count)) continue;
      for (const side of [-1,1]) {
        const offset = (side === 1 ? zone.wallR : zone.wallL) || 0.78;
        const a = track.crossPoint(i,side*(cl.half[i]+offset));
        const b = track.crossPoint(j,side*(cl.half[j]+offset));
        const H = 0.67;
        const red = i % 32 < 12;
        barrier.quad(a.x,a.y-0.16,a.z,b.x,b.y-0.16,b.z,b.x,b.y+H,b.z,a.x,a.y+H,a.z,
          0,0,1,0.5,red?0.56:0.45,red?0.04:0.5,red?0.015:0.55);
        barrier.quad(a.x,a.y+H,a.z,b.x,b.y+H,b.z,b.x+side*cl.hx[j]*0.32,b.y+H,b.z+side*cl.hz[j]*0.32,
          a.x+side*cl.hx[i]*0.32,a.y+H,a.z+side*cl.hz[i]*0.32,0,0,1,0.25,0.54,0.56,0.58);
        const k = cl.curv[(i+16)%cl.count];
        if (side*k >= -0.006 || i%16) continue;
        const x = a.x + side * cl.hx[i]*0.48;
        const z = a.z + side * cl.hz[i]*0.48;
        const xx = cl.tx[i]*0.82-side*cl.hx[i]*1.03;
        const zz = cl.tz[i]*0.82-side*cl.hz[i]*1.03;
        boards.quad(x-xx,a.y+H,z-zz,x+xx,a.y+H,z+zz,x+xx,a.y+2.4,z+zz,
          x-xx,a.y+2.4,z-zz,0,0,1,1,1,1,1);
      }
    }
    const chevron = document.createElement('canvas');
    chevron.width = 256; chevron.height = 192;
    const c = chevron.getContext('2d')!;
    c.fillStyle = '#12171c'; c.fillRect(0,0,256,192);
    c.strokeStyle = '#ff6716'; c.lineWidth = 40;
    for (const x of [24,131]) {
      c.beginPath(); c.moveTo(x,0);c.lineTo(x+83,96); c.lineTo(x,192);c.stroke();
    }
    const arrow = texture(chevron,true,4);
    scene.add(new THREE.Mesh(barrier.build(false,false)!, new THREE.MeshStandardMaterial({
      side: THREE.DoubleSide, vertexColors: true, roughness:0.55, map:conc.map
    })),new THREE.Mesh(boards.build(false,false)!,new THREE.MeshStandardMaterial({
      side:THREE.DoubleSide, map:arrow, emissiveMap: arrow, emissive:0xffffff, emissiveIntensity:1.45
    })));
  }
}
