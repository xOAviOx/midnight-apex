import * as THREE from 'three';
import { clamp, clamp01, lerp, smooth, wrapAngle } from '../types';
import type { Ctx, System } from '../types';
import type { Track } from '../world/Track';
import { COM_HEIGHT, WHEEL_RADIUS } from '../car/Suspension';
import { Vehicle } from '../car/Vehicle';
import { buildCar, type CarVisual } from '../car/CarModel';
import { CARS, type CarSpec } from '../car/CarSpecs';
import type { Traffic } from './Traffic';

/**
 * A racer bundles the physics body and the visual body and keeps them in
 * sync. The player racer is driven from Input; the others run an AI that
 * reads the track ahead (curvature, racing line, traffic) and drives with the
 * same physics.
 */

export const AI_NAMES = ['RIVAL', 'D. VOSS', 'KURO', 'MARA', 'BLITZ'];

export class Racer {
  readonly vehicle: Vehicle;
  readonly visual: CarVisual;
  readonly isPlayer: boolean;
  name: string;
  place = 1;
  totalProgress = 0;
  lapCount = 0;
  lapTimes: number[] = [];
  currentLapStart = 0;
  finished = false;
  finishTime = 0;
  lastLapEvent = -1;

  // AI state
  private aiSteerSmooth = 0;
  private aiMistakeTimer = 0;
  private aiMistakeSteer = 0;
  private aiReverseTimer = 0;
  private aiNitroHold = 0;
  private laneOffset = 0;
  private stuckCooldown = 0;
  readonly skill: number;

  constructor(spec: CarSpec, isPlayer: boolean, name: string, laneIndex: number) {
    this.isPlayer = isPlayer;
    this.name = name;
    this.vehicle = new Vehicle(spec, isPlayer);
    this.visual = buildCar(spec, { player: isPlayer });
    this.skill = isPlayer ? 1 : 0.72 + ((laneIndex * 0.083) % 0.24);
    this.laneOffset = isPlayer ? 0 : (laneIndex % 2 === 0 ? 1 : -1) * (0.9 + 0.5 * ((laneIndex * 0.37) % 1));
  }

  attach(scene: THREE.Scene): void {
    scene.add(this.visual.group);
    if (this.isPlayer) {
      // dusk headlights: real pools only for the player (light budget)
      for (const side of [-1, 1]) {
        const spot = new THREE.SpotLight(0xd5e8ff, 75, 65, 0.48, 0.65, 1.42);
        spot.position.set(side * 0.62, 0.58, 2.05);
        const target = new THREE.Object3D();
        target.position.set(side * 1.6, -1.2, 26);
        this.visual.group.add(spot, target);
        spot.target = target;
      }
    }
  }

  /** Convenience: the physics body's world position (camera/post focus). */
  get position(): THREE.Vector3 {
    return this.vehicle.position;
  }

  setPlayerInput(s: {
    steer: number;
    throttle: number;
    brake: number;
    handbrake: boolean;
    nitro: boolean;
  }): void {
    // The camera faces local +Z, so screen-right is local -X.
    this.vehicle.input.steer = -s.steer;
    this.vehicle.input.throttle = s.throttle;
    this.vehicle.input.brake = s.brake;
    this.vehicle.input.handbrake = s.handbrake;
    this.vehicle.input.nitro = s.nitro;
  }

  freezeInput(): void {
    const i = this.vehicle.input;
    i.steer = 0;
    i.throttle = 0;
    i.brake = 1;
    i.handbrake = false;
    i.nitro = false;
  }

  update(dt: number, track: Track, raceTime: number): void {
    this.vehicle.step(dt, track);
    this.vehicle.updateProgress(track);
    if (this.vehicle.lap !== this.lastLapEvent) {
      this.lastLapEvent = this.vehicle.lap;
      const lapTime = raceTime - this.currentLapStart;
      if (this.vehicle.lap > 1 && lapTime > 5) {
        this.lapTimes.push(lapTime);
        this.currentLapStart = raceTime;
      }
    }
    this.lapCount = this.vehicle.lap;
    const v = this.vehicle;
    // Use the last validated checkpoint to unwrap progress across the line.
    let delta = v.trackT - v.lastCheckpoint / 36;
    delta -= Math.round(delta);
    this.totalProgress = v.lap + v.lastCheckpoint / 36 + Math.min(delta, 1 / 36);
    this.syncVisual(dt);
  }

  syncVisual(dt: number): void {
    const v = this.vehicle;
    const g = this.visual.group;
    g.position.set(v.position.x, v.position.y - COM_HEIGHT, v.position.z);
    g.rotation.set(-v.st.bodyPitch, v.yaw, -v.st.bodyRoll, 'YXZ');
    const steer = v.st.steerAngle;
    for (let i = 0; i < 4; i++) {
      // The inside tire follows the smaller turning circle.
      const side=v.suspension.wheels[i].attach.x;
      const tangent=Math.tan(steer);
      this.visual.steerPivots[i].rotation.y = i < 2 ? Math.atan(tangent/(1-side*tangent/2.68)) : 0;
      this.visual.spinGroups[i].rotation.x = v.st.wheelSpin % (Math.PI * 2);
    }
    const drops: number[] = [];
    for (const w of v.suspension.wheels) drops.push(w.visualDrop);
    this.visual.setBounce(drops);
    this.visual.setBoost(v.st.nitroActive);
    this.visual.setBrake(v.input.brake * 0.7 + (v.input.handbrake ? 0.6 : 0));
    void dt;
    void WHEEL_RADIUS;
  }

