/** The roster. Names are homages, not trademarks. */
export interface CarSpec {
  id: string;
  name: string;
  brand: string;
  desc: string;
  topSpeed: number;      // m/s
  accelMul: number;
  handlingMul: number;
  mass: number;          // kg
  drive: 'rwd' | 'awd';
  sound: 'v12' | 'v8t' | 'w16' | 'flat6' | 'i6t' | 'v10';
  base: number;          // livery base colour
  stripe: number;        // stripe/accent colour
  /** silhouette key, consumed by CarModel */
  style: 'wedge' | 'curvy' | 'hyper' | 'slick' | 'coupe' | 'gt';
  statSpeed: number;     // 0..1 for HUD bars
  statAccel: number;
  statHand: number;
  statNitro: number;
}

export const CARS: CarSpec[] = [
  {
    id: 'vs16', name: 'VS-16 Sangre', brand: 'VENTO', desc: 'Quad-turbo W16 with a long seventh gear.',
    topSpeed: 99, accelMul: 0.92, handlingMul: 0.86, mass: 1995, drive: 'awd', sound: 'w16',
    base: 0x154dc7, stripe: 0xd8dee8, style: 'hyper',
    statSpeed: 1.0, statAccel: 0.92, statHand: 0.72, statNitro: 0.8,
  },
  {
    id: 'svx', name: 'SV-X Agressa', brand: 'AVENTIS', desc: 'Naturally-aspirated V12 wedge. Scissor doors sold separately.',
    topSpeed: 93, accelMul: 0.88, handlingMul: 0.8, mass: 1720, drive: 'rwd', sound: 'v12',
    base: 0xdd1321, stripe: 0x14171c, style: 'wedge',
    statSpeed: 0.9, statAccel: 0.88, statHand: 0.78, statNitro: 0.85,
  },
  {
    id: 'f79', name: 'F79 Stallion', brand: 'SCUDERIA', desc: 'Twin-turbo berlinetta. The corner-apex scalpel.',
    topSpeed: 90, accelMul: 0.86, handlingMul: 0.94, mass: 1520, drive: 'rwd', sound: 'v8t',
    base: 0x04a897, stripe: 0x101315, style: 'curvy',
    statSpeed: 0.86, statAccel: 0.85, statHand: 0.94, statNitro: 0.8,
  },
  {
    id: 'xt', name: 'Aero-XT 765', brand: 'ARDEX', desc: 'Naturally aspirated V10 with a 9,100 RPM redline.',
    topSpeed: 91, accelMul: 0.9, handlingMul: 0.92, mass: 1390, drive: 'rwd', sound: 'v10',
    base: 0xff8a08, stripe: 0x1a1d22, style: 'slick',
    statSpeed: 0.88, statAccel: 0.9, statHand: 0.92, statNitro: 0.9,
  },
  {
    id: 'mrage', name: 'Raven GT-S', brand: 'KAZAN', desc: 'Twin-turbo straight six and a short-ratio gearbox.',
    topSpeed: 85, accelMul: 0.8, handlingMul: 0.88, mass: 1610, drive: 'rwd', sound: 'i6t',
    base: 0xa2b0c5, stripe: 0xff3614, style: 'coupe',
    statSpeed: 0.78, statAccel: 0.8, statHand: 0.86, statNitro: 0.95,
  },
  {
    id: 'krs', name: 'Kaiser RS', brand: 'TOZAI', desc: 'Turbocharged flat six and all-wheel drive.',
    topSpeed: 84, accelMul: 0.82, handlingMul: 0.9, mass: 1790, drive: 'awd', sound: 'flat6',
    base: 0x6533ac, stripe: 0xc4341f, style: 'gt',
    statSpeed: 0.76, statAccel: 0.82, statHand: 0.9, statNitro: 0.92,
  },
];

export const carById = (id: string): CarSpec => CARS.find((c) => c.id === id) ?? CARS[0];
