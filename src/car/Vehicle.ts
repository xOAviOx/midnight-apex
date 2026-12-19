import { onStreet, grade } from '../world/Streets';
import * as THREE from 'three';
import { clamp, clamp01, lerp, smooth, wrapAngle, SURFACE_PROPS } from '../types';
import type { Track } from '../world/Track';
import type { CarSpec } from './CarSpecs';
import { Suspension, WHEEL_RADIUS, COM_HEIGHT } from './Suspension';
import { solveTyre, FRONT_TYRE, REAR_TYRE } from './Tyre';

export const GRAVITY = 13.2;   // arcade-scaled: real gravity feels floaty at 300 km/h

export interface VehicleInput {
  steer: number;        // -1..1
  throttle: number;     // 0..1
  brake: number;        // 0..1
  handbrake: boolean;
  nitro: boolean;
}

export interface VehicleState {
  speed: number;        // signed forward speed m/s
  slipAngle: number;     // body-frame drift angle
  driftScore: number;
  driftTime: number;
  drifting: boolean;
  nitro: number;         // 0..100 tank
  nitroActive: boolean;
  gear: number;
  rpm01: number;
  offRoad: boolean;
  wrongWay: boolean;
  airTime: number;
  lastLandImpact: number;
  wheelSpin: number;     // visual radians accumulated
  steerAngle: number;
  bodyRoll: number;
  bodyPitch: number;
  impact: number;        // one-frame collision impulse for FX/audio
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _force = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();

/**
 * Full-vehicle dynamics on top of the Suspension + Tyre primitives:
 * friction-circle tyres per corner, engine power split across axles,
 * speed-sensitive steering, aero drag/downforce, handbrake drifts, nitrous,
 * and just enough arcade assist (slide catch, stuck rescue) to stay driveable
 * on a keyboard.
 */
export class Vehicle {
  readonly spec: CarSpec;
  readonly isPlayer: boolean;
  position = new THREE.Vector3();
  velocity = new THREE.Vector3();
  yaw = 0;
  yawRate = 0;
  suspension: Suspension;
  input: VehicleInput = { steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false };
  st: VehicleState = {
    speed: 0, slipAngle: 0, driftScore: 0, driftTime: 0, drifting: false,
    nitro: 100, nitroActive: false, gear: 1, rpm01: 0, offRoad: false,
    wrongWay: false, airTime: 0, lastLandImpact: 0, wheelSpin: 0,
    steerAngle: 0, bodyRoll: 0, bodyPitch: 0, impact: 0,
  };
  // track integration
  hintT = 0;
  trackT = 0;
  lap = 0;
  lastCheckpoint = -1;
  stuckTimer = 0;
  respawnGrace = 0;
  tune = {engine:0,grip:0,boost:0};
  private powerW: number;
  private dragK: number;
  private dfK: number;
  private invInertia: number;
  private subAccum = 0;
  private driftBank = 0;
  private prevVLong = 0;
  private hintCooldown = 0;
  private boostEmpty = false;

  sensitivity = 1.25;
  steeringRate(speed: number): number {
    const assist = this.isPlayer ? this.sensitivity : 1;
    const limit = Math.min(speed * 0.201, 1.55, 31 / (speed + 3) + 0.085);
    return limit * (0.4 + this.spec.handlingMul * 0.7) * assist;
  }

  constructor(spec: CarSpec, isPlayer = false) {
    this.spec = spec;
    this.isPlayer = isPlayer;
    this.suspension = new Suspension(spec.mass, spec.handlingMul, GRAVITY);
    this.powerW = spec.mass * spec.accelMul * 380;
    // drag tuned so full throttle (no nitro) terminal speed == spec.topSpeed
    this.dragK = this.powerW / spec.topSpeed ** 3;
    // downforce: ~45% of weight at top speed
    this.dfK = 0.45 * spec.mass * GRAVITY / spec.topSpeed ** 2;
    const Iz = spec.mass * (4.6 ** 2 + 1.9 ** 2) / 12 * 1.05;
    this.invInertia = 1 / Iz;
  }

  placeAt(position: THREE.Vector3, yaw: number): void {
    this.position.copy(position);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.yawRate = 0;
    this.hintT = 0;
    Object.assign(this.st, { speed: 0, slipAngle: 0, drifting: false, driftTime: 0,
      nitroActive: false, gear: 1, rpm01: 0.08, offRoad: false, wrongWay: false,
      airTime: 0, lastLandImpact: 0, wheelSpin: 0, steerAngle: 0, bodyRoll: 0,
      bodyPitch: 0, impact: 0 });
    this.suspension.pitch = this.suspension.roll = 0;
    this.subAccum = this.hintCooldown = this.prevVLong = this.stuckTimer = 0;
    this.boostEmpty = false;
    this.driftBank = 0;
    this.respawnGrace = 1.2;
    for (const w of this.suspension.wheels) {
      w.compression = this.suspension.staticCompression;
      w.compressionVel = 0;
      w.visualDrop = 0;
      w.load = this.spec.mass * GRAVITY / 4;
      w.grounded = true;
    }
  }

