import { Architecture } from './Architecture';
import * as THREE from 'three';
import { hash1, mulberry32, type Ctx, type System } from '../types';
import { TUNNEL_T, ZONES, type ZoneDef } from './TrackLayout';
import { facadeMaps, signCanvas, texture, radialCanvas } from '../render/Textures';

/**
 * Dresses the circuit into a dusk city. Buildings are placed along both sides
 * on claimed lots, merged per facade material with per-face UV scaling (so
 * window grids keep the right aspect at any building size), and registered as
 * collision obstacles. Street lights with light pools, neon storefront signs,
 * rooftop billboards, trees, bollards, harbor cranes, the harbor itself and a
 * skyline backdrop ring fill out the rest.
 */

class CityBuilder {
  pos: number[] = [];
  norm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  private v = 0;

  private quad(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    tint: [number, number, number],
  ): void {
    this.push(ax, ay, az, u0, v1, tint);
    this.push(bx, by, bz, u1, v1, tint);
    this.push(cx, cy, cz, u1, v0, tint);
    this.push(dx, dy, dz, u0, v0, tint);
    const n0 = this.v;
    this.idx.push(n0, n0 + 1, n0 + 2, n0, n0 + 2, n0 + 3);
    this.v += 4;
  }

  private push(x: number, y: number, z: number, u: number, v2: number, tint: [number, number, number]): void {
    this.pos.push(x, y, z);
    this.norm.push(0, 1, 0);
    this.uv.push(u, v2);
    this.col.push(tint[0], tint[1], tint[2]);
  }

  /**
   * Rotated box. Face UVs: one texture tile spans cols x floors windows at
   * 3.2 x 3.1 m, so window aspect holds at any building size.
   */
  box(
    cx: number,
    y0: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    rot: number,
    uvX: [number, number],
    uvZ: [number, number],
    uvTop: [number, number],
    tint: [number, number, number],
  ): void {
    const y1 = y0 + h;
    const exx = Math.cos(rot),
      exz = -Math.sin(rot); // local +X in world
    const ezx = Math.sin(rot),
      ezz = Math.cos(rot); // local +Z in world
    const P = (lx: number, lz: number, y: number): [number, number, number] => [
      cx + exx * lx + ezx * lz,
      y,
      cz + exz * lx + ezz * lz,
    ];
    const hw = w / 2,
      hd = d / 2;
    // +X face: a top(-d) b top(+d) c bottom(+d) d bottom(-d)
    let p = P(hw, -hd, y1),
      q = P(hw, hd, y1),
      r2 = P(hw, hd, y0),
      s = P(hw, -hd, y0);
    this.quad(
      p[0],
      p[1],
      p[2],
      q[0],
      q[1],
      q[2],
      r2[0],
      r2[1],
      r2[2],
      s[0],
      s[1],
      s[2],
      0,
      0,
      uvX[0],
      uvX[1],
      tint,
    );
    // -X face
    p = P(-hw, hd, y1);
    q = P(-hw, -hd, y1);
    r2 = P(-hw, -hd, y0);
    s = P(-hw, hd, y0);
    this.quad(
      p[0],
      p[1],
      p[2],
      q[0],
      q[1],
      q[2],
      r2[0],
      r2[1],
      r2[2],
      s[0],
      s[1],
      s[2],
      0,
      0,
      uvX[0],
      uvX[1],
      tint,
    );
    // +Z face
    p = P(hw, hd, y1);
    q = P(-hw, hd, y1);
    r2 = P(-hw, hd, y0);
    s = P(hw, hd, y0);
    this.quad(
      p[0],
      p[1],
      p[2],
      q[0],
      q[1],
      q[2],
      r2[0],
      r2[1],
      r2[2],
      s[0],
      s[1],
      s[2],
      0,
      0,
      uvZ[0],
      uvZ[1],
      tint,
    );
    // -Z face
    p = P(-hw, -hd, y1);
    q = P(hw, -hd, y1);
    r2 = P(hw, -hd, y0);
    s = P(-hw, -hd, y0);
    this.quad(
      p[0],
      p[1],
      p[2],
      q[0],
      q[1],
      q[2],
      r2[0],
      r2[1],
      r2[2],
      s[0],
      s[1],
      s[2],
      0,
      0,
      uvZ[0],
      uvZ[1],
      tint,
    );
    // top face
    p = P(-hw, hd, y1);
    q = P(hw, hd, y1);
    r2 = P(hw, -hd, y1);
    s = P(-hw, -hd, y1);
    this.quad(
      p[0],
      p[1],
      p[2],
      q[0],
      q[1],
      q[2],
      r2[0],
      r2[1],
      r2[2],
      s[0],
      s[1],
      s[2],
      0,
      0,
      uvTop[0],
      uvTop[1],
      tint,
    );
  }

