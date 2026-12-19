import * as THREE from 'three';
import { mulberry32 } from '../types';

export async function facades() {
  const [map, industrial] = await Promise.all(
    ['/facades.png', '/industrial.png'].map((src) => new THREE.TextureLoader().loadAsync(src)),
  );
  industrial.colorSpace = THREE.SRGBColorSpace;
  industrial.anisotropy = 8;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({
    map,
    vertexColors: true,
    roughness: 0.77,
    metalness: 0.06,
    envMapIntensity: 0.32,
  });
  mat.onBeforeCompile = (s) => {
    s.uniforms.industrial = { value: industrial };
    s.vertexShader =
      'attribute vec4 tile; varying vec4 panel;\n' +
      s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\npanel=tile;');
    s.fragmentShader =
      'uniform sampler2D industrial; varying vec4 panel;\n' +
      s.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
   vec2 st=fract(panel.xy)+fract(vMapUv)*panel.zw;
   vec3 albedo=panel.x>1. ? textureGrad(industrial,st,dFdx(vMapUv)*panel.zw,dFdy(vMapUv)*panel.zw).rgb:textureGrad(map,st,dFdx(vMapUv)*panel.zw,dFdy(vMapUv)*panel.zw).rgb;
   diffuseColor.rgb*=albedo;
  `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
   float lamp=smoothstep(0.19,0.85,albedo.r*1.28+albedo.g*0.17-albedo.b*0.58);
   totalEmissiveRadiance+=albedo*(0.23+lamp*1.65)*vColor.rgb;
  `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
    float roughnessFactor=fract(panel.x)>0.49 && panel.y>0.48 ? 0.24 : 0.78;
  `,
        );
  };
  return mat;
}
type P = [number, number, number];
const white = new THREE.Color();
export class Surfaces {
  pos: number[] = [];
  uv: number[] = [];
  tiles: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  rough: number[] = [];
  quad(
    a: P,
    b: P,
    c: P,
    d: P,
    u: number,
    v: number,
    col: THREE.Color = white,
    tile?: number[],
    rough?: number,
  ) {
    const i = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c, ...d);
    this.uv.push(0, 0, u, 0, u, v, 0, v);
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
    for (let j = 0; j < 4; j++) {
      if (tile) this.tiles.push(...tile);
      if (rough !== undefined) this.rough.push(rough);
      this.colors.push(col.r, col.g, col.b);
    }
  }
  build(mat: THREE.Material, name: string) {
    const geo = new THREE.BufferGeometry();
    for (const [id, data, n] of [
      ['position', this.pos, 3],
      ['uv', this.uv, 2],
      ['color', this.colors, 3],
      ['tile', this.tiles, 4],
      ['aRough', this.rough, 1],
    ] as const) {
      if (data.length) geo.setAttribute(id, new THREE.Float32BufferAttribute(data, n));
    }
    geo.setIndex(this.indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    return mesh;
  }
}
const boxGeometry = new THREE.BoxGeometry();
const trim = new THREE.MeshStandardMaterial({ roughness: 0.65, metalness: 0.19 });
const lit = new THREE.MeshBasicMaterial();
const matrix = new THREE.Matrix4(),
  scale = new THREE.Vector3();
export class Boxes {
  private data: number[] = [];
  private colors: number[] = [];
  add(x: number, y: number, z: number, w: number, h: number, d: number, color: number, rot = 0, power = 1) {
    matrix
      .makeRotationY(rot)
      .scale(scale.set(w, h, d))
      .setPosition(x, y, z);
    this.data.push(...matrix.elements);
    const c = new THREE.Color(color).multiplyScalar(power);
    this.colors.push(c.r, c.g, c.b);
  }
  build(glow = false) {
    const mesh = new THREE.InstancedMesh(boxGeometry, glow ? lit : trim, this.colors.length / 3);
    mesh.instanceMatrix.array.set(this.data);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.colors), 3);
    mesh.receiveShadow = !glow;
    return mesh;
  }
}
const tiles = [
  [0.003, 0.504, 0.493, 0.493],
  [0.504, 0.504, 0.493, 0.493],
  [0.003, 0.004, 0.493, 0.491],
  [0.504, 0.335, 0.493, 0.158],
  [0.504, 0.196, 0.493, 0.129],
  [0.504, 0.007, 0.493, 0.18],
];
// Each volume has a cut corner, a distinct podium and upper floors. Local +Z faces the street.
export class Architecture {
  walls = new Surfaces();
  trim = new Boxes();
  lights = new Boxes();
  private rand: () => number;
  constructor(seed: number) {
    this.rand = mulberry32(seed);
  }
  building(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rot: number,
    type: number,
    industrial = false,
  ) {
    const rng = this.rand;
    const cs = Math.cos(rot),
      sn = Math.sin(rot);
    const world = (a: number, b: number, c: number): P => [x + a * cs + c * sn, y + b, z + c * cs - a * sn];
    const vol = (
      a: number,
      b: number,
      c: number,
      width: number,
      height: number,
      depth: number,
      color: number,
      power = 0,
    ) => {
      (power ? this.lights : this.trim).add(...world(a, b, c), width, height, depth, color, rot, power || 1);
    };
    const stone = [0x916a51, 0x415366, 0xc1ad8e][type],
      dark = 0x242b34;
    const tone = new THREE.Color([0xf5ebe6, 0xb9c8d6, 0xd7d0c0][type]).multiplyScalar(0.48 + rng() * 0.44);
    const variant = industrial || rng() < 0.46;
    const otherShop = industrial || rng() < 0.37;
    const prism = (
      bottom: number,
      height: number,
      width: number,
      depth: number,
      style: number,
      dx = 0,
      dz = 0,
    ) => {
      const X = width / 2,
        Z = depth / 2;
      const cut = style === 1 ? Math.min(width, depth) * 0.13 : Math.min(width, depth) * 0.033;
      const shape = [
        [X - cut, Z],
        [-X + cut, Z],
        [-X, Z - cut],
        [-X, -Z + cut],
        [-X + cut, -Z],
        [X - cut, -Z],
        [X, -Z + cut],
        [X, Z - cut],
      ];
      const tint = style >= 3 ? new THREE.Color(0xe1d6c8).multiplyScalar(0.63 + rng() * 0.36) : tone;
      for (let j = 0; j < 8; j++) {
        const [a, b] = shape[j],
          [c, e] = shape[(j + 1) % 8];
        const len = Math.hypot(c - a, e - b);
        const map = tiles[style].slice();
        if (style >= 3 ? otherShop : variant) {
          map[0] += 1;
          if (style === 4) {
            map[1] = 0.182;
            map[3] = 0.147;
          }
          if (style === 5) {
            map[1] = 0.004;
            map[3] = 0.17;
          }
        }
        if (j % 2) map[2] *= Math.min(0.3, len / 18);
        const repeats = Math.max(1, Math.round(len / (style >= 3 ? 14 : 18)));
        const floors = style >= 3 ? 1 : height / [17, 21, 16][style];
        this.walls.quad(
          world(c + dx, bottom, e + dz),
          world(a + dx, bottom, b + dz),
          world(a + dx, bottom + height, b + dz),
          world(c + dx, bottom + height, e + dz),
          repeats,
          floors,
          tint,
          map,
        );
      }
    };
    const base = Math.min(h * 0.42, 4.85);
    const shop = industrial && rng() < 0.85 ? 4 : 3 + Math.floor(rng() * 3);
    prism(-0.45, base + 0.45, w, d, shop);
    vol(0, base, 0, w + 0.78, 0.42, d + 0.78, dark);
    vol(0, 0.12, 0, w + 0.28, 0.36, d + 0.28, stone);
    const awning = shop === 3 ? 0x174141 : shop === 5 ? 0x34252a : 0x172332;
    const bays = Math.max(1, Math.round(w / 14));
    for (let i = 0; i < bays; i++) {
      const x0 = ((i + 0.5) / bays - 0.5) * w;
      vol(x0, base - 0.56, d * 0.5 + 0.67, w / bays - 0.36, 0.27, 1.86, awning);
      vol(
        x0,
        base - 0.71,
        d * 0.5 + 1.42,
        w / bays - 0.65,
        0.052,
        0.13,
        otherShop && shop === 5 ? 0x4cbcff : otherShop && shop === 3 ? 0xff2a2a : 0xffca84,
        3.3,
      );
      vol(x0 - w / bays / 2 + 0.49, base * 0.5, d * 0.5, 0.46, base, 0.57, stone);
    }
    const tower = h > 45;
    const height = tower ? Math.min(22, h * 0.31) : h - base;
    prism(base, height, w - 0.26, d - 0.26, type);
    const top = base + height;
    vol(0, top, 0, w + 0.78, 0.61, d + 0.7, stone);
    vol(0, top - 0.56, 0, w + 0.24, 0.24, d + 0.26, dark);
    if (type === 0 || type === 2) {
      for (const side of [-1, 1])
        vol((w / 2 - 1) * side, base + height / 2, d / 2, 0.49, height, 0.65, stone);
      if (type === 0 && rng() < 0.65) {
        for (let b = base + 3.35; b < top - 1; b += 3.38) {
          vol(0, b, d / 2 + 0.54, w * 0.4, 0.11, 1.3, dark);
          vol(0, b + 0.94, d / 2 + 1.14, w * 0.4, 0.08, 0.07, dark);
          for (let i = -2; i <= 2; i++) vol(w * i * 0.096, b + 0.45, d / 2 + 1.14, 0.065, 0.95, 0.07, dark);
        }
      }
    }
    let tw = w,
      td = d;
    if (tower) {
      tw = w * (0.61 + rng() * 0.24);
      td = d * 0.77;
      const cap = h - top,
        setback = rng() > 0.52;
      const main = cap * (setback ? 0.74 : 1);
      prism(top, main, tw, td, type);
      if (type === 1) {
        for (let k = -1; k <= 1; k++) vol(tw * k * 0.33, top + main / 2, td / 2, 0.38, main, 0.72, 0x344658);
        for (let off = 21; off < main; off += 21) vol(0, top + off, 0, tw + 0.32, 0.42, td + 0.32, dark);
      } else {
        for (const side of [-1, 1]) vol(side * tw * 0.36, top + main * 0.5, td * 0.5, 0.7, main, 0.56, stone);
      }
      vol(0, top + main, 0, tw + 0.5, 0.7, td + 0.5, stone);
      if (setback) {
        tw *= 0.74;
        td *= 0.8;
        prism(top + main, cap - main, tw, td, type);
      }
      if (rng() < 0.38)
        vol(0, h - 0.48, td * 0.5, tw * 0.84, 0.23, 0.24, type === 1 ? 0x86cbff : 0xffbd74, 4);
    }
    vol(0, h, 0, tw + 0.24, 0.52, td + 0.24, dark);
    vol(0, h + 1.34, 0, tw * 0.44, 2.6, td * 0.57, stone);
    vol(tw * 0.28, h + 0.88, td * 0.2, tw * 0.15, 1.72, td * 0.22, dark);
    if (tower && rng() < 0.42) {
      vol(0, h + 8, 0, 0.29, 14, 0.29, dark);
      vol(0, h + 15, 0, 0.47, 0.55, 0.47, 0xff3311, 6);
    }
  }
  mount(parent: THREE.Object3D, mat: THREE.Material) {
    const walls = this.walls.build(mat, 'Architecture');
    walls.castShadow = true;
    parent.add(walls, this.trim.build(), this.lights.build(true));
  }
}
