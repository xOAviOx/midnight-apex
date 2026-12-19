import { clamp } from '../types';

/**
 * Per-wheel tyre force model: slip-angle curve with a load-sensitivity
 * factor, combined through a friction circle. Real forces with arcade guard
 * rails layered on top by the vehicle, never in here.
 */

export interface TyreConfig {
  peakSlip: number;
  slideSlip: number;
  peakMu: number;
  slideMu: number;
  longMu: number;
  loadSensitivity: number;
  nominalLoad: number;
}

export const FRONT_TYRE: TyreConfig = {
  peakSlip: 0.10, slideSlip: 0.52, peakMu: 2.02, slideMu: 1.42,
  longMu: 1.68, loadSensitivity: 0.26, nominalLoad: 8200,
};

export const REAR_TYRE: TyreConfig = {
  peakSlip: 0.12, slideSlip: 0.58, peakMu: 2.16, slideMu: 1.48,
  longMu: 1.84, loadSensitivity: 0.24, nominalLoad: 8200,
};

export function lateralMu(slip: number, cfg: TyreConfig): number {
  const s = Math.abs(slip);
  if (s <= cfg.peakSlip) {
    return cfg.peakMu * Math.sin((Math.PI * 0.5 * s) / Math.max(1e-4, cfg.peakSlip));
  }
  const k = Math.min(1, (s - cfg.peakSlip) / Math.max(1e-4, cfg.slideSlip - cfg.peakSlip));
  const e = k * k * (3 - 2 * k);
  return cfg.peakMu + (cfg.slideMu - cfg.peakMu) * e;
}

export function loadFactor(load: number, cfg: TyreConfig): number {
  return clamp(1 - cfg.loadSensitivity * (load / cfg.nominalLoad - 1), 0.5, 1.4);
}

export interface TyreResult { long: number; lat: number; }

export function solveTyre(vLong: number, vLat: number, load: number, gripMul: number,
  cfg: TyreConfig, driveDemand: number, dt: number, cornerMass: number): TyreResult {
  const EPS = 1e-5;
  const sa = Math.atan2(vLat, Math.max(1.6, Math.abs(vLong)));
  const capacity = load * gripMul * loadFactor(load, cfg);
  const budget = capacity * cfg.peakMu;
  const latMax = lateralMu(sa, cfg) * capacity;
  const latNeeded = (cornerMass * Math.abs(vLat)) / Math.max(dt, EPS);
  let lat = -Math.sign(vLat) * Math.min(latMax, latNeeded);
  const latCap = budget * 0.95;
  if (lat > latCap) lat = latCap;
  else if (lat < -latCap) lat = -latCap;
  const longRoom = Math.sqrt(Math.max(0, budget * budget - lat * lat));
  const longMax = Math.min(longRoom, cfg.longMu * capacity);
  let long = driveDemand;
  if (long > longMax) long = longMax;
  else if (long < -longMax) long = -longMax;
  return { long, lat };
}