  build(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    const p = g.getAttribute('position');
    const n = new Float32Array(p.count * 3);
    for (let i = 0; i < this.idx.length; i += 3) {
      const a = this.idx[i],
        b = this.idx[i + 1],
        c = this.idx[i + 2];
      const ax = p.getX(a),
        ay = p.getY(a),
        az = p.getZ(a);
      const e1x = p.getX(b) - ax,
        e1y = p.getY(b) - ay,
        e1z = p.getZ(b) - az;
      const e2x = p.getX(c) - ax,
        e2y = p.getY(c) - ay,
        e2z = p.getZ(c) - az;
      const nx = e1y * e2z - e1z * e2y,
        ny = e1z * e2x - e1x * e2z,
        nz = e1x * e2y - e1y * e2x;
      for (const vi of [a, b, c]) {
        n[vi * 3] += nx;
        n[vi * 3 + 1] += ny;
        n[vi * 3 + 2] += nz;
      }
    }
    for (let i = 0; i < p.count; i++) {
      const l = Math.hypot(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]) || 1;
      n[i * 3] /= l;
      n[i * 3 + 1] /= l;
      n[i * 3 + 2] /= l;
    }
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    return g;
  }
}

const BILLBOARD_TEXTS = ['APEX', 'VELOCITY', 'NITRO', 'TURBO', 'OCTANE', 'REDLINE'];
const BILLBOARD_COLORS = ['#ffd27a', '#7ff3ff', '#ff6ea8', '#a8ff8f'];

