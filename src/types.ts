import type * as THREE from 'three';
import type { Settings } from './core/Settings';
import type { Bus } from './core/Bus';
import type { Input } from './core/Input';
import type { Track } from './world/Track';
import type { Race } from './game/Race';
import type { Traffic } from './game/Traffic';
import type { Police } from './game/Police';
import type { Racers } from './game/Racers';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export const RACER_COUNT = 6;
export const CHECKPOINT_COUNT = 36;
/** Reference top speed in m/s (a quick car exceeds this; slow ones fall short). */
export const BASE_TOP_SPEED = 88;

export enum Surface { Road, Kerb, Sidewalk, Dirt, Grass, OffTrack, Water }

export interface SurfaceProps {
  gripMul: number;
  dragMul: number;
  maxSpeedMul: number;
  rumble: number;
  dustColor: number;
}

export const SURFACE_PROPS: Record<number, SurfaceProps> = {
  [Surface.Road]:     { gripMul: 1.0,  dragMul: 1.0,  maxSpeedMul: 1.0,  rumble: 0.0,   dustColor: 0x8e939c },
  [Surface.Kerb]:     { gripMul: 0.94, dragMul: 1.1,  maxSpeedMul: 0.96, rumble: 0.02,  dustColor: 0xa6a7ac },
  [Surface.Sidewalk]: { gripMul: 0.82, dragMul: 1.9,  maxSpeedMul: 0.72, rumble: 0.028, dustColor: 0x9aa0a6 },
  [Surface.Dirt]:     { gripMul: 0.76, dragMul: 2.0,  maxSpeedMul: 0.7,  rumble: 0.03,  dustColor: 0x8a6f4e },
  [Surface.Grass]:    { gripMul: 0.68, dragMul: 2.4,  maxSpeedMul: 0.6,  rumble: 0.03,  dustColor: 0x5f7a45 },
  [Surface.OffTrack]: { gripMul: 0.55, dragMul: 3.4,  maxSpeedMul: 0.5,  rumble: 0.05,  dustColor: 0x7a7d84 },
  [Surface.Water]:    { gripMul: 0.42, dragMul: 4.2,  maxSpeedMul: 0.32, rumble: 0.02,  dustColor: 0xa8d2e8 },
};

export type RaceMode = 'circuit' | 'trial' | 'pursuit' | 'roam' | 'career';
export enum RaceState { Menu, Countdown, Racing, Finished, Results, Paused }

export interface GameEventMap {
  'countdown': number;
  'go': undefined;
  'lap': { lap: number; total: number; isBest: boolean };
  'finish': { place: number };
  'position': { place: number; prev: number };
  'checkpoint': undefined;
  'collide-wall': { impulse: number };
  'collide-car': { impulse: number };
  'collide-traffic': { impulse: number };
  'police-hit': { impulse: number };
  'busted': undefined;
  'nitro-start': undefined;
  'nitro-end': undefined;
  'drift-start': undefined;
  'drift-end': { duration: number; score: number };
  'land': { impact: number };
  'respawn': undefined;
  'wrong-way': undefined;
  'gear': { gear: number };
  'ui': { name: string };
}

export interface System {
  init?(ctx: Ctx): void | Promise<void>;
  update?(ctx: Ctx, dt: number): void;
  lateUpdate?(ctx: Ctx, dt: number): void;
  resize?(width: number, height: number): void;
  dispose?(): void;
}

export interface Ctx {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  time: number;
  dt: number;
  frame: number;
  width: number;
  height: number;
  settings: Settings;
  bus: Bus;
  input: Input;
  track: Track;
  district: import('./world/District').District;
  career: import('./game/Career').Career;
  race: Race;
  racers: Racers;
  traffic: Traffic;
  police: Police;
  envMap: THREE.Texture | null;
  sun: THREE.DirectionalLight | null;
  sunDirection: THREE.Vector3;
  shake(amount: number, seconds?: number): void;
  /** 0..1+, renormalised so 1 is flat out; drives the speed-line/FOV lens stack. */
  speedIntensity: number;
  /** extra FOV degrees from nitrous, consumed by the camera and the grade pass. */
  fovPunch: number;
  /** 0..1 while nitrous is flowing. */
  nitro01: number;
}

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;
export const clamp01 = (v: number): number => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
export const wrapAngle = (a: number): number => {
  a = a % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
};
export const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
export const hash1 = (n: number): number => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};
