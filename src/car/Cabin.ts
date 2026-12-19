import { type CarSpec } from './CarSpecs';
import { shapes } from './Coachwork';
import { Mesher, Role } from './Mesher';

// Cockpit above the belt line. The opaque dash and parcel shelf cover the
// interior of the body shell without opening up the underside of the car.
export function cabin(m: Mesher, style: CarSpec['style']) {
  const { front, aft, deck, crown, roof, cabin } = shapes[style];
  const z0 = (crown[0] + crown[1]) / 2 - 0.197;
  const height = (z: number) => deck - 0.074 - z * 0.032 + 0.052;
  const h = roof - 0.042;
  const width = cabin - 0.07;
  m.addStrip(
    Array.from({ length: 31 }, (_, i) => {
      const z = aft + ((front - aft) * i) / 30,
        y = height(z);
      return [
        [-width - 0.03, y - 0.034, z],
        [-width * 0.7, y + 0.002, z],
        [0, y + 0.007, z],
        [width * 0.7, y + 0.002, z],
        [width + 0.03, y - 0.034, z],
      ];
    }),
    Role.Interior,
  );
  for (const s of [-1, 1]) {
    const cx = s * 0.337;
    const cushion = (bottom: number, top: number, radius: number, depth: number) => {
      m.addStrip(
        Array.from({ length: 21 }, (_, i) => {
          const a = (i / 10) * Math.PI;
          const x = radius * Math.cos(a);
          const z = depth * Math.sin(a);
          return [
            [cx + x * 0.66, bottom, z0 + z * 0.65 + 0.067],
            [cx + x, bottom + 0.027, z0 + z + 0.057],
            [cx + x, top - 0.047, z0 + z],
            [cx + x * 0.835, top - 0.009, z0 + z * 0.86],
            [cx + x * 0.697, top, z0 + z * 0.551],
            [cx, top, z0],
          ];
        }),
        Role.Carbon,
      );
    };
    cushion(height(z0) - 0.066, h - 0.126, 0.236, 0.094);
    cushion(h - 0.156, h, 0.128, 0.081);
    m.addTube(
      [cx - 0.105, h - 0.064, z0 + 0.058],
      [cx + 0.105, h - 0.064, z0 + 0.058],
      0.007,
      6,
      Role.Interior,
    );
    m.addTube(
      [cx - 0.068, h - 0.061, z0 + 0.068],
      [cx + 0.068, h - 0.061, z0 + 0.068],
      0.004,
      6,
      Role.Chrome,
    );
    for (const b of [-1, 1]) {
      m.addTube(
        [cx + 0.162 * b, h - 0.173, z0 + 0.111],
        [cx + 0.114 * b, height(z0) - 0.016, z0 + 0.177],
        0.026,
        8,
        Role.Interior,
      );
    }
  }
  const dash = crown[1] + 0.264;
  const center = height(dash) - 0.033;
  m.addTube([-0.67, center, dash + 0.076], [0.67, center, dash + 0.076], 0.064, 14, Role.Interior);
  m.addStrip(
    Array.from({ length: 31 }, (_, i) => {
      const a = (i / 15) * Math.PI,
        dx = Math.cos(a),
        dy = Math.sin(a);
      const ring = (r: number): [number, number, number] => [
        0.338 + r * dx,
        center + r * dy,
        dash + 0.038 * dy,
      ];
      return [ring(0.174), ring(0.149)];
    }),
    Role.Carbon,
  );
  m.addTube([0.195, center + 0.02, dash], [0.478, center + 0.02, dash], 0.023, 8, Role.Interior);
  m.addTube([0, h + 0.061, crown[1]], [0, h - 0.013, crown[1] + 0.045], 0.009, 6, Role.Carbon);
  m.addPanel(
    [
      [-0.128, h - 0.048, crown[1] + 0.045],
      [0.128, h - 0.048, crown[1] + 0.045],
      [0.117, h + 0.008, crown[1] + 0.045],
      [-0.117, h + 0.008, crown[1] + 0.045],
    ],
    Role.Interior,
    0.032,
    [0, 0, 1],
  );
}
