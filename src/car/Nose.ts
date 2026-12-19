import { Mesher, Role } from './Mesher';
import { shapes } from './Coachwork';
import type { CarSpec } from './CarSpecs';
import type { Look } from './Custom';

type Point = [number, number, number];
const range = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);
export function noseAssembly(m: Mesher, style: CarSpec['style'], look: Look) {
  const sh = shapes[style],
    nose = sh.len / 2;
  const box = style === 'coupe',
    retro = style === 'curvy',
    gt = style === 'gt',
    slick = style === 'slick',
    hyper = style === 'hyper',
    wedge = style === 'wedge';
  const track = look.kit === 3,
    street = look.kit > 0;
  const carbon = Role.Carbon;
  const hw = sh.hw - 0.016;
  const lip = street ? (track ? 0.138 : 0.084) : 0.033;
  const corners = range(78).map((t) => {
    const a = Math.PI * (t - 0.5),
      u = Math.sin(a),
      wrap = u ** 6;
    const z = nose + 0.14 - 0.054 * u * u - (nose - 1.68) * (1 - Math.cos(a)) ** 2.85;
    return { x: hw * u * (1 - 0.028 * u ** 18), z, wrap };
  });
  const chin = sh.nose - 0.027;
  m.addStrip(
    corners.map(({ x, z, wrap }) => {
      const h = chin + wrap * (0.608 - chin);
      return [
        [x * 0.88, 0.147, z - 0.152],
        [x, 0.135, z - 0.01],
        [x, 0.167, z + 0.005],
        [x, 0.193, z + 0.003],
        [x * 0.997, 0.231, z - 0.011],
        [x * 0.993, h - 0.064, z - 0.009],
        [x * 0.992, h - 0.035, z - 0.002],
        [x * 0.977, h - 0.014, z - 0.008],
        [x * 0.948, h + 0.003, z - 0.029],
        [x * 0.923, h + 0.026, z - 0.062],
        [x * 0.907, h + 0.053, z - 0.112],
        [x * 0.89, h + 0.086, z - 0.18],
      ];
    }),
    Role.Paint,
  );
  m.addStrip(
    corners.map(({ x, z, wrap }) => {
      const w = x * (track ? 1.093 : street ? 1.045 : 1.015);
      return [
        [x * 0.88, 0.101, z - 0.175],
        [w, 0.1, z + lip],
        [w, 0.122, z + lip],
        [w * 0.996, 0.134, z + lip * 0.86],
        [x * 0.974, 0.156, z - 0.06],
      ];
    }),
    carbon,
  );
  // Recessed grille openings with a bevelled surround. Map their faces onto
  // the curve of the bumper so the outer ducts tuck into the fenders.
  const apron = (x: number, y: number, dz = 0): Point => [
    x,
    y,
    nose + 0.159 - 0.054 * (x / hw) ** 2 - (nose - 1.68) * (1 - Math.sqrt(1 - (x / hw) ** 2)) ** 2.85 + dz,
  ];
  const inlet = (verts: number[][], chrome = false) => {
    const cx = verts.reduce((v, p) => v + p[0], 0) / verts.length;
    const cy = verts.reduce((v, p) => v + p[1], 0) / verts.length;
    const loop = [...verts, verts[0]];
    const edge = verts.flatMap(([x, y], i) => {
      const [xx, yy] = loop[i + 1];
      const n = 1 + Math.floor(Math.hypot(xx - x, yy - y) * 11);
      return range(n)
        .slice(0, n)
        .map((t) => [x + (xx - x) * t, y + (yy - y) * t]);
    });
    edge.push(edge[0]);
    const rows = edge.map(([x, y]) => [
      apron(x, y, -0.081),
      apron(x, y, 0.001),
      apron(x * 0.975 + cx * 0.025, y * 0.955 + cy * 0.045, 0.006),
      ...range(5)
        .map((t) => apron(cx + (x - cx) * 0.941 * t, cy + (y - cy) * 0.874 * t, -0.005))
        .reverse(),
    ]);
    m.addStrip(
      rows.map((row) => row.slice(0, 3)),
      chrome ? Role.Chrome : Role.Paint,
    );
    m.addStrip(
      rows.map((row) => row.slice(2)),
      Role.Interior,
    );
  };
  const centre = hyper ? 0.247 : retro ? 0.57 : gt ? 0.494 : box ? 0.43 : wedge ? 0.303 : 0.376;
  const top = hyper ? 0.541 : gt ? 0.458 : retro ? 0.412 : box ? 0.411 : wedge ? 0.32 : 0.354;
  const low = hyper ? 0.172 : 0.193;
  const upper = hyper ? 0.78 : gt ? 0.94 : retro ? 0.89 : wedge ? 1.13 : 0.865;
  const points = range(14).map((t) => {
    const a = Math.PI * 2 * t;
    return [
      Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** (hyper ? 0.83 : 0.42),
      Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** (hyper ? 0.83 : 0.42),
    ];
  });
  if (hyper || retro)
    inlet(
      points.map(([u, v]) => [u * centre, (low + top + v * (top - low)) / 2]),
      true,
    );
  else
    inlet(
      [
        [-centre + 0.043, low],
        [centre - 0.043, low],
        [centre, low + 0.04],
        [centre * upper, top - 0.03],
        [centre * upper - 0.033, top],
        [-centre * upper + 0.033, top],
        [-centre * upper, top - 0.03],
        [-centre, low + 0.04],
      ],
      gt,
    );
  const bars = hyper ? 11 : Math.round((top - low) * 29);
  for (let i = 1; i < bars; i++) {
    const t = i / bars,
      y = low + t * (top - low);
    const w = (centre - 0.027) * (hyper || retro ? Math.sqrt(1 - (2 * t - 1) ** 2) : 1 + (upper - 1) * t);
    for (let k = -2; k < 2; k++)
      m.addTube(apron((w * k) / 2, y, 0.003), apron((w * (k + 1)) / 2, y, 0.003), 0.0045, 5, carbon);
  }
  if (box) {
    inlet([
      [-0.31, 0.479],
      [0.31, 0.479],
      [0.347, 0.592],
      [-0.347, 0.592],
    ]);
    for (const y of [0.501, 0.532, 0.564])
      for (const s of [-1, 1]) m.addTube(apron(0, y, 0.002), apron(0.296 * s, y, 0.002), 0.005, 5, carbon);
  }
  const badge = box ? 0.538 : hyper ? 0.497 : top + 0.044;
  m.addPanel(
    [apron(-0.039, badge + 0.02, 0.008), apron(0.039, badge + 0.02, 0.008), apron(0, badge - 0.031, 0.008)],
    Role.Chrome,
    0.01,
    [0, 0, 1],
  );
  for (const s of [-1, 1]) {
    const side = (arr: number[][]) => inlet(arr.map(([x, y]) => [x * s, y]));
    if (box || gt)
      side([
        [0.528, 0.203],
        [0.793, 0.202],
        [0.841, 0.247],
        [0.839, 0.41],
        [0.598, 0.411],
        [0.535, 0.36],
      ]);
    else if (retro)
      side([
        [0.645, 0.217],
        [0.776, 0.225],
        [0.829, 0.296],
        [0.827, 0.375],
        [0.668, 0.345],
      ]);
    else if (hyper)
      side([
        [0.317, 0.197],
        [0.814, 0.188],
        [0.863, 0.354],
        [0.738, 0.438],
        [0.317, 0.403],
      ]);
    else if (wedge)
      side([
        [0.365, 0.196],
        [0.771, 0.17],
        [0.875, 0.394],
        [0.784, 0.417],
        [0.398, 0.29],
      ]);
    else
      side([
        [0.449, 0.197],
        [0.766, 0.183],
        [0.864, 0.297],
        [0.818, 0.425],
        [0.667, 0.391],
        [0.413, 0.305],
      ]);
    for (let i = 0; i < (retro ? 2 : 4); i++) {
      const y = 0.237 + i * 0.04;
      const x = box || gt ? 0.57 : retro ? 0.69 : hyper ? 0.359 : 0.474 + i * 0.085;
      for (const t of [0, 0.25, 0.5, 0.75]) {
        const end = 0.786 - x;
        m.addTube(
          apron(s * (x + t * end), y, 0.003),
          apron(s * (x + (t + 0.25) * end), y, 0.003),
          0.006,
          6,
          carbon,
        );
      }
    }
    if (gt || box) {
      m.addTube(apron(0.628 * s, 0.303, 0.006), apron(0.628 * s, 0.303, 0.019), 0.048, 20, Role.Chrome);
      m.addTube(apron(0.628 * s, 0.303, 0.02), apron(0.628 * s, 0.303, 0.023), 0.036, 20, Role.Glass);
    }
    if (track || look.kit === 2) {
      for (let i = 0; i < (track ? 2 : 1); i++) {
        const y = 0.207 + 0.121 * i;
        m.addPanel(
          [
            [s * 0.796, y, nose + 0.079],
            [s * 0.897, y, nose + 0.101],
            [s * 1.077, y + 0.093, nose - 0.183],
            [s * 0.916, y + 0.086, nose - 0.21],
          ],
          carbon,
          0.018,
        );
      }
      if (track)
        m.addTube([s * 0.436, 0.154, nose + 0.133], [s * 0.566, 0.122, nose + 0.242], 0.009, 6, Role.Chrome);
    }
    // Each marque has its own lens profile and daytime running light.
    if (retro || gt) {
      const center = retro ? 0.647 : 0.671;
      const oval = (a: number, r: number, dz: number): Point => {
        const y = Math.sin(a) * r;
        return [
          s * (center + (retro ? 0.143 : 0.158) * r * Math.cos(a) + 0.027 * y),
          chin + 0.081 + 0.102 * y,
          nose + 0.004 - (retro ? 0.094 : 0.09) * y - 0.037 * r * Math.cos(a) + dz,
        ];
      };
      const loop = (r1: number, r2: number, dz: number, role: number) =>
        m.addStrip(
          range(40).map((t) => [oval(t * Math.PI * 2, r1, dz), oval(t * Math.PI * 2, r2, dz + 0.003)]),
          role,
        );
      m.addStrip(
        range(40).map((t) => [
          oval(t * 2 * Math.PI, 1.17, -0.198),
          oval(t * 2 * Math.PI, 1.01, 0),
          oval(t * 2 * Math.PI, 0.95, 0.008),
        ]),
        Role.Paint,
      );
      loop(0.96, 0, 0.008, Role.Interior);
      loop(0.876, 0.756, 0.015, Role.Head);
      loop(0.596, 0.524, 0.018, Role.Chrome);
      loop(0.474, 0, 0.022, Role.Interior);
      if (gt) {
        for (const x of [-1, 1])
          for (const y of [-1, 1]) {
            const p = oval(Math.atan2(y, x), 0.375, 0.028);
            m.addTube(p, [p[0], p[1] + 0.012, p[2] + 0.012], 0.019, 12, Role.Head);
          }
      } else loop(0.344, 0, 0.029, Role.Head);
    } else {
      const lamp = (t: number, u: number, dz = 0): Point => {
        const x = box
          ? 0.36 + 0.53 * t
          : wedge
            ? 0.411 + 0.52 * t
            : hyper
              ? 0.314 + 0.592 * t
              : 0.53 + 0.387 * t;
        const height = box ? 0.123 : hyper ? 0.091 : wedge ? 0.082 : 0.138;
        const y = box
          ? 0.481 + 0.064 * t
          : hyper
            ? 0.492 + 0.057 * t * t
            : wedge
              ? 0.446 + 0.184 * t ** 1.6
              : 0.465 + 0.172 * t ** 1.5;
        const z = box
          ? 0.153 - 0.077 * t ** 2 - 0.177 * t ** 7
          : hyper
            ? 0.157 - 0.061 * t - 0.166 * t ** 7
            : 0.161 - 0.161 * t - 0.23 * t ** 3;
        return [
          s * x,
          y + u * height * (1 - 0.41 * t ** 4),
          nose + z + dz - u * (box ? 0.053 : hyper ? 0.044 : 0.094),
        ];
      };
      const lens = range(29);
      m.addStrip(
        lens.map((t) => [lamp(t, -0.033, -0.159), lamp(t, -0.03)]),
        Role.Paint,
      );
      m.addStrip(
        lens.map((t) => [
          lamp(t, -0.03),
          lamp(t, 0.045, 0.005),
          lamp(t, 1, 0.003),
          lamp(t, 1.07, -0.007),
          lamp(t, 1.087, -0.032),
        ]),
        Role.Interior,
      );
      m.addStrip(
        lens.map((t) => [lamp(t, 1.087, -0.032), lamp(t, 1.092, -0.045), lamp(t, 1.107, -0.159)]),
        Role.Paint,
      );
      for (const t of [0, 1]) {
        m.addPanel(
          [lamp(t, -0.03), lamp(t, 1.07, -0.007), lamp(t, 1.107, -0.159), lamp(t, -0.033, -0.159)],
          Role.Carbon,
          0.003,
          [s, 0, 0],
        );
      }
      const led = (lo: number, hi: number, start: number, end: number) =>
        m.addStrip(
          lens.map((t) => {
            const x = lo + (hi - lo) * t,
              y = start + (end - start) * t;
            return [lamp(x, y, 0.012), lamp(x, y + 0.119, 0.012)];
          }),
          Role.Head,
        );
      if (hyper) {
        led(0.04, 0.97, 0.062, 0.088);
        for (let j = 0; j < 4; j++) led(0.099 + j * 0.192, 0.205 + j * 0.192, 0.536, 0.55);
      } else if (wedge) {
        led(0.041, 0.96, 0.162, 0.086);
        led(0.298, 0.78, 0.174, 0.791);
        led(0.431, 0.91, 0.179, 0.796);
      } else if (slick) {
        led(0.031, 0.969, 0.076, 0.091);
        led(0.052, 0.86, 0.164, 0.926);
      } else led(0.04, 0.955, 0.796, 0.762);
      if (!hyper)
        for (const t of box ? [0.19, 0.48, 0.721] : slick ? [0.281] : [0.174]) {
          const p = lamp(t, 0.441, 0.011),
            r = box ? 0.045 : wedge ? 0.03 : 0.04;
          const axis = (d: number): Point => [p[0] + s * d * 0.14, p[1] + d * 0.39, p[2] + d];
          m.addTube(axis(-0.005), axis(0.007), r, 22, Role.Chrome);
          m.addTube(axis(0.008), axis(0.012), r * 0.8, 20, Role.Interior);
          m.addTube(axis(0.013), axis(0.015), r * 0.619, 20, Role.Head);
        }
    }
  }
}
