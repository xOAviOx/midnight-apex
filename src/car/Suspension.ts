import * as THREE from 'three';
import { clamp } from '../types';
import { SURFACE_PROPS, Surface } from '../types';
import type { Track } from '../world/Track';

/**
 * Four spring-damper wheels against track probes, plus cosmetic roll/pitch
 * states that lean the attachment points (and therefore load, and therefore
 * grip) like a real chassis would.
 */

export interface WheelState {
  attach: THREE.Vector3;      // attachment point in car space
  compression: number;        // spring compression, 0 = free length
  compressionVel: number;
  grounded: boolean;
  contactPoint: THREE.Vector3;
  groundNormal: THREE.Vector3;
  surface: Surface;
  load: number;               // normal force along the car's up
  front: boolean;
  visualDrop: number;         // for the wheel mesh (positive = pushed up)
}

export const WHEEL_RADIUS = 0.345;
export const HALF_TRACK = 0.86;
export const HALF_BASE = 1.34;
export const COM_HEIGHT = 0.52;   // static CoM height above the contact patch

const _attach = new THREE.Vector3();
const _probeP = new THREE.Vector3();


export class Suspension {
  readonly wheels: WheelState[] = [];
  grade = 0;
  bank = 0;
  roll = 0;
  pitch = 0;
  private readonly stiffness: number;
  private readonly damping: number;
  private readonly restCompression: number;
  private readonly freeLength: number;
  private readonly maxCompression: number;
  private readonly maxDroop: number;
  private readonly mass: number;
  private readonly gravity: number;
  private readonly rollRate: number;

  constructor(mass: number, handlingMul: number, gravity = 13.2) {
    this.mass = mass;
    this.gravity = gravity;
    this.restCompression = 0.13 / Math.max(0.55, handlingMul);
    this.maxCompression = this.restCompression * 1.8;
    this.maxDroop = 0.16;
    this.freeLength = COM_HEIGHT + this.restCompression;
    this.stiffness = (mass * gravity) / (4 * this.restCompression);
    // slightly under-damped: lets the chassis breathe without wallowing
    this.damping = 2 * 0.5 * Math.sqrt(this.stiffness * (mass * 0.25));
    this.rollRate = 9 + handlingMul * 6;
    const corners: Array<[number, number, boolean]> = [
      [-HALF_TRACK, HALF_BASE, true],
      [HALF_TRACK, HALF_BASE, true],
      [-HALF_TRACK, -HALF_BASE, false],
      [HALF_TRACK, -HALF_BASE, false],
    ];
    for (const [x, z, front] of corners) {
      this.wheels.push({
        attach: new THREE.Vector3(x, 0, z),
        compression: this.restCompression,
        compressionVel: 0,
        grounded: true,
        contactPoint: new THREE.Vector3(x, 0, z),
        groundNormal: new THREE.Vector3(0, 1, 0),
        surface: Surface.Road,
        load: (mass * gravity) / 4,
        front,
        visualDrop: 0,
      });
    }
  }

  get airborne(): boolean {
    return !this.wheels.some((w) => w.grounded);
  }

  get staticCompression(): number {
    return this.restCompression;
  }

  /**
   * @param rollInput  lateral acceleration in g (leans the chassis)
   * @param pitchInput longitudinal acceleration in g (squats/dives)
   * @returns total spring force along the car's up axis
   */
  step(dt: number, position: THREE.Vector3,
    up: THREE.Vector3, forward: THREE.Vector3, right: THREE.Vector3,
    rollInput: number, pitchInput: number, track: Track, hintT: number): number {
    // chassis lean states, critically damped toward the accel-proportional pose
    const targetRoll = clamp(-rollInput * 0.024, -0.045, 0.045);
    const targetPitch = clamp(pitchInput * 0.021, -0.036, 0.036);
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * this.rollRate);
    this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * this.rollRate);

    const maxLoad = this.mass * 300;
    let total = 0;
    for (const w of this.wheels) {
      // attach point leans with the chassis
      // Position already denotes the centre of mass. Rotate the wheelbase with
      // the car and resolve its small pitch and roll displacements vertically.
      _attach.copy(right).multiplyScalar(w.attach.x).addScaledVector(forward, w.attach.z);
      _probeP.copy(position).add(_attach)
        .addScaledVector(up, (this.pitch + this.grade) * w.attach.z + (this.bank - this.roll) * w.attach.x);
      const pr = track.probe(_probeP, hintT);
      w.surface = pr.surface;
      w.groundNormal.copy(pr.normal);
      const springLen = _probeP.y - pr.y;
      const raw = this.freeLength - springLen;
      w.grounded = raw > -this.maxDroop * 0.4;
      const comp = clamp(raw, -this.maxDroop, this.maxCompression + 0.08);
      const vel = (comp - w.compression) / Math.max(dt, 1e-4);
      w.compression = comp;
      w.compressionVel = vel;
      w.visualDrop = clamp(comp - this.restCompression, -this.maxDroop, this.maxCompression);
      w.contactPoint.set(_probeP.x, pr.y, _probeP.z);
      if (!w.grounded) {
        w.load = 0;
        continue;
      }
      let f = this.stiffness * comp + this.damping * vel;
      if (comp > this.maxCompression) {
        const over = comp - this.maxCompression;
        f += this.stiffness * (10 * over + 140 * over * over);
      }
      const props = SURFACE_PROPS[w.surface];
      if (props.rumble > 0) {
        f *= 1 - props.rumble * 0.18;
      }
      w.load = clamp(f, 0, maxLoad);
      total += w.load;
    }

    return total;
  }

  /** Fraction of total grip available on the driven front axle (for power split). */
  frontLoadRatio(): number {
    const f = this.wheels[0].load + this.wheels[1].load;
    const r = this.wheels[2].load + this.wheels[3].load;
    return f / Math.max(1, f + r);
  }
}
