import { type CarSpec } from './CarSpecs';

export interface Look {
  paint: string;
  finish: number;
  kit: number;
  rim: number;
  alloy: number;
  spoiler: number;
  vinyl: number;
  ink: string;
}
export const finishes = ['Gloss', 'Metallic', 'Satin'];
export const kits = ['Factory', 'Street', 'Widebody', 'Track'];
export const rims = ['Apex 10', 'Forge 6', 'Split Y', 'Turbine', 'Mesh', 'Dish 5'];
export const alloys = ['#c1c8d3', '#424956', '#ba8953', '#faf5e9', '#171b23'];
export const spoilers = ['Delete', 'Lip', 'Ducktail', 'GT wing', 'Time attack'];
export const vinyls = ['Clean', 'Twin stripe', 'Flash', 'Heritage', 'Circuit', 'Fade'];
export const paints = [
  '#e8edf2',
  '#8e97a5',
  '#383d4a',
  '#101319',
  '#b60c22',
  '#ff4820',
  '#ffb719',
  '#83ca46',
  '#008172',
  '#06a6cd',
  '#174be6',
  '#7f3bd2',
  '#e7548c',
];
const hex = (col: number) => '#' + col.toString(16).padStart(6, '0');
export function factory(s: CarSpec): Look {
  const stock = {
    hyper: [3, 0, 1],
    wedge: [2, 1, 0],
    curvy: [4, 0, 1],
    slick: [0, 1, 4],
    coupe: [1, 1, 3],
    gt: [5, 0, 2],
  }[s.style];
  return {
    paint: hex(s.base),
    finish: 1,
    kit: 0,
    rim: stock[0],
    alloy: stock[1],
    spoiler: stock[2],
    vinyl: 0,
    ink: hex(s.stripe),
  };
}
const cache = new Map<string, Look>();
const key = (id: string) => 'apex.custom.1.' + id;
export function currentLook(s: CarSpec): Look {
  const cached = cache.get(s.id);
  if (cached) return { ...cached };
  const v = factory(s);
  try {
    const data = JSON.parse(localStorage.getItem(key(s.id)) || '{}');
    for (const name of ['paint', 'ink'] as const)
      if (typeof data[name] === 'string' && /^#[a-f0-9]{6}$/i.test(data[name])) v[name] = data[name];
    const sets = { finish: finishes, kit: kits, rim: rims, alloy: alloys, spoiler: spoilers, vinyl: vinyls };
    for (const k of Object.keys(sets) as (keyof typeof sets)[]) {
      if (Number.isInteger(data[k]) && data[k] >= 0 && data[k] < sets[k].length) v[k] = data[k];
    }
  } catch {}
  return v;
}
export function saveLook(s: CarSpec, v: Look) {
  cache.set(s.id, { ...v });
  try {
    localStorage.setItem(key(s.id), JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}
