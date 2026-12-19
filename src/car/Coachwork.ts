import { MathUtils } from 'three';
import { Mesher, Role, type HalfProfile, type Section } from './Mesher';
import { HALF_BASE } from './Suspension';
import type { CarSpec } from './CarSpecs';
import type { Look } from './Custom';

type Point = [number, number, number];
type Style = CarSpec['style'];
// Coordinates in metres. The waist, cabin and shoulder curves are independent
// of the physics hardpoints shared by the six chassis.
export const shapes = {
  coupe: {
    len: 4.6,
    hw: 0.97,
    deck: 0.987,
    roof: 1.326,
    aft: -1.62,
    front: 1.01,
    crown: [-0.8, 0.045],
    cabin: 0.836,
    inset: 0.145,
    hip: 0.061,
    nose: 0.616,
    scallop: 0.021,
  },
  gt: {
    len: 4.44,
    hw: 0.971,
    deck: 0.918,
    roof: 1.309,
    aft: -2.01,
    front: 1.15,
    crown: [-0.53, 0.07],
    cabin: 0.84,
    inset: 0.192,
    hip: 0.086,
    nose: 0.55,
    scallop: 0.039,
  },
  wedge: {
    len: 4.75,
    hw: 0.99,
    deck: 0.943,
    roof: 1.113,
    aft: -1.86,
    front: 1.57,
    crown: [-0.54, 0.32],
    cabin: 0.844,
    inset: 0.202,
    hip: 0.088,
    nose: 0.47,
    scallop: 0.084,
  },
  slick: {
    len: 4.58,
    hw: 0.965,
    deck: 0.865,
    roof: 1.123,
    aft: -1.61,
    front: 1.42,
    crown: [-0.46, 0.37],
    cabin: 0.747,
    inset: 0.206,
    hip: 0.107,
    nose: 0.504,
    scallop: 0.103,
  },
  hyper: {
    len: 4.56,
    hw: 1.003,
    deck: 0.901,
    roof: 1.165,
    aft: -1.91,
    front: 1.35,
    crown: [-0.65, 0.195],
    cabin: 0.828,
    inset: 0.171,
    hip: 0.091,
    nose: 0.53,
    scallop: 0.057,
  },
  curvy: {
    len: 4.68,
    hw: 0.956,
    deck: 0.888,
    roof: 1.238,
    aft: -1.85,
    front: 0.746,
    crown: [-0.857, -0.155],
    cabin: 0.789,
    inset: 0.184,
    hip: 0.105,
    nose: 0.492,
    scallop: 0.059,
  },
};
const { lerp, smoothstep, clamp } = MathUtils;
const samples = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);
function line(m: Mesher, points: Point[], radius = 0.004, role: number = Role.Interior) {
  for (let i = 1; i < points.length; i++) m.addTube(points[i - 1], points[i], radius, 5, role);
}
export function coachwork(m: Mesher, style: Style, look: Look) {
  const sh = shapes[style];
  const {
      deck,
      roof,
      aft,
      front,
      cabin,
      crown: [c0, c1],
    } = sh,
    nose = sh.len / 2;
  const box = style === 'coupe',
    gt = style === 'gt',
    retro = style === 'curvy',
    sharp = style === 'wedge',
    slick = style === 'slick';
  const street = look.kit > 0,
    wide = look.kit >= 2,
    track = look.kit === 3;
  const end = (z: number) => clamp((Math.abs(z) - 1.68) / (nose - 1.68), 0, 1);
  const wheel = (z: number) => Math.abs(Math.abs(z) - HALF_BASE);
  const flare = (z: number) => Math.exp(-(wheel(z) ** 2) * 5);
  const width = (z: number) =>
    sh.hw +
    (sh.hip + (wide ? 0.048 : 0)) * (z < 0 ? 1 : 0.87) * flare(z) -
    (z > 0 ? (retro ? 0.2 : 0.143) : 0.104) * end(z) ** 2;
  const spine = (z: number) =>
    deck - (0.149 * (z / nose + 1)) / 2 - (z > 0 ? deck - 0.149 - sh.nose : 0.006) * end(z) ** 2;
  const radius = 0.381;
  const section = (z: number): HalfProfile => {
    const w = width(z),
      d = wheel(z),
      f = flare(z);
    const low = street ? 0.134 : 0.159;
    const lip = d > radius ? low : 0.345 + Math.sqrt(Math.max(0, radius * radius - d * d));
    const h = spine(z);
    const shoulder = h - (box ? 0.04 : 0.053) + (z < 0 ? 0.055 : 0.05) * f;
    const belt = Math.max(lip + 0.058, shoulder);
    const gap = belt - lip;
    const dish = sh.scallop * (1 - f) * Math.exp(-z * z * 1.6);
    const peak = (retro ? 0.096 : gt ? 0.074 : box ? 0.022 : 0.055) * f;
    const ledge = sharp ? 0.017 : 0.028;
    return [
      [0.56, lip - 0.015],
      [w - 0.044, lip - 0.01],
      [w - 0.012, lip - 0.005],
      [w, lip + 0.003],
      [w + 0.002, lip + 0.016],
      [w - 0.002, lip + 0.022],
      [w - 0.012 - dish * 0.45, lip + gap * 0.18],
      [w - 0.022 - dish, lip + gap * 0.34],
      [w - 0.018 - dish * 0.85, lip + gap * 0.47],
      [w - 0.007 - dish * 0.3, belt - Math.min(0.164, gap * 0.304)],
      [w - 0.002, belt - Math.min(0.098, gap * 0.28)],
      [w + 0.001, belt - Math.min(0.088, gap * 0.25)],
      [w + 0.004, belt - Math.min(0.067, gap * 0.21)],
      [w + 0.001, belt - Math.min(0.033, gap * 0.11)],
      [w - 0.012, belt - 0.004],
      [w - 0.031, belt + 0.012],
      [w - 0.071, belt + 0.023],
      [w - 0.137, Math.max(belt + 0.008, h + peak - 0.017)],
      [w - 0.191, h + peak - 0.006],
      [w * 0.694, h + peak * 0.63 - 0.006],
      [w * 0.59, h + 0.004],
      [w * 0.55, h + 0.007],
      [w * 0.533, h + 0.009],
      [w * 0.52, h + ledge],
      [w * 0.475, h + ledge + 0.006],
      [w * 0.26, h + ledge + 0.013],
      [0, h + ledge + 0.016],
    ];
  };
  const cuts = new Set(samples(118).map((t) => lerp(-nose, nose, t)));
  for (const axle of [-HALF_BASE, HALF_BASE]) {
    for (const u of samples(30)) cuts.add(axle + radius * Math.cos(u * Math.PI));
    for (const k of [-1, 1])
      for (const d of [-0.00001, 0.002, 0.014, 0.03]) cuts.add(axle + k * (radius + d));
  }
  const body: Section[] = [...cuts].sort((a, b) => a - b).map((z) => ({ z, profile: section(z) }));
  m.addLoft(body, Role.Paint, { capStart: 0.01, capEnd: 0.01 });
  const roofTop: Section[] = [],
    glass: Section[] = [];
  function cab(z: number) {
    const t = clamp(Math.min((z - aft) / (c0 - aft), (front - z) / (front - c1)), 0, 1);
    const rise = sharp
      ? t * (1.093 - 0.093 * t)
      : gt || retro || slick
        ? Math.sin(t * 1.515)
        : t * (1.4 - 0.4 * t);
    const h = spine(z);
    const y = lerp(h + 0.015, roof - 0.058 * (z - (c0 + c1) / 2) ** 2, rise);
    const base = cabin + (0.018 + 0.013 * (z < 0 ? 1 : 0)) * rise - 0.048 * (1 - rise);
    const w = base - sh.inset * rise;
    return { z, h, y, w, base, rise };
  }
  const ribs = samples(66).map((t) => cab(lerp(aft, front, t)));
  for (const { z, h, y, w, base, rise } of ribs) {
    glass.push({
      z,
      profile: [
        [base - 0.078, h - 0.075],
        [base, h - 0.009],
        [base + 0.002, h + 0.017],
        [lerp(base, w, 0.42) + 0.013, lerp(h, y, 0.42)],
        [w + 0.022, y - 0.048],
        [w, y - 0.016],
        [w - 0.058, y + 0.006],
        [w * 0.72, y + 0.018],
        [w * 0.48, y + 0.027],
        [0, y + 0.033],
      ],
    });
    if (rise > 0.989 || (z >= c0 && z <= c1))
      roofTop.push({
        z,
        profile: [
          [w + 0.008, y - 0.022],
          [w + 0.004, y],
          [w - 0.046, y + 0.018],
          [w * 0.71, y + 0.033],
          [w * 0.46, y + 0.044],
          [0, y + 0.048],
        ],
      });
  }
  m.addLoft(glass, Role.Glass, { capStart: 0.004, capEnd: 0.004 });
  m.addLoft(roofTop, slick ? Role.Carbon : Role.Paint, { capStart: 0.009, capEnd: 0.01 });
  for (const s of [-1, 1]) {
    // The C pillars, window surround, glass seals and door frames follow the cabin.
    m.addStrip(
      ribs.map(({ z, w, y, base, h }) => {
        const c = 1 - smoothstep(z, c0 - 0.27, c0 + 0.11);
        const x = lerp(w, base, c);
        return [
          [s * (w - 0.032), y - 0.01, z],
          [s * (w - 0.026), y + 0.012, z],
          [s * w, y + 0.004, z],
          [s * (w + 0.029), y - 0.027, z],
          [s * (x + 0.041), lerp(y - 0.056, h - 0.018, c), z],
          [s * x, lerp(y - 0.075, h - 0.038, c), z],
        ];
      }),
      slick ? Role.Carbon : Role.Paint,
    );
    const lowTrim = ribs.filter((r) => r.z > c0 - 0.31 && r.z < front - 0.02);
    m.addStrip(
      lowTrim.map(({ z, base, h }) => [
        [s * (base + 0.006), h + 0.016, z],
        [s * (base + 0.007), h + 0.032, z],
        [s * (base - 0.003), h + 0.039, z],
      ]),
      gt || retro ? Role.Chrome : Role.Carbon,
    );
    if (box || gt || retro) {
      const p = cab(c0 + 0.26);
      m.addTube(
        [s * (p.base + 0.014), p.h + 0.018, p.z - 0.105],
        [s * (p.w + 0.008), p.y - 0.019, p.z],
        box ? 0.023 : 0.014,
        7,
        Role.Carbon,
      );
    }
    // Return the inside edges of the arches into the dark wheel liners.
    for (const z0 of [-HALF_BASE, HALF_BASE]) {
      const arc = (a: number, r: number, x: number): Point => {
        const z = z0 + r * Math.cos(a);
        return [s * (width(z) + x), 0.345 + r * Math.sin(a), z];
      };
      m.addStrip(
        samples(40).map((t) => [arc(t * Math.PI, 0.374, -0.006), arc(t * Math.PI, 0.375, -0.31)]),
        Role.Interior,
      );
      if (wide) {
        m.addStrip(
          samples(40).map((t) => {
            const a = t * Math.PI,
              rr = 0.048 - 0.023 * Math.sin(a);
            return [
              arc(a, 0.378, -0.013),
              arc(a, 0.381, 0.021),
              arc(a, 0.387, 0.026),
              arc(a, 0.396, 0.026),
              arc(a, 0.384 + rr, 0.004),
              arc(a, 0.393 + rr, -0.009),
            ];
          }),
          track ? Role.Carbon : Role.Paint,
        );
        if (!track)
          for (let j = 0; j <= 8; j++) {
            const a = ((j + 0.25) / 8.5) * Math.PI;
            m.addTube(arc(a, 0.391, 0.023), arc(a, 0.391, 0.03), 0.006, 6, Role.Carbon);
          }
      }
    }
    // Sample the actual fender cross-section to seat the shut lines on the paint.
    function side(z: number, y: number, off = 0.001): Point {
      const p = section(z);
      for (let i = 4; i <= 16; i++) {
        const [x0, h0] = p[i - 1],
          [x1, h1] = p[i];
        if (y <= h1) return [s * (lerp(x0, x1, clamp((y - h0) / (h1 - h0), 0, 1)) + off), y, z];
      }
      return [s * (p[16][0] + off), p[16][1], z];
    }
    const hinge = retro ? 0.583 : box ? 0.745 : 0.854;
    const edge = sharp || slick ? -0.4 : -0.744;
    for (const [z, shift] of [
      [edge, 0.123],
      [hinge, -0.064],
    ]) {
      const y0 = spine(z) - 0.032;
      line(
        m,
        samples(17).map((t) => side(z + shift * t ** 4, lerp(y0, 0.229, t))),
        0.004,
      );
    }
    line(
      m,
      samples(30).map((t) => side(lerp(edge + 0.123, hinge - 0.064, t), 0.229)),
      0.003,
    );
    const handleZ = edge + 0.128,
      height = spine(handleZ) - 0.116;
    m.addTube(
      side(handleZ, height, 0.006),
      side(handleZ + 0.166, height - 0.004, 0.009),
      0.016,
      8,
      Role.Interior,
      0.011,
    );
    m.addTube(
      side(handleZ + 0.014, height + 0.006, 0.018),
      side(handleZ + 0.155, height + 0.003, 0.019),
      0.009,
      8,
      gt || retro ? Role.Chrome : Role.Paint,
    );
    // Painted rocker and carbon extension follow the pinched waist.
    m.addStrip(
      samples(36).map((t) => {
        const z = lerp(-0.963, 0.963, t),
          w = width(z),
          kick = (1 - t) ** 5 * (track ? 0.212 : street ? 0.099 : 0.047);
        return [
          [s * (w - 0.05), 0.191 + kick, z],
          [s * (w + 0.004), 0.166 + kick, z],
          [s * (w + 0.01), 0.146, z],
          [s * w, 0.119, z],
          [s * (w - 0.18), 0.121, z],
        ];
      }),
      slick || track ? Role.Carbon : Role.Paint,
    );
    if (street || sharp || slick)
      m.addStrip(
        samples(34).map((t) => {
          const z = lerp(-0.956, 0.956, t),
            w = width(z) + (track ? 0.106 : wide ? 0.075 : 0.049);
          return [
            [s * (w - 0.125), 0.119, z],
            [s * w, 0.128 + 0.055 * (1 - t) ** 9, z],
            [s * w, 0.094, z],
            [s * (w - 0.18), 0.094, z],
          ];
        }),
        Role.Carbon,
      );
    if (sharp || slick || style === 'hyper') {
      // Scooped intakes set into the haunches of the mid-engined cars.
      const path = samples(24).map((t) => {
        const z = lerp(-0.944, sharp ? 0.189 : slick ? 0.394 : -0.048, t);
        const top = sharp ? 0.796 - 0.481 * t : slick ? 0.726 - 0.437 * t * t : 0.794 - 0.476 * t ** 2.3;
        const bottom = sharp
          ? 0.285 + 0.03 * t
          : slick
            ? 0.286 + 0.026 * t
            : 0.286 + 0.016 * t + 0.01 * Math.sin(t * Math.PI);
        return { z, top, bottom };
      });
      m.addStrip(
        path.map(({ z, top, bottom }) => samples(9).map((u) => side(z, lerp(bottom, top, u), 0.018))),
        Role.Interior,
      );
      m.addStrip(
        path.map(({ z, top }) => [
          side(z, top, 0.015),
          side(z, top + 0.018, 0.043),
          side(z, top + 0.048, 0.029),
          side(z, top + 0.074, -0.016),
        ]),
        slick ? Role.Carbon : Role.Paint,
      );
      if (style === 'hyper') {
        line(
          m,
          path.map(({ z, bottom }) => side(z, bottom, 0.03)),
          0.013,
          Role.Chrome,
        );
        for (let i = 0; i < 5; i++)
          line(
            m,
            samples(14).map((t) => side(-0.864 + i * 0.072 + 0.056 * t * t, 0.32 + 0.365 * t, 0.033)),
            0.009,
            Role.Carbon,
          );
      }
      if (slick || sharp)
        for (let i = 0; i < 3; i++)
          line(
            m,
            samples(10).map((t) => side(-0.87 + 0.09 * i + t * 0.11, 0.31 + t * (0.325 - 0.05 * i), 0.031)),
            0.011,
            Role.Carbon,
          );
    } else if (retro || gt || track) {
      for (let i = 0; i < (retro ? 4 : 2); i++) {
        const z = 0.88 - 0.056 * i;
        line(
          m,
          samples(7).map((t) => side(z - 0.06 * t, 0.591 + t * 0.145, 0.006)),
          0.014,
          Role.Interior,
        );
      }
    }
    // Body-coloured mirror cap and a recessed reflective face.
    const mz = hinge - 0.094,
      my = spine(mz) + 0.091;
    m.addTube(
      [s * (cabin - 0.036), my - 0.044, mz + 0.053],
      [s * 1.014, my + 0.018, mz],
      0.022,
      8,
      Role.Carbon,
    );
    const shell = samples(22).map((t) => {
      const a = t * 2 * Math.PI;
      return [
        [s * 1.037, my + 0.029, mz - 0.033],
        [s * (1.037 + 0.101 * Math.cos(a)), my + 0.029 + 0.043 * Math.sin(a), mz - 0.045],
        [s * (1.037 + 0.117 * Math.cos(a)), my + 0.031 + 0.057 * Math.sin(a), mz - 0.041],
        [s * (1.037 + 0.12 * Math.cos(a)), my + 0.032 + 0.063 * Math.sin(a), mz - 0.022],
        [s * (1.037 + 0.098 * Math.cos(a)), my + 0.037 + 0.05 * Math.sin(a), mz + 0.043],
        [s * 1.037, my + 0.034, mz + 0.073],
      ] as Point[];
    });
    m.addStrip(
      shell.map((r) => r.slice(0, 2)),
      Role.Chrome,
    );
    m.addStrip(
      shell.map((r) => r.slice(1, 4)),
      Role.Carbon,
    );
    m.addStrip(
      shell.map((r) => r.slice(3)),
      track ? Role.Carbon : Role.Paint,
    );
    const hood = (z: number, u: number, offset = 0): Point => {
      const p = section(z);
      const x = width(z) * u;
      for (let i = 18; i < p.length; i++) {
        const [a, b] = p[i - 1],
          [c, d] = p[i];
        if (x >= c) return [s * x, lerp(b, d, (a - x) / (a - c)) + offset, z];
      }
      return [s * x, spine(z) + offset, z];
    };
    line(
      m,
      samples(28).map((t) => hood(lerp(front - 0.01, nose - 0.062, t), lerp(0.662, 0.384, t), 0.002)),
      0.0037,
    );
    if (track || box || slick || sharp) {
      const frontZ = track || box ? 1.89 : 2.035;
      const u = box ? 0.265 : 0.247;
      m.addStrip(
        samples(14).map((t) => {
          const z = frontZ - t * (slick ? 0.46 : 0.385),
            w = 0.12 - 0.059 * t;
          return [hood(z, u - w, 0.006), hood(z, u, 0.007), hood(z, u + w, 0.006)];
        }),
        Role.Interior,
      );
      for (let i = 0; i < 6; i++) {
        const z = frontZ - 0.037 - i * 0.054,
          w = 0.105 - 0.008 * i;
        m.addTube(hood(z, u - w, 0.012), hood(z, u + w, 0.012), 0.009, 6, Role.Carbon);
      }
    }
  }
  if (slick || sharp) {
    for (let j = 0; j < 6; j++) {
      const z = aft + 0.164 + j * 0.125;
      const { y, w } = cab(z);
      m.addPanel(
        [
          [-w + 0.07, y + 0.01, z],
          [0, y + 0.052, z],
          [w - 0.07, y + 0.01, z],
          [w - 0.07, y + 0.038, z + 0.083],
          [0, y + 0.088, z + 0.083],
          [-w + 0.07, y + 0.038, z + 0.083],
        ],
        Role.Carbon,
        0.017,
      );
    }
  }
  return width;
}
