import * as THREE from 'three';
import type { Point } from './Streets';
import { Boxes, Surfaces } from './Architecture';

const curve = new THREE.CatmullRomCurve3(
  [
    [-1030.5, -925],
    [-1160, -925],
    [-1284, -869],
    [-1340, -728],
    [-1332, -524],
    [-1423, -250],
    [-1464, 26],
    [-1415, 310],
    [-1280, 578],
    [-1270, 838],
    [-1229, 950],
    [-1147, 1009],
    [-1030.5, 1015],
  ].map(([x, z]) => new THREE.Vector3(x, 0, z)),
);
export const bayLen = curve.getLength();
const count = 340;
export const bay = Array.from({ length: count + 1 }, (_, i) => {
  const v = curve.getPointAt(i / count),
    d = curve.getTangentAt(i / count);
  if (i === 0 || i === count) d.set(i === 0 ? -1 : 1, 0, 0);
  return { x: v.x, z: v.z, tx: d.x, tz: d.z, i };
});
export function project(p: Point) {
  let best = Infinity,
    k = 0;
  for (let i = 0; i <= count; i++) {
    const d = (bay[i].x - p.x) ** 2 + (bay[i].z - p.z) ** 2;
    if (d < best) {
      best = d;
      k = i;
    }
  }
  const q = bay[k],
    dx = p.x - q.x,
    dz = p.z - q.z;
  const along = dx * q.tx + dz * q.tz;
  return {
    ...q,
    x: q.x + q.tx * along,
    z: q.z + q.tz * along,
    side: dx * q.tz - dz * q.tx,
    dist: Math.sqrt(best),
  };
}
export function buildBay(road: Surfaces, paint: Surfaces, boxes: Boxes, lamps: Boxes) {
  const asphalt = new THREE.Color(0.87, 0.87, 0.91);
  const stripe = new THREE.Color(0.78, 0.78, 0.77);
  const gold = new THREE.Color(0.8, 0.54, 0.04);
  const at = (i: number, side: number, y = 0): [number, number, number] => {
    const p = bay[i];
    return [p.x + p.tz * side, y, p.z - p.tx * side];
  };
  const span = (start: THREE.Vector3, end: THREE.Vector3, w: number, color: number) => {
    const mid = start.clone().lerp(end, 0.5);
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(w, w, start.distanceTo(end), 6),
      new THREE.MeshStandardMaterial({ color }),
    );
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
    mesh.position.copy(mid);
    return mesh;
  };
  const cables = new THREE.Group();
  for (let i = 0; i < count; i++) {
    const p = bay[i],
      q = bay[i + 1],
      angle = Math.atan2(q.x - p.x, q.z - p.z);
    const strip = (m: Surfaces, x: number, w: number, y: number, c: THREE.Color) => {
      m.quad(
        at(i, x, y),
        at(i + 1, x, y),
        at(i + 1, x + w, y),
        at(i, x + w, y),
        bayLen / count / 3.5,
        w / 3.5,
        c,
        undefined,
        m === road ? -0.035 : undefined,
      );
    };
    strip(road, -10.5, 21, 0, asphalt);
    for (const s of [-1, 1]) {
      strip(paint, s * 9.82 - 0.085, 0.17, 0.017, stripe);
      strip(paint, s * 0.19 - 0.067, 0.134, 0.017, gold);
      if (i % 2 === 0) strip(paint, s * 5.2 - 0.08, 0.16, 0.017, stripe);
      const a = at(i, s * 10.5),
        b = at(i + 1, s * 10.5);
      const x = (a[0] + b[0]) * 0.5,
        z = (a[2] + b[2]) * 0.5;
      boxes.add(x, 0.34, z, 0.38, 0.89, Math.hypot(a[0] - b[0], a[2] - b[2]) + 0.11, 0x75808c, angle);
      boxes.add(x, 1.05, z, 0.16, 0.13, Math.hypot(a[0] - b[0], a[2] - b[2]) + 0.11, 0x465166, angle);
      boxes.add(a[0], 0.86, a[2], 0.1, 0.5, 0.17, 0x536377, angle);
      lamps.add(a[0], 0.65, a[2], 0.41, 0.12, 0.42, 0xffaa35, angle, 2.8);
      if (i % 7 === 0) {
        boxes.add(a[0], 3.6, a[2], 0.17, 7.2, 0.17, 0x394354);
        boxes.add(...at(i, s * 9.4, 7.2), 2.6, 0.18, 0.24, 0x394354, angle);
        lamps.add(...at(i, s * 8.6, 7.1), 1.15, 0.14, 0.34, 0xffbb73, angle, 15);
      }
    }
  }
  // Twin pylons and cable fans mark the shipping channel.
  for (const i of [144, 176]) {
    const p = bay[i],
      rot = Math.atan2(p.tx, p.tz);
    for (const s of [-1, 1]) {
      boxes.add(...at(i, s * 12, 28), 2.8, 59, 4, 0xa0a5a8, rot);
      lamps.add(...at(i, s * 10.56, 29), 0.11, 56, 1.25, 0xffa771, rot, 2.4);
      lamps.add(...at(i, s * 12, 58), 0.52, 0.68, 0.52, 0xff4b27, rot, 7);
      for (let j = -14; j <= 14; j += 2)
        if (j !== 0)
          cables.add(
            span(
              new THREE.Vector3(...at(i, s * 12, 54 - Math.abs(j) * 0.6)),
              new THREE.Vector3(...at(i + j, s * 11, 0.6)),
              0.107,
              0x94a0ab,
            ),
          );
    }
    for (const y of [13, 50]) boxes.add(p.x, y, p.z, 25, 2.5, 3, 0xa4a8a5, rot);
  }
  return cables;
}