  respawnToTrack(track: Track): void {
    if(track.open){
      const point=onStreet(this.position,this.yaw);
      this.placeAt(_tmp.set(point.x,point.y+COM_HEIGHT,point.z),point.yaw);
      return;
    }
    const i = track.findStation(this.position.x, this.position.z, this.hintT) % track.cl.count;
    const lat = track.raceAt(i / track.cl.count);
    const p = track.crossPoint(i, lat);
    const yaw = Math.atan2(track.cl.tx[i], track.cl.tz[i]);
    this.placeAt(_tmp.set(p.x, p.y + COM_HEIGHT, p.z), yaw);
    this.hintT = i / track.cl.count;
    this.trackT = this.hintT;
  }

  private basis(): void {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    _f.set(s, 0, c);
    _r.set(c, 0, -s);
    _u.set(0, 1, 0);
  }

  /** Fixed-substep integration. dt is the frame delta. */
  step(dt: number, track: Track): void {
    this.subAccum = Math.min(this.subAccum + dt, 0.1);
    const h = 1 / 120;
    let steps = 0;
    while (this.subAccum >= h && steps < 14) {
      this.substep(h, track);
      this.subAccum -= h;
      steps++;
    }
    if (this.subAccum >= h) this.subAccum = 0;   // keep spike debt bounded

    const st = this.st;
    const sp = Math.abs(st.speed);
    const bands = [0, 11, 19, 29, 42, 57, 74, 140];
    let g = 1;
    while (g < 7 && sp > bands[g]) g++;
    st.gear = g;
    // Track crankshaft speed through each upshift. Keep the tachometer,
    // engine synthesis and nearby rival voices on the same gear ratios.
    const redline = g === 7 ? this.spec.topSpeed * 1.07 : bands[g];
    const fraction = clamp01((sp / redline - .095) / .905);
    st.rpm01 = Math.max(fraction, this.input.throttle * .22);
  }