export class City implements System {
  init(ctx: Ctx, facade?: THREE.Material): void {
    const architecture = new Architecture(144);
    const track = ctx.track;
    const cl = track.cl;
    const scene = ctx.scene;
    const rng = mulberry32(0xc17c);

    // ------------------------------------------------------ ground plane ----
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(9000, 9000),
      new THREE.MeshStandardMaterial({ color: 0x181b21, roughness: 0.9, metalness: 0.04 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -5.7;
    ground.name = 'ground';
    ground.receiveShadow = true;
    scene.add(ground);

    // harbor water on the waterfront zone's open side
    {
      const water = new THREE.Mesh(
        new THREE.PlaneGeometry(2600, 1800),
        new THREE.MeshStandardMaterial({
          color: 0x0a1626,
          roughness: 0.16,
          metalness: 0.9,
          envMapIntensity: 1.6,
        }),
      );
      water.rotation.x = -Math.PI / 2;
      const midT = (ZONES[3].t0 + ZONES[3].t1) / 2;
      const i = Math.round(midT * cl.count);
      const p = track.crossPoint(i, 700);
      water.position.set(p.x, -5.1, p.z);
      water.name = 'harbor';
      scene.add(water);
    }

    // ---------------------------------------------------------- facades ----
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x172231, roughness: 0.62 });
    const claimed: Array<{ x: number; z: number; r: number }> = [];
    const claim = (x: number, z: number, r: number): boolean => {
      for (const c of claimed) {
        if ((c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + r) ** 2) return false;
      }
      claimed.push({ x, z, r });
      return true;
    };

    const placeBuilding = (x: number, z: number, y: number, rot: number, zone: ZoneDef, station: number) => {
      const floors = Math.max(1, Math.round(zone.floors[0] + rng() * (zone.floors[1] - zone.floors[0])));
      const w = 13 + rng() * 22;
      const d = 12 + rng() * 18;
      const nearest = track.nearestStation(x, z);
      if (Math.hypot(x - cl.px[nearest], z - cl.pz[nearest]) < Math.hypot(w, d) / 2 + 9) return;
      if (!claim(x, z, Math.max(w, d) * 0.55)) return;
      const h = floors * 3.1 + 0.6 + (zone.kind === 'downtown' && rng() < 0.3 ? 38 : 0);
      const faceRoad = Math.atan2(cl.px[station] - x, cl.pz[station] - z);
      const type = zone.kind === 'docks' ? 0 : floors > 12 ? (rng() < 0.75 ? 1 : 2) : Math.floor(rng() * 3);
      architecture.building(x, y, z, w, Math.max(10, h), d, faceRoad, type, zone.kind === 'docks');
      ctx.track.addObstacle({ x, z, hx: w / 2 + 0.6, hz: d / 2 + 0.6, rot: faceRoad });

      // rooftop billboard
      if (rng() < 0.3 && (zone.kind === 'downtown' || zone.kind === 'midtown')) {
        const ti = Math.floor(rng() * BILLBOARD_TEXTS.length);
        const co = BILLBOARD_COLORS[Math.floor(rng() * BILLBOARD_COLORS.length)];
        const tex = texture(signCanvas(1024, 320, '#101318', co, BILLBOARD_TEXTS[ti], -0.3), true, 2);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          emissiveMap: tex,
          emissive: 0xffffff,
          emissiveIntensity: 2.6,
          roughness: 0.7,
        });
        const toRoad = new THREE.Vector3(cl.px[station] - x, 0, cl.pz[station] - z).normalize();
        const bb = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.8, w * 0.25), mat);
        bb.position.set(x, y + h + 4.2, z);
        bb.lookAt(bb.position.x + toRoad.x, bb.position.y, bb.position.z + toRoad.z);
        scene.add(bb);
        const frame = new THREE.Mesh(new THREE.BoxGeometry(w * 0.82, w * 0.27, 0.5), trimMat);
        frame.position.copy(bb.position).addScaledVector(toRoad, -0.3);
        frame.quaternion.copy(bb.quaternion);
        scene.add(frame);
      }
    };

    // walk both sides of the track through every zone
    for (let i = 0; i < cl.count; i += Math.round(26 / cl.ds)) {
      const t = (i * cl.ds) / cl.length;
      if (t > TUNNEL_T[0] - 0.01 && t < TUNNEL_T[1] + 0.01) continue;
      const zone = ZONES[cl.zone[i]];
      for (const side of [-1, 1] as const) {
        if (zone.kind === 'park') continue; // trees instead
        if (zone.kind === 'waterfront' && side === 1) continue; // open harbor side
        const setback = zone.setback[0] + rng() * (zone.setback[1] - zone.setback[0]);
        const L = side * (cl.half[i] + 4 + setback + (rng() - 0.5) * 10);
        const p = track.crossPoint(i, L);

        const rot = Math.atan2(cl.hx[i], cl.hz[i]);
        placeBuilding(p.x, p.z, p.y - 0.55, rot, zone, i);
      }
    }

    architecture.mount(scene, facade!);
    // ------------------------------------------------------ street lights ----
    {
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x3d434c, metalness: 0.7, roughness: 0.45 });
      const headMat = new THREE.MeshStandardMaterial({
        color: 0x554433,
        emissive: 0xff9c4a,
        emissiveIntensity: 19.0,
        roughness: 0.4,
      });
      const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 7.4, 7);
      poleGeo.translate(0, 3.7, 0);
      const armGeo = new THREE.BoxGeometry(2.2, 0.14, 0.14);
      const headGeo = new THREE.BoxGeometry(0.9, 0.16, 0.42);
      const maxLights = 160;
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const one = new THREE.Vector3(1, 1, 1);
      const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
      const poles = new THREE.InstancedMesh(poleGeo, poleMat, maxLights);
      const arms = new THREE.InstancedMesh(armGeo, poleMat, maxLights);
      const heads = new THREE.InstancedMesh(headGeo, headMat, maxLights);
      const poolTex = texture(
        radialCanvas(
          128,
          [
            [0, '#ffb46b'],
            [0.4, '#ffb46b66'],
            [1, '#ffb46b00'],
          ],
          1.6,
        ),
        true,
        1,
      );
      poolTex.wrapS = poolTex.wrapT = THREE.ClampToEdgeWrapping;
      const poolMat = new THREE.MeshBasicMaterial({
        map: poolTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.12,
      });
      const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(15, 15), poolMat, maxLights);
      pools.renderOrder = 3;
      let n = 0;
      let flip = 1;
      for (let i = 0; i < cl.count && n < maxLights; i += Math.round(30 / cl.ds)) {
        const t = (i * cl.ds) / cl.length;
        if (t > TUNNEL_T[0] && t < TUNNEL_T[1]) continue;
        const zone = ZONES[cl.zone[i]];
        const side = zone.kind === 'waterfront' ? -1 : flip;
        if (zone.kind !== 'waterfront') flip = -flip;
        const L = side * (cl.half[i] + zone.sidewalk * 0.55);
        const p = track.crossPoint(i, L);
        const yaw = Math.atan2(-cl.hx[i] * side, -cl.hz[i] * side) + Math.PI / 2;
        m4.compose(new THREE.Vector3(p.x, p.y - 0.15, p.z), new THREE.Quaternion(), one);
        poles.setMatrixAt(n, m4);
        const dir = new THREE.Vector3(-cl.hx[i] * side, 0, -cl.hz[i] * side);
        const armPos = new THREE.Vector3(p.x, p.y + 7.1, p.z).addScaledVector(dir, 1.0);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        m4.compose(armPos, q, one);
        arms.setMatrixAt(n, m4);
        const headPos = new THREE.Vector3(p.x, p.y + 7.12, p.z).addScaledVector(dir, 2.0);
        m4.compose(headPos, q, one);
        heads.setMatrixAt(n, m4);
        const poolP = track.crossPoint(i, side * (cl.half[i] - 1.6));
        m4.compose(new THREE.Vector3(poolP.x, poolP.y + 0.03, poolP.z), flat, one);
        pools.setMatrixAt(n, m4);
        n++;
      }
      poles.count = arms.count = heads.count = pools.count = n;
      poles.castShadow = true;
      scene.add(poles, arms, heads, pools);
    }

    // ------------------------------------------------------------- trees ----
    {
      const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 2.6, 6);
      trunkGeo.translate(0, 1.3, 0);
      // Crossed cutout branches: render fine silhouettes in one instanced batch.
      const leaves = document.createElement('canvas');
      leaves.width = leaves.height = 512;
      const g = leaves.getContext('2d')!;
      const random = mulberry32(44312);
      const branch = (x: number, y: number, dir: number, len: number, depth: number) => {
        const u = x + Math.cos(dir) * len,
          v = y + Math.sin(dir) * len;
        g.lineWidth = Math.max(1, depth * 1.5);
        g.strokeStyle = '#231c17';
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(u, v);
        g.stroke();
        if (depth > 0) {
          for (let b = -1; b <= 1; b++)
            branch(
              u,
              v,
              dir + b * (0.33 + random() * 0.48) + random() * 0.3 - 0.15,
              len * (0.56 + random() * 0.28),
              depth - 1,
            );
        } else {
          for (let n = 0; n < 18; n++) {
            const l = random();
            g.fillStyle = l < 0.4 ? '#12201e' : l < 0.86 ? '#293d30' : '#806336';
            g.fillRect(
              u + (random() - 0.5) * 46,
              v + (random() - 0.5) * 43,
              3 + random() * 7,
              4 + random() * 5,
            );
          }
        }
      };
      for (let i = -2; i <= 2; i++) branch(256, 454, -Math.PI / 2 + i * 0.31, 89, 5);
      const trees = texture(leaves, true, 2);
      const canopyGeo = new THREE.PlaneGeometry(6.8, 6.8);
      canopyGeo.translate(0, 3.9, 0);
      const canopyGeo2 = canopyGeo.clone().rotateY(Math.PI / 2);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x2c2119, roughness: 0.9 });
      const leafMat = new THREE.MeshStandardMaterial({
        map: trees,
        alphaTest: 0.37,
        side: THREE.DoubleSide,
        roughness: 0.95,
      });
      const max = 340;
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, max);
      const can1 = new THREE.InstancedMesh(canopyGeo, leafMat, max);
      const can2 = new THREE.InstancedMesh(canopyGeo2, leafMat, max);
      const m4 = new THREE.Matrix4();
      let n = 0;
      for (let i = 0; i < cl.count && n < max; i += Math.round(12 / cl.ds)) {
        const t = (i * cl.ds) / cl.length;
        const zone = ZONES[cl.zone[i]];
        if (t > TUNNEL_T[0] && t < TUNNEL_T[1]) continue;
        const isPark = zone.kind === 'park';
        if (!isPark && hash1(i * 0.77) > 0.45) continue;
        for (const side of [-1, 1] as const) {
          if (n >= max) break;
          const off = isPark ? 8 + hash1(i * 3.1) * 26 : 0.9;
          const L = side * (cl.half[i] + (isPark ? off : 4.4));
          const p = track.crossPoint(i, L);
          const s = 0.8 + hash1(i * 7.7 + side) * 0.6;
          m4.makeRotationY(hash1(i * 1.3) * 6.28).scale(
            new THREE.Vector3(s, s * (0.91 + hash1(i * 5.5) * 0.3), s),
          );
          m4.setPosition(p.x, p.y - 0.1, p.z);
          trunks.setMatrixAt(n, m4);
          can1.setMatrixAt(n, m4);
          can2.setMatrixAt(n, m4);
          n++;
        }
      }
      trunks.count = can1.count = can2.count = n;
      can1.castShadow = can2.castShadow = true;
      trunks.name = can1.name = can2.name = 'trees';
      scene.add(trunks, can1, can2);
    }

    // ---------------------------------------------------------- bollards ----
    {
      const mat = new THREE.MeshStandardMaterial({ color: 0x2b2e33, metalness: 0.4, roughness: 0.6 });
      const geo = new THREE.CylinderGeometry(0.14, 0.16, 0.95, 6);
      geo.translate(0, 0.45, 0);
      const max = 300;
      const bollards = new THREE.InstancedMesh(geo, mat, max);
      const m4 = new THREE.Matrix4();
      let n = 0;
      for (let i = 0; i < cl.count && n < max; i += Math.round(7 / cl.ds)) {
        const t = (i * cl.ds) / cl.length;
        if (t > TUNNEL_T[0] && t < TUNNEL_T[1]) continue;
        const zone = ZONES[cl.zone[i]];
        if (zone.kind === 'park' || zone.kind === 'docks') continue;
        for (const side of [-1, 1] as const) {
          if (n >= max) break;
          const p = track.crossPoint(i, side * (cl.half[i] + zone.sidewalk * 0.8));
          m4.makeTranslation(p.x, p.y - 0.14, p.z);
          bollards.setMatrixAt(n++, m4);
        }
      }
      bollards.count = n;
      scene.add(bollards);
    }

    // -------------------------------------------------------- skyline ring ----
    {
      const ring = new CityBuilder();
      let sx = 0,
        sz = 0,
        cnt = 0;
      for (let i = 0; i < cl.count; i += 10) {
        sx += cl.px[i];
        sz += cl.pz[i];
        cnt++;
      }
      const cxw = sx / cnt,
        czw = sz / cnt;
      const rng2 = mulberry32(0xd17c0d);
      const R = 675;
      for (let a = 0; a < Math.PI * 2; a += 0.027) {
        const dist = R + rng2() * 550;
        const h = 30 + rng2() * 185;
        const w = 22 + rng2() * 30;
        const x = cxw + Math.cos(a) * dist,
          z = czw + Math.sin(a) * dist;
        const tint: [number, number, number] = [
          0.85 + rng2() * 0.2,
          0.85 + rng2() * 0.2,
          0.95 + rng2() * 0.1,
        ];
        ring.box(
          x,
          0.14,
          z,
          w,
          h,
          w * (0.7 + rng2() * 0.6),
          rng2() * Math.PI,
          [1, h / 56],
          [1, h / 56],
          [w / 8, w / 8],
          tint,
        );
      }
      // Infill beyond the first row keeps the skyline dense seen from street level.
      for (let k = 0; k < 420; k++) {
        const x = cxw + (rng2() - 0.5) * 1450,
          z = czw + (rng2() - 0.5) * 1450;
        const i = track.nearestStation(x, z);
        if (Math.hypot(x - cl.px[i], z - cl.pz[i]) < 80) continue;
        const h = 14 + Math.pow(rng2(), 1.8) * 114,
          w = 18 + rng2() * 27;
        ring.box(x, -6, z, w, h, w, 0, [w / 14, h / 58], [w / 14, h / 58], [1, 1], [0.72, 0.81, 0.92]);
        if (k % 3 === 0)
          ring.box(
            x,
            -6,
            z,
            w * 0.74,
            h + 8,
            w * 0.68,
            0,
            [w / 18, h / 58],
            [w / 18, h / 58],
            [1, 1],
            [0.72, 0.81, 0.92],
          );
      }
      const g = ring.build();
      if (g) {
        const maps = facadeMaps(99, 18, 5, 0.16);
        const mat = new THREE.MeshStandardMaterial({
          map: maps.map,
          emissiveMap: maps.emissiveMap,
          emissive: 0xffffff,
          emissiveIntensity: 1.62,
          color: 0x778290,
          roughness: 0.9,
          vertexColors: true,
          envMapIntensity: 0.3,
        });
        const mesh = new THREE.Mesh(g, mat);
        mesh.name = 'skyline';
        scene.add(mesh);
      }
    }

    // ------------------------------------------------------------- cranes ----
    {
      const mat = new THREE.MeshStandardMaterial({ color: 0x8a4a2f, roughness: 0.8, metalness: 0.3 });
      const docksZone = ZONES[4];
      for (let k = 0; k < 3; k++) {
        const t = docksZone.t0 + 0.03 + k * 0.055;
        const i = Math.round(t * cl.count);
        const p = track.crossPoint(i, cl.half[i] + 55);
        const g = new THREE.Group();
        const legs = new THREE.Mesh(new THREE.BoxGeometry(2.4, 34, 2.4), mat);
        legs.position.y = 17;
        const jib = new THREE.Mesh(new THREE.BoxGeometry(34, 1.6, 1.6), mat);
        jib.position.y = 33;
        jib.rotation.y = k * 1.9;
        const counter = new THREE.Mesh(new THREE.BoxGeometry(10, 1.4, 1.4), mat);
        counter.position.y = 33;
        counter.rotation.y = k * 1.9 + Math.PI;
        g.add(legs, jib, counter);
        g.position.set(p.x, 0.1, p.z);
        scene.add(g);
      }
    }
  }
}