  reset(): void {
    this.aiMistakeSteer = this.aiMistakeTimer = this.aiReverseTimer = 0;
    this.stuckCooldown = this.aiNitroHold = this.aiSteerSmooth = 0;
    this.freezeInput();
    this.vehicle.st.driftScore = 0;
  }

  aiThink(
    dt: number,
    track: Track,
    player: Racer,
    traffic: Traffic | null,
    others: Racer[],
    locked: boolean,
  ): void {
    const v = this.vehicle;
    const st = v.st;
    const inp = v.input;

    if (locked) {
      this.freezeInput();
      return;
    }
    if (this.aiReverseTimer > 0) {
      this.aiReverseTimer -= dt;
      inp.throttle = 0;
      inp.brake = 1;
      inp.handbrake = false;
      inp.nitro = false;
      inp.steer = clamp(-this.aiSteerSmooth * 2, -1, 1);
      if (this.aiReverseTimer <= 0) this.stuckCooldown = 1.4;
      return;
    }
    if (v.stuckTimer > 1.7 && this.stuckCooldown <= 0) {
      this.aiReverseTimer = 1.15;
    }
    this.stuckCooldown -= dt;
    if (this.stuckCooldown <= 0 && v.stuckTimer > 3.4) {
      v.respawnToTrack(track);
      v.stuckTimer = 0;
    }

    const cl = track.cl;
    const i0 = track.findStation(v.position.x, v.position.z, v.hintT) % cl.count;
    const speed = Math.abs(st.speed);

    // Scan far enough to brake before a tight bend, even after boosting.
    const stationAt = (m: number) => (i0 + Math.round(m / cl.ds)) % cl.count;
    let vCorner = Infinity;
    for (let d = 0; d < 175; d += 6) {
      const curvature = Math.max(0.0001, Math.abs(cl.curv[stationAt(d)]));
      const bend = Math.sqrt((14 + this.skill * 6) / curvature);
      vCorner = Math.min(vCorner, Math.sqrt(bend * bend + Math.max(0, d - 12) * 31));
    }
    const gap = (player.totalProgress - this.totalProgress) * track.length;
    const band = clamp(1 + gap * 0.0011, 0.86, 1.08);
    const vTarget = Math.min(
      v.spec.topSpeed * (0.65 + this.skill * 0.22) * band,
      vCorner * (0.77 + this.skill * 0.2),
    );
    const look = clamp(6 + speed * 0.47, 8, 42);
    const iLook = stationAt(look);
    let lat = track.raceAt(iLook / cl.count) + this.laneOffset;

    // sidestep ambient traffic
    if (traffic) {
      lat += traffic.avoidanceFor(v, 42);
    }
    // don't drive through rivals
    for (const o of others) {
      if (o === this) continue;
      const dx = o.vehicle.position.x - v.position.x;
      const dz = o.vehicle.position.z - v.position.z;
      const f = v.forwardVec(_tv1);
      const along = dx * f.x + dz * f.z;
      const side = dx * Math.cos(v.yaw) - dz * Math.sin(v.yaw);
      if (along > 0 && along < 16 && Math.abs(side) < 2.6) {
        lat += Math.sign(side || 1) * 3.2 * (1 - along / 16);
      }
    }
    lat = clamp(lat, -cl.half[iLook] + 1.1, cl.half[iLook] - 1.1);

    const target = track.crossPoint(iLook, lat, _tv1);
    const desiredYaw = Math.atan2(target.x - v.position.x, target.z - v.position.z);
    let err = wrapAngle(desiredYaw - v.yaw);
    // countersteer when the tail is out
    err -= st.slipAngle * 0.68;

    this.aiMistakeTimer -= dt;
    if (this.aiMistakeTimer < -4 && Math.random() < 0.004) {
      this.aiMistakeTimer = 0.35;
      this.aiMistakeSteer = (Math.random() - 0.5) * 0.5;
    }
    const steerTarget = clamp(
      (err * 2 * Math.max(8, speed)) / look / Math.max(0.3, v.steeringRate(speed)) + this.aiMistakeSteer,
      -1,
      1,
    );
    this.aiSteerSmooth = lerp(this.aiSteerSmooth, steerTarget, smooth(14, dt));
    inp.steer = this.aiSteerSmooth;
    this.aiMistakeSteer *= 0.9;

    // ---- pedals ----
    const dv = vTarget - speed;
    inp.throttle = clamp(dv * 0.6, 0, 1);
    inp.brake = clamp(-dv * 0.45, 0, 1);
    if (inp.throttle > 0.15) inp.brake = 0;
    inp.handbrake = false;
    this.aiNitroHold -= dt;
    const straight = vCorner > speed + 16;
    if (straight && st.nitro > 42 && speed > vTarget * 0.6 && this.aiNitroHold < -1.2) {
      this.aiNitroHold = 1.6;
    }
    inp.nitro = straight && this.aiNitroHold > 0 && st.nitro > 3;
  }
}