  private substep(h: number, track: Track): void {
    this.basis();
    const st = this.st;
    const spec = this.spec;
    const m = spec.mass;
    const vLong = this.velocity.dot(_f);
    const vLat = this.velocity.dot(_r);
    st.speed = vLong;
    const speed = Math.hypot(vLong, vLat);

    // ---- surface grip from grounded wheels ----
    let gripSum = 0, groundedCount = 0;
    for (const w of this.suspension.wheels) {
      if (w.grounded) { gripSum += SURFACE_PROPS[w.surface].gripMul; groundedCount++; }
    }
    const gripMul = groundedCount > 0 ? gripSum / groundedCount * (1+.062*this.tune.grip) : 1;
    st.offRoad = groundedCount > 0 && gripMul < 0.9;

    // ---- nitro ----
    if (st.nitro < 0.1) this.boostEmpty = true;
    if (!this.input.nitro || st.nitro >= 28) this.boostEmpty = false;
    const wantNitro = this.input.nitro && !this.boostEmpty && st.nitro > 0 && this.input.throttle > 0.2;
    st.nitroActive = wantNitro;
    if (wantNitro) st.nitro = Math.max(0, st.nitro - 28 * h / (spec.statNitro + this.tune.boost*.17));
    else st.nitro = Math.min(100, st.nitro + (st.drifting ? 15 : 7.5) * h);
    const powerMul = (wantNitro ? 1.95 : 1)*(1+.105*this.tune.engine);

    // ---- steering: speed-sensitive lock ----
    const steerMax = 0.58 / (1 + (Math.abs(vLong) / 30) ** 1.4);
    const targetSteer = this.input.steer * steerMax * spec.handlingMul;
    st.steerAngle = lerp(st.steerAngle, targetSteer, smooth(this.isPlayer ? (targetSteer * st.steerAngle <= 0 ? 44 : 32) : 14, h));
    const steer = st.steerAngle;

    // ---- chassis lean inputs (g units) ----
    const longAccel = (vLong - this.prevVLong) / h;
    const centripetalG = clamp(vLong * this.yawRate / GRAVITY, -2.4, 2.4);
    const longG = clamp(longAccel / GRAVITY, -2.4, 2.4);

    // ---- suspension ----
    const slope = track.open ? grade(this.position, this.yaw) : null;
    this.suspension.grade = slope?.pitch ?? 0;
    this.suspension.bank = slope?.bank ?? 0;
    this.suspension.step(h, this.position, _u, _f, _r, centripetalG, longG, track, this.hintT);
    if ((this.hintCooldown -= h) <= 0) {
      this.hintCooldown = 0.1;
      this.hintT = track.probe(_tmp.copy(this.position), this.hintT).t;
    }

    // ---- drivetrain ----
    const frontBias = spec.drive === 'awd' ? 0.38 : 0.0;
    const driveForce = this.input.throttle * (this.powerW * powerMul) / Math.max(9, Math.abs(vLong));
    const engineBrake = this.input.throttle < 0.05 && Math.abs(vLong) > 2
      ? -Math.sign(vLong) * m * 1.3 : 0;
    const brakeForce = this.input.brake * m * 24;
    const brakeSign = Math.sign(vLong) || 1;
    const reversing = this.input.brake > 0.5 && vLong < 0.25 && this.input.throttle < 0.1;
    const frontDrive = reversing ? -m * 1.6 : driveForce * frontBias * 0.5;
    const rearDrive = reversing ? -m * 3.6 : driveForce * (1 - frontBias) * 0.5;
    const handbrake = this.input.handbrake;

    // ---- per-wheel tyre solve in the steered wheel frame ----
    _force.set(0, 0, 0);
    let yawTorque = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.suspension.wheels[i];
      const cfg = w.front ? FRONT_TYRE : REAR_TYRE;
      const wx = w.attach.x, wz = w.attach.z;
      // contact-patch velocity (yaw rotation contributes)
      const vLatW = vLat + this.yawRate * wz;
      const vLongW = vLong - this.yawRate * wx;
      let grip = w.grounded ? gripMul : 0;
      if (handbrake && !w.front) grip *= 0.25;
      let demand = 0;
      if (reversing) {
        demand = w.front ? frontDrive : rearDrive;
      } else {
        const brakeShare = w.front ? 0.22 : 0.28;
        demand = (w.front ? frontDrive : rearDrive)
          - (this.input.brake > 0 ? brakeSign * brakeForce * brakeShare : 0)
          + engineBrake * 0.25;
        if (handbrake && !w.front) demand = -brakeSign * m * 8;
      }
      const cornerMass = m * 0.25;
      let longW = vLongW, latW = vLatW;
      if (w.front && Math.abs(steer) > 1e-5) {
        const cs = Math.cos(steer), sn = Math.sin(steer);
        longW = vLongW * cs + vLatW * sn;
        latW = vLatW * cs - vLongW * sn;
      }
      const res = solveTyre(longW, latW, w.load, grip, cfg, demand, h, cornerMass);
      let fLong = res.long, fLat = res.lat;
      if (w.front && Math.abs(steer) > 1e-5) {
        const cs = Math.cos(steer), sn = Math.sin(steer);
        fLong = res.long * cs - res.lat * sn;
        fLat = res.long * sn + res.lat * cs;
      }
      _force.addScaledVector(_r, fLat);
      _force.addScaledVector(_f, fLong);
      yawTorque += wz * fLat - wx * fLong;
    }

    // ---- aero: drag, downforce ----
    const speedW = this.velocity.length();
    if (speedW > 0.1) _force.addScaledVector(this.velocity, -this.dragK * speedW);
    _force.addScaledVector(_u, -this.dfK * speedW * speedW);

    // Speed limiter in reverse, additional thrust during boost.
    if (vLong < -13) _force.addScaledVector(_f, (-13 - vLong) * m * 12);
    if (wantNitro && groundedCount >= 2) _force.addScaledVector(_f, 5.4 * m);
    // ---- gravity ----
    _force.y -= m * GRAVITY;

    // Project gravity down the road. Static tire friction holds a parked car.
    if (slope && groundedCount >= 2) {
      const pull = -m * 9.81 * clamp01(speed / 2);
      _force.addScaledVector(_f, pull * slope.pitch);
      _force.addScaledVector(_r, pull * slope.bank);
    }
    // ---- integrate linear ----
    this.velocity.addScaledVector(_force, h / m);
    let springTotal = 0;
    for (const w of this.suspension.wheels) springTotal += w.load;
    this.velocity.addScaledVector(_u, (springTotal * h) / m);

