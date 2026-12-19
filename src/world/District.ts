import * as THREE from 'three';
import { Architecture, Boxes } from './Architecture';
import { closestRoad, district, junction, network, sample, terrain, type Point } from './Streets';
import { Boulevards } from './Boulevards';
import { mulberry32, type Ctx } from '../types';

export class District {
  readonly group = new THREE.Group();
  private chunks: { o: THREE.Group; p: Point }[] = [];
  readonly gate = new THREE.Group();
  readonly beacon = new THREE.Group();
  private avenues = new Boulevards();
  private initialized = false;
  constructor(
    private facade: THREE.Material,
    private roadMat: THREE.Material,
    private trees: THREE.InstancedMesh[],
  ) {}
  update(p: Point, time: number) {
    this.avenues.update(time);
    for (const { o, p: q } of this.chunks) o.visible = (q.x - p.x) ** 2 + (q.z - p.z) ** 2 < 875 ** 2;
  }
  init(ctx: Ctx) {
    if (this.initialized) return;
    this.initialized = true;
    const parent = this.group,
      rng = mulberry32(8423);
    const metal = new Boxes(),
      lamps = new Boxes();
    const vegetation: THREE.Matrix4[] = [];
    function tree(x: number, z: number, scale = 1) {
      const s = (0.74 + rng() * 0.62) * scale;
      vegetation.push(
        new THREE.Matrix4()
          .makeRotationY(rng() * Math.PI * 2)
          .scale(new THREE.Vector3(s, s, s))
          .setPosition(x, terrain(x, z) + 0.12, z),
      );
    }
    this.avenues.build(parent, this.roadMat, metal, lamps, tree);
    // Parcel frontages follow the road tangent. Check the foundation corners
    // against all neighboring roads before placing a shop or a tower.
    const lots = new Map<number, { arch: Architecture; chunk: THREE.Group; p: Point }>();
    const lot = (x: number, z: number) => {
      const a = Math.floor(x / 215),
        b = Math.floor(z / 215),
        key = 64 * a + b;
      if (!lots.has(key))
        lots.set(key, {
          arch: new Architecture(3097 + key),
          chunk: new THREE.Group(),
          p: { x: (a + 0.5) * 215, z: (b + 0.5) * 215 },
        });
      return lots.get(key)!;
    };
    const park = (x: number, z: number) => x > -174 && x < 1 && z > 141 && z < 338;
    const built: { x: number; z: number; r: number }[] = [];
    for (const e of network) {
      if (e.kind !== 'avenue') continue;
      for (const side of [-1, 1]) {
        if (e.a % 11 === 0 && e.b % 11 === 0 && side === -1) continue;
        const n = Math.max(1, Math.round((e.length - 32) / 34)),
          pitch = (e.length - 32) / n;
        for (let i = 0; i < n; i++) {
          const at = 16 + (i + 0.5) * pitch;
          const depth = 18 + rng() * 8;
          const p = sample(e, at, side * (e.half + 6.6 + depth * 0.5));
          if (park(p.x, p.z)) continue;
          const yaw = Math.atan2(-side * p.tz, side * p.tx);
          const width = pitch - 1.8 - rng() * 2;
          const foot = (u: number, v: number) => ({
            x: p.x + p.tx * u + p.tz * v,
            z: p.z + p.tz * u - p.tx * v,
          });
          let ok = true,
            lo = p.y;
          for (const u of [-width * 0.5, 0, width * 0.5])
            for (const v of [-depth * 0.5, depth * 0.5]) {
              const q = foot(u, v);
              if (closestRoad(q.x, q.z, undefined, true).gap < 3.8) ok = false;
              const y = terrain(q.x, q.z);
              lo = Math.min(lo, y);
            }
          if (!ok || built.some((b) => (b.x - p.x) ** 2 + (b.z - p.z) ** 2 < (b.r + 10.4) ** 2)) continue;
          built.push({ x: p.x, z: p.z, r: Math.min(13, width * 0.42) });
          const { arch } = lot(p.x, p.z),
            name = district(p);
          const port = name === 'Ironworks',
            old = name === 'Old Quarter',
            city = name === 'Midtown';
          const style =
            port || old ? (rng() < 0.8 ? 0 : 2) : city ? (rng() < 0.67 ? 1 : 2) : Math.floor(rng() * 3);
          const height = port
            ? 10 + rng() * 15
            : old
              ? 17 + rng() * 21
              : city
                ? 38 + Math.pow(rng(), 2) * 129
                : 18 + rng() * 54;
          const floor = p.y + 0.13;
          arch.building(p.x, floor, p.z, width, height, depth, yaw, style, port);
          arch.trim.add(
            p.x,
            (lo + floor) * 0.5 - 0.13,
            p.z,
            width + 0.15,
            floor - lo + 0.4,
            depth + 0.12,
            0x474b50,
            yaw,
          );
          if (i % 3 === 1) {
            const b = sample(e, at, side * (e.half + 3.7));
            arch.trim.add(b.x, b.y + 0.98, b.z, 0.82, 1.68, 0.82, 0x454953, yaw);
          }
        }
      }
    }
    for (let i = 0; i < 10; i++)
      for (let j = 0; j < 9; j++) {
        const corners = [0, 1, 11, 12].map((k) => junction(j * 11 + i + k));
        const mx = corners.reduce((n, p) => n + p.x / 4, 0),
          mz = corners.reduce((n, p) => n + p.z / 4, 0);
        const { arch, chunk } = lot(mx, mz);
        const street = closestRoad(mx, mz, undefined, true);
        const base = terrain(mx, mz);
        const name = district({ x: mx, z: mz }),
          downtown = name === 'Midtown',
          port = name === 'Ironworks';
        if (park(mx, mz) || j === 8 || street.gap < 50) {
          for (let k = 0; k < 44; k++) {
            const x = mx + (rng() - 0.5) * 122,
              z = mz + (rng() - 0.5) * 130;
            if (closestRoad(x, z, undefined, true).gap > 10) tree(x, z, 1.45);
          }
          if (park(mx, mz)) {
            arch.trim.add(mx, 0.16, mz, 138, 0.18, 150, 0x22392b);
            const g = new THREE.Group();
            g.position.set(mx, 48, mz);
            g.rotation.y = 0.72;
            const rim = new THREE.Mesh(
              new THREE.TorusGeometry(42, 0.48, 7, 80),
              new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffba85).multiplyScalar(3) }),
            );
            g.add(rim);
            for (let n = 0; n < 24; n++) {
              const a = (n * Math.PI) / 12;
              const cabin = new THREE.Mesh(
                boxUnit,
                new THREE.MeshStandardMaterial({ color: 0x495066, emissive: 0xc64d24 }),
              );
              cabin.scale.set(3, 3, 4);
              cabin.position.set(42 * Math.sin(a), 42 * Math.cos(a), 0);
              g.add(cabin);
              const spoke = new THREE.Mesh(boxUnit, new THREE.MeshStandardMaterial({ color: 0x7b8592 }));
              spoke.scale.set(0.19, 42, 0.19);
              spoke.rotation.z = -a;
              spoke.position.copy(cabin.position).multiplyScalar(0.5);
              g.add(spoke);
            }
            for (const x of [-1, 1]) {
              const leg = new THREE.Mesh(boxUnit, new THREE.MeshStandardMaterial({ color: 0xaab5c5 }));
              leg.scale.set(2, 52, 2);
              leg.rotation.z = x * 0.34;
              leg.position.set(x * 8, -24, 4);
              g.add(leg);
            }
            chunk.add(g);
          }
        } else {
          if (downtown && i % 2 === j % 2) {
            let bottom = base - 1;
            for (const [radius, height] of [
              [29, 57],
              [24, 68],
              [21, 48],
              [18, 16],
            ]) {
              const front = new THREE.CylinderGeometry(radius, radius, height, 40, 1, true);
              const count = front.attributes.position.count,
                coord = front.attributes.uv;
              const tiles: number[] = [];
              for (let n = 0; n < count; n++) {
                tiles.push(1.504, 0.504, 0.492, 0.49);
                coord.setXY(n, coord.getX(n) * Math.round(radius * 0.32), (coord.getY(n) * height) / 21);
              }
              front.setAttribute('tile', new THREE.Float32BufferAttribute(tiles, 4));
              front.setAttribute(
                'color',
                new THREE.Float32BufferAttribute(new Float32Array(count * 3).fill(0.74), 3),
              );
              const drum = new THREE.Mesh(front, this.facade);
              drum.position.set(mx, bottom + height / 2, mz);
              chunk.add(drum);
              bottom += height;
              const lip = new THREE.Mesh(
                new THREE.CylinderGeometry(radius + 0.3, radius + 0.3, 0.72, 40),
                new THREE.MeshStandardMaterial({
                  color: 0x34445d,
                  emissive: bottom > 151 ? 0x73cedd : 0x070914,
                }),
              );
              lip.position.set(mx, bottom, mz);
              chunk.add(lip);
            }
          } else if (port) {
            for (let n = -1; n <= 1; n++) {
              const h = 41 + (i % 4) * 6;
              const stack = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 3.8, h, 14), stackMat);
              stack.position.set(mx + n * 14, base + h / 2, mz);
              chunk.add(stack);
              for (let b = 0; b < 3; b++) {
                const band = new THREE.Mesh(bandGeo, bandMat);
                band.position.set(mx + n * 14, base + h - 3 - b * 5, mz);
                chunk.add(band);
              }
              arch.lights.add(mx + n * 14, base + h + 0.5, mz, 0.55, 0.7, 0.55, 0xff3319, 0, 7);
            }
          } else if (downtown || rng() < 0.37)
            arch.building(mx, base - 2, mz, 43, downtown ? 135 + 110 * rng() : 95, 39, 0.23, 1);
        }
      }
    for (const { arch, chunk, p } of lots.values()) {
      if (arch.walls.pos.length) arch.mount(chunk, this.facade);
      this.chunks.push({ o: chunk, p });
      parent.add(chunk);
    }
    metal.add(-1030.5, 0.58, 45, 0.45, 1.25, 1919, 0x77818b);
    for (let z = -902; z < 995; z += 12) lamps.add(-1030.5, 1.22, z, 0.26, 0.17, 0.72, 0xffce87, 0, 3);
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(6500, 6500),
      new THREE.MeshStandardMaterial({ color: 0x152e42, roughness: 0.24, metalness: 0.84 }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = -0.65;
    water.name = 'harbor-city';
    parent.add(water);
    for (let k = 0; k < 4; k++) {
      const distant = new Architecture(402 + k);
      for (let n = 0; n < 38; n++) {
        const t = -1310 + n * 71,
          r = 1200 + rng() * 230;
        distant.building(
          k < 2 ? (k ? r : -r - 540) : t,
          -1,
          k < 2 ? t : k === 2 ? r : -r,
          38,
          42 + rng() * 125,
          43,
          0,
          n % 3,
        );
      }
      distant.mount(parent, this.facade);
    }
    for (const model of this.trees) {
      const forest = new THREE.InstancedMesh(model.geometry, model.material, vegetation.length);
      vegetation.forEach((matrix, i) => forest.setMatrixAt(i, matrix));
      parent.add(forest);
    }
    const streetLights = lamps.build(true);
    streetLights.name = 'city-lamps';
    parent.add(metal.build(), streetLights);
    const gateMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4814).multiplyScalar(3) });
    for (const k of [-1, 1]) {
      const pole = new THREE.Mesh(boxUnit, gateMat);
      pole.scale.set(0.24, 8, 0.24);
      pole.position.set(k * 9.6, 4, 0);
      this.gate.add(pole);
      for (let i = 0; i < 3; i++) {
        const fin = new THREE.Mesh(boxUnit, gateMat);
        fin.scale.set(0.95, 0.27, 0.22);
        fin.rotation.z = -k * 0.44;
        fin.position.set(k * 9.1, 4.8 + i * 0.69, 0);
        this.gate.add(fin);
      }
    }
    const line = new THREE.Mesh(boxUnit, gateMat);
    line.scale.set(19, 0.02, 0.26);
    line.position.y = 0.035;
    this.gate.add(line);
    const glow = new THREE.Mesh(
      new THREE.CylinderGeometry(2, 8, 11, 24, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xff6a13,
        transparent: true,
        opacity: 0.08,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    glow.position.y = 5.5;
    this.beacon.add(glow);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(8, 0.22, 6, 56), gateMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.05;
    this.beacon.add(ring);
    this.gate.visible = this.beacon.visible = false;
    parent.add(this.gate, this.beacon);
  }
}
const boxUnit = new THREE.BoxGeometry();
const stackMat = new THREE.MeshStandardMaterial({ color: 0x8c4e39, roughness: 0.89 });
const bandMat = new THREE.MeshStandardMaterial({ color: 0xe5e0ce });
const bandGeo = new THREE.CylinderGeometry(3.04, 3.16, 2.1, 14);
