import * as THREE from 'three';
import { Boxes, Surfaces } from './Architecture';
import { closestRoad, depart, green, links, network, sample, terrain, type Street } from './Streets';
import { concreteMaps } from '../render/Textures';
import { buildBay } from './Bay';

type V = [number, number, number];
const asphalt = new THREE.Color(0.92, 0.92, 0.93),
  white = new THREE.Color(0.63, 0.66, 0.65),
  yellow = new THREE.Color(0.67, 0.41, 0.052);
const cement = new THREE.Color(0.55, 0.58, 0.62),
  iron = new THREE.Color(0.16, 0.19, 0.23),
  stone = new THREE.Color(0.76, 0.73, 0.69);
const pos = (e: Street, s: number, u: number, y = 0): V => {
  const p = sample(e, s, u);
  return [p.x, p.y + y, p.z];
};

// A single continuous asphalt surface joins all at-grade arms, including
// acute-angle junctions. Shared vertices prevent cracks or coplanar overlaps.
function pavement(material: THREE.Material) {
  const step = 5,
    nx = 443,
    nz = 415,
    ox = -1030.5,
    oz = -966;
  const mask = new Uint8Array(nx * nz);
  for (const e of network)
    if (e.kind !== 'bay')
      for (const p of e.points) {
        const i = Math.round((p.x - ox) / step),
          j = Math.round((p.z - oz) / step);
        for (let x = Math.max(0, i - 4); x <= Math.min(nx - 1, i + 4); x++)
          for (let z = Math.max(0, j - 4); z <= Math.min(nz - 1, j + 4); z++) mask[x * nz + z] = 1;
      }
  const coord: number[] = [],
    uv: number[] = [],
    color: number[] = [],
    idx: number[] = [],
    rough: number[] = [];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      const x = ox + i * step,
        z = oz + j * step,
        id = i * nz + j;
      coord.push(x, terrain(x, z), z);
      uv.push(z / 3.5, x / 3.5);
      const t = mask[id] ? 0.92 : 0.33;
      color.push(t, t, t + 0.01);
      rough.push(mask[id] ? -0.04 : 0.6);
      if (i && j) idx.push(id - nz - 1, id - nz, id, id - nz - 1, id, id - 1);
    }
  const g = new THREE.BufferGeometry();
  for (const [name, data, size] of [
    ['position', coord, 3],
    ['uv', uv, 2],
    ['color', color, 3],
    ['aRough', rough, 1],
  ] as const)
    g.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, material);
  m.name = 'road-district';
  m.receiveShadow = true;
  return m;
}
function sign(parent: THREE.Group, e: Street, node: number, metal: Boxes, lights: Boxes) {
  const p = depart(e, node, 58),
    angle = Math.atan2(-p.tx, -p.tz);
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 192;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#0b534c';
  g.fillRect(0, 0, 768, 192);
  g.strokeStyle = '#deeee2';
  g.lineWidth = 6;
  g.strokeRect(6, 6, 756, 180);
  g.fillStyle = '#eaffee';
  g.font = 'bold 74px "Barlow Condensed",sans-serif';
  g.textAlign = 'center';
  g.fillText(e.name.toUpperCase(), 384, 91);
  g.font = 'bold 45px Barlow,sans-serif';
  g.fillText('↑     ' + (node === e.a ? 'NORTHBOUND' : 'SOUTHBOUND') + '     ↑', 384, 151);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), new THREE.MeshBasicMaterial({ map }));
  board.position.set(p.x, p.y + 7.2, p.z);
  board.rotation.y = angle;
  parent.add(board);
  metal.add(p.x + 0.12 * p.tx, p.y + 7.2, p.z + 0.12 * p.tz, 10.1, 2.6, 0.18, 0x283238, angle);
  for (const side of [-1, 1]) {
    const foot = depart(e, node, 58, side * 8.28);
    metal.add(foot.x, foot.y + 3.9, foot.z, 0.26, 8.1, 0.26, 0x4e5961);
    metal.add(
      p.x + 0.29 * p.tx,
      p.y + 7.2 + side * 0.62,
      p.z + 0.29 * p.tz,
      16.8,
      0.2,
      0.18,
      0x657076,
      angle,
    );
    lights.add(foot.x, foot.y + 5.5, foot.z, 0.36, 0.22, 0.32, 0xffcd75, angle, 4);
  }
}
export class Boulevards {
  private phases: { e: Street; node: number; last: boolean }[] = [];
  private bulbs!: THREE.InstancedMesh;
  private lastTime = -1;
  update(time: number) {
    if (this.lastTime === Math.floor(time)) return;
    this.lastTime = Math.floor(time);
    const on = new THREE.Color(0x4affa0).multiplyScalar(6),
      off = new THREE.Color(0xff361a).multiplyScalar(7),
      black = new THREE.Color(0x150e10);
    this.phases.forEach((b, i) => {
      const go = green(b.e, b.node, time);
      if (go === b.last) return;
      b.last = go;
      this.bulbs.setColorAt(i * 2, go ? on : black);
      this.bulbs.setColorAt(i * 2 + 1, go ? black : off);
    });
    this.bulbs.instanceColor!.needsUpdate = true;
  }
  build(
    parent: THREE.Group,
    material: THREE.Material,
    metal: Boxes,
    lights: Boxes,
    tree: (x: number, z: number, s?: number) => void,
  ) {
    const road = new Surfaces(),
      paint = new Surfaces(),
      walls = new Surfaces(),
      signals = new Boxes();
    parent.add(pavement(material), buildBay(road, paint, metal, lights));
    for (const e of network) {
      if (e.kind === 'bay') continue;
      const raised = e.kind === 'flyover',
        alley = e.kind === 'cut',
        w = e.half,
        L = e.length;
      const strip = (
        m: Surfaces,
        a: number,
        b: number,
        u: number,
        v: number,
        h: number,
        color: THREE.Color,
      ) => {
        m.quad(
          pos(e, a, u, h),
          pos(e, b, u, h),
          pos(e, b, v, h),
          pos(e, a, v, h),
          (b - a) / 3.5,
          (v - u) / 3.5,
          color,
          undefined,
          m === road ? -0.04 : undefined,
        );
      };
      const wall = (a: number, b: number, u: number, h0: number, h1: number, col: THREE.Color) => {
        walls.quad(
          pos(e, a, u, h0),
          pos(e, b, u, h0),
          pos(e, b, u, h1),
          pos(e, a, u, h1),
          (b - a) / 3,
          h1 - h0,
          col,
        );
      };
      const vacant = (s: number, u: number, pad: number) => {
        const q = sample(e, s, u);
        return closestRoad(q.x, q.z, q.y, true, e).gap > pad;
      };
      if (raised) for (const node of [e.a, e.b]) sign(parent, e, node, metal, lights);
      for (let i = 1; i < e.points.length; i++) {
        const a = e.points[i - 1].s,
          b = e.points[i].s,
          s = (a + b) * 0.5,
          back = Math.min(s, L - s);
        const p = sample(e, s),
          angle = Math.atan2(p.tx, p.tz);
        if (raised && back > 31) {
          strip(road, -0.001 + a, b + 0.001, -w, w, 0.024, asphalt);
          strip(walls, a, b, -w, w, -1.17, iron);
          if (i % 11 === 0 && back > 88 && closestRoad(p.x, p.z, undefined, true, e).gap > 7) {
            const h = p.y - terrain(p.x, p.z);
            metal.add(p.x, p.y - h / 2 - 1, p.z, 3.15, h + 1.9, 2.4, 0x71747a, angle);
            metal.add(p.x, p.y - 1.73, p.z, 14, 1.42, 2.5, 0x8a8c91, angle);
            metal.add(p.x, p.y - h + 0.4, p.z, 4.35, 1.62, 3.6, 0x626467, angle);
          }
          for (const v of [-5, 5]) wall(a, b, v, -1.67, -1, iron);
        }
        for (const side of [-1, 1]) {
          const u = w * side;
          const open = back > 9 && vacant(s, u, 2.5);
          const mark = raised ? 0.06 : 0.036;
          if (back > (alley ? 22 : 16) && (back > 42 || vacant(s, 0, 3))) {
            if (alley) {
              if (i % 3 === 0 && side > 0) strip(paint, a, b, -0.08, 0.08, mark, yellow);
            } else {
              strip(paint, a, b, side * 0.19 - 0.065, side * 0.19 + 0.065, mark, yellow);
              if (i % 2 === 0) strip(paint, a, b, u / 2 - 0.08, u / 2 + 0.08, mark, white);
            }
          }
          if (!open && (!raised || back < 39)) continue;
          strip(paint, a, b, u - side * 0.54 - 0.08, u - side * 0.54 + 0.08, mark, alley ? yellow : white);
          if (raised) {
            if (back < 36) continue;
            wall(a, b, u, back < 75 ? -3.1 : -1.2, 0.91, cement);
            wall(a, b, u - side * 0.23, -0.05, 0.91, cement);
            strip(walls, a, b, u - 0.26, u + 0.26, 0.91, stone);
            wall(a, b, u + side * 0.04, -0.6, -0.29, iron);
            lights.add(...pos(e, s, u - side * 0.26, 0.64), 0.14, 0.12, 0.56, 0xffb243, angle, 4);
            if (i % 5 === 0)
              lights.add(...pos(e, s, u + side * 0.18, -0.46), 0.2, 0.13, 2.1, 0x8fd6ff, angle, 3);
          } else {
            const pad = alley ? 2.7 : 6.7;
            wall(a, b, u, -0.05, 0.18, stone);
            strip(walls, a, b, Math.min(u, u + side * pad), Math.max(u, u + side * pad), 0.17, cement);
            strip(walls, a, b, u - 0.13, u + 0.13, 0.19, stone);
            if (back > 25 && i % 3 === 0 && vacant(s, u + side * 1.2, 2.5)) {
              const foot = sample(e, s, u + side * 1.2);
              metal.add(foot.x, foot.y + 0.53, foot.z, 0.17, 0.87, 0.17, 0x34404a, angle);
              lights.add(
                foot.x,
                foot.y + 0.86,
                foot.z,
                0.185,
                0.078,
                0.185,
                alley ? 0x60d991 : 0xffbc70,
                angle,
                1.6,
              );
            }
            if (alley && back > 28 && vacant(s, u + side * 2.52, 4)) {
              wall(a, b, u + side * 2.65, 0.12, 0.85, iron);
              strip(
                walls,
                a,
                b,
                Math.min(u + side * 2.52, u + side * 2.79),
                Math.max(u + side * 2.52, u + side * 2.79),
                0.86,
                stone,
              );
            }
            if (i % 5 === 0 && vacant(s, u + side * 2.4, 2))
              tree(p.x + p.tz * (u + side * 2.4), p.z - p.tx * (u + side * 2.4), alley ? 0.7 : 1);
          }
          if (i % 8 === (side > 0 ? 4 : 0) && back > 24) {
            const edge = u + side * (raised ? 0 : 0.85);
            const stem = sample(e, s, edge);
            if (!raised && closestRoad(stem.x, stem.z, undefined, true, e).gap < 1.4) continue;
            const h = alley ? 5.6 : 8;
            metal.add(stem.x, stem.y + h / 2, stem.z, 0.16, h, 0.16, 0x33404a);
            metal.add(...pos(e, s, edge - side * 1.41, h), 3, 0.15, 0.18, 0x424955, angle);
            lights.add(...pos(e, s, edge - side * 2.6, h - 0.1), 1.24, 0.14, 0.52, 0xffb569, angle, 15);
          }
        }
      }
      if (!raised && !alley)
        for (const node of [e.a, e.b]) {
          const f = node === e.a ? 1 : -1,
            at = (d: number) => (f > 0 ? d : L - d);
          if (links[node].length < 3) continue;
          if (vacant(at(14), -8, 0.5) && vacant(at(14), 8, 0.5)) {
            for (let u = -9.4; u < 10; u += 1.28)
              strip(paint, at(12), at(14.6), u - 0.27, u + 0.27, 0.042, white);
            strip(paint, at(15.6), at(16), f === 1 ? 0 : -9.6, f === 1 ? 9.6 : 0, 0.042, white);
          }
          const u = f * (w + 1.1);
          const s = [18, 21, 25, 30].map(at).find((d) => vacant(d, u, 1.2));
          if (s === undefined) continue;
          const p = sample(e, s, u),
            angle = Math.atan2(p.tx, p.tz);
          metal.add(p.x, p.y + 3.3, p.z, 0.16, 6.6, 0.16, 0x263340);
          const bar = sample(e, s, u - f * 3.4),
            bulb = sample(e, s, u - f * 6.5);
          metal.add(bar.x, p.y + 6.5, bar.z, 7, 0.16, 0.16, 0x414952, angle);
          metal.add(bulb.x, p.y + 5.85, bulb.z, 0.55, 1.28, 0.36, 0x121718, angle);
          this.phases.push({ e, node, last: false });
          for (const j of [-1, 1])
            signals.add(
              bulb.x,
              p.y + 5.85 + j * 0.34,
              bulb.z,
              0.31,
              0.29,
              0.42,
              j === 1 ? 0xff361a : 0x150e10,
              angle,
              j === 1 ? 7 : 1,
            );
        }
    }
    this.bulbs = signals.build(true);
    parent.add(
      this.bulbs,
      road.build(material, 'road-structures'),
      paint.build(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
          roughness: 0.47,
          polygonOffset: true,
          polygonOffsetFactor: -2,
        }),
        'markings-city',
      ),
    );
    parent.add(
      walls.build(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
          roughness: 0.83,
          color: 0xc1c5cd,
          map: concreteMaps().map,
        }),
        'sidewalk-city',
      ),
    );
  }
}