    this.position.addScaledVector(this.velocity, h);
    const floorY = track.groundAt(_tmp.copy(this.position), this.hintT) + 0.29;
    if (this.position.y < floorY && this.velocity.y < 0) {
      this.position.y = floorY;
      this.velocity.y = Math.max(0, this.velocity.y * -0.15);
    }

    // ---- yaw integration + stabilisation ----
    // Blend wheel torque with a speed-dependent yaw servo for digital input.
    // Grip steers the velocity vector. A handbrake slide allows more body yaw.
    const slip = Math.atan2(vLat, Math.max(4, Math.abs(vLong)));
    const slide = handbrake && vLong > 10;
    if (groundedCount >= 2) {
      const lock = steer / (steerMax * spec.handlingMul);
      const targetRate = this.steeringRate(speed) * lock * Math.sign(vLong)
        * (slide ? 1.5 : 1) * gripMul;
      const correction = clamp(yawTorque * this.invInertia, -4, 4);
      this.yawRate = lerp(this.yawRate, targetRate + correction * 0.024, smooth(this.isPlayer ? (slide ? 14 : 26) : (slide ? 8 : 14), h));
      if (vLong > 4) {
        const limit = slide ? 0.48 : 0.085;
        const excess = slip - clamp(slip, -limit, limit);
        this.yawRate += excess * h * 9;
        if (Math.abs(excess) > 0.0001) {
          const y = this.velocity.y;
          this.velocity.applyAxisAngle(_u, -excess * smooth(slide ? 3 : 9, h));
          this.velocity.y = y;
        }
      }
    }
    this.yaw = wrapAngle(this.yaw + this.yawRate * h);

    // ---- derived states ----
    st.slipAngle = Math.atan2(vLat, Math.max(4, Math.abs(vLong)));
    st.drifting = groundedCount > 1 && Math.abs(st.slipAngle) > 0.13 && speed > 13;
    if (st.drifting) {
      st.driftTime += h;
      this.driftBank += speed * Math.abs(st.slipAngle) * 2.2 * h;
    } else if (st.driftTime > 0) {
      st.driftScore += this.driftBank;
      this.driftBank = 0;
      st.driftTime = 0;
    }
    if (this.suspension.airborne) {
      st.airTime += h;
      this.yawRate += this.input.steer * 0.6 * h;
    } else {
      if (st.airTime > 0.2) st.lastLandImpact = st.airTime;
      st.airTime = 0;
    }
    st.bodyRoll = this.suspension.roll - this.suspension.bank;
    st.bodyPitch = this.suspension.pitch + this.suspension.grade;
    st.wheelSpin += (vLong / WHEEL_RADIUS) * h;
    st.impact *= Math.max(0, 1 - h * 18);   // decay the one-frame impulse
    this.prevVLong = vLong;
    if (speed < 1.5 && this.input.throttle > 0.5) this.stuckTimer += h;
    else this.stuckTimer = Math.max(0, this.stuckTimer - h * 2);
    if (this.respawnGrace > 0) this.respawnGrace -= h;
  }

  /** Track-relative progress, wrong-way flag, lap crossing. */
  updateProgress(track: Track): { t: number; forward: boolean } {
    if(track.open){this.st.wrongWay=false;return {t:0,forward:true}}
    const pr = track.probe(_tmp2.copy(this.position), this.hintT);
    this.hintT = pr.t;
    const i = pr.station;
    const fwd = this.velocity.x * track.cl.tx[i] + this.velocity.z * track.cl.tz[i];
    const forward = fwd >= -1.5 || this.velocity.lengthSq() < 4;
    this.st.wrongWay = !forward && Math.abs(this.st.speed) > 7;
    const cp = Math.floor(pr.t * 36);
    if (this.lastCheckpoint < 0) this.lastCheckpoint = cp;
    const dCp = (cp - this.lastCheckpoint + 36) % 36;
    if (forward && dCp > 0 && dCp <= 2) {
      const crossedStart = cp === 0 || (cp < 4 && this.lastCheckpoint > 32);
      if (crossedStart && this.trackT > 0.9) this.lap++;
      this.lastCheckpoint = cp;
    }
    this.trackT = pr.t;
    return { t: pr.t, forward };
  }

  wheelWorld(i: number, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.suspension.wheels[i].contactPoint);
  }

  /** Live drift score bank (committed to driftScore when the slide ends). */
  get liveDrift(): number { return this.driftBank; }

  forwardVec(out: THREE.Vector3): THREE.Vector3 {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  rightVec(out: THREE.Vector3): THREE.Vector3 {
    return out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  applyImpulse(x: number, y: number, z: number): void {
    this.velocity.add(_tmp.set(x, y, z));
  }
}