const _tv1 = new THREE.Vector3();
const _c3 = new THREE.Vector3();
const _c4 = new THREE.Vector3();

/**
 * Owns the grid: builds the player + AI racers from specs, holds references,
 * and steps them in place order for the HUD.
 */
export class Racers implements System {
  list: Racer[] = [];
  private grid: Racer[] = [];
  player!: Racer;
  playerSpecId = 'mrage';

  init(ctx: Ctx): void {
    this.build(ctx, this.playerSpecId);
  }

  /** Swap the player's car (menu carousel) and re-grid everyone. */
  setPlayerCar(ctx: Ctx, id: string): void {
    this.playerSpecId = id;
    this.build(ctx, id);
  }

  build(ctx: Ctx, playerSpecId: string): void {
    for (const r of this.grid) {
      ctx.scene.remove(r.visual.group);
      r.visual.dispose();
    }
    this.list = [];
    const playerSpec = CARS.find((c) => c.id === playerSpecId) ?? CARS[0];
    const others = CARS.filter((c) => c !== playerSpec);
    const player = new Racer(playerSpec, true, 'YOU', 0);
    player.attach(ctx.scene);
    this.list.push(player);
    this.player = player;
    const order = [0, 1, 2, 3, 4];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    order.forEach((oi, k) => {
      const spec = others[oi];
      const r = new Racer(spec, false, AI_NAMES[k], k + 1);
      r.attach(ctx.scene);
      this.list.push(r);
    });
    this.grid = this.list;
    this.placeGrid(ctx);
  }

  placeGrid(ctx: Ctx): void {
    if (ctx.track.open) {
      this.list = [this.player, ...this.grid.slice(1, 1 + ctx.career.opponents)];
      this.grid.forEach((r) => {
        r.visual.group.visible = this.list.includes(r);
      });
      this.list.forEach((r, i) => {
        r.reset();
        r.finished = false;
        r.place = i + 1;
        r.vehicle.st.nitro = 100;
        ctx.career.place(r, i);
        r.syncVisual(0);
      });
      ctx.traffic.reset(ctx);
      ctx.police.reset();
      return;
    }
    this.player.vehicle.tune = { engine: 0, boost: 0, grip: 0 };
    const solo = ctx.race.mode !== 'circuit' || ctx.race.state === 0;
    this.list = solo ? [this.player] : this.grid;
    for (const r of this.grid) r.visual.group.visible = !solo || r.isPlayer;
    const all = [...this.list];
    const playerIdx = Math.min(all.length - 1, 3);
    const arranged = all.filter((r) => r !== this.player);
    arranged.splice(Math.min(playerIdx, arranged.length), 0, this.player);
    arranged.forEach((r, slot) => {
      const out = new THREE.Vector3();
      const { yaw } = ctx.track.gridSlot(slot, out);
      r.reset();
      r.vehicle.placeAt(out, yaw);
      r.vehicle.hintT = ctx.track.stationT(ctx.track.findStation(out.x, out.z, 0));
      r.vehicle.lap = 0;
      r.vehicle.trackT = r.vehicle.hintT;
      r.totalProgress = r.vehicle.trackT;
      r.vehicle.lastCheckpoint = ctx.track.checkpointAt(r.vehicle.trackT);
      r.vehicle.st.nitro = 100;
      r.finished = false;
      r.finishTime = 0;
      r.lastLapEvent = -1;
      r.currentLapStart = 0;
      r.lapTimes = [];
      r.place = slot + 1;
      r.syncVisual(0.016);
    });
    ctx.traffic.reset(ctx);
    ctx.police.reset();
  }

  update(ctx: Ctx, dt: number): void {
    const race = ctx.race;
    const locked = race.state < 2; // Menu/Countdown lock the cars
    const s = ctx.input.state;
    for (const r of this.list) {
      if (r.finished) {
        r.visual.group.visible = r.isPlayer;
        continue;
      }
      if (r.isPlayer) {
        r.vehicle.sensitivity = ctx.settings.steering / 100;
        if (race.state === 2) r.setPlayerInput(s);
        else if (race.state >= 3)
          r.setPlayerInput({ steer: 0, throttle: 0, brake: 1, handbrake: true, nitro: false });
        else r.freezeInput();
      } else if (!r.finished) {
        if (ctx.track.open) ctx.career.driveAI(ctx, r, dt);
        else r.aiThink(dt, ctx.track, this.player, ctx.traffic, this.list, locked || race.state >= 3);
      }
      if (r.finished) r.freezeInput();
      if (race.state === 2) r.update(dt, ctx.track, race.time);
      else r.syncVisual(dt);
    }
  }
}
