import { clear, route, onStreet, solid, distance } from '../world/Streets';
import * as THREE from 'three';
import { clamp, wrapAngle } from '../types';
import type { Ctx, System } from '../types';
import { RaceState } from '../types';
import { Roadblocks } from './Roadblocks';
import { Vehicle } from '../car/Vehicle';
import { buildCopCar } from '../car/CarModel';
import { COM_HEIGHT } from '../car/Suspension';
import type { CarSpec } from '../car/CarSpecs';

/**
 * Port Meridian pursuit: heat rises with recklessness, interceptor units
 * spawn behind the player and hunt with the same physics, ram and PIT, and
 * boxing the player in at low speed ends the run. Light bars strobe; the
 * nearest unit distance drives the siren.
 */

const COP_SPEC: CarSpec = {
  id: 'cop',
  name: 'Interceptor',
  brand: 'MBPD',
  desc: '',
  topSpeed: 87,
  accelMul: 0.95,
  handlingMul: 1.0,
  mass: 1960,
  drive: 'awd',
  sound: 'v8t',
  base: 0x0d1420,
  stripe: 0x2c68ff,
  style: 'gt',
  statSpeed: 0.85,
  statAccel: 0.9,
  statHand: 0.9,
  statNitro: 0.95,
};

interface Cop {
  vehicle: Vehicle;
  group: THREE.Group;
  wheels: THREE.Mesh[];
  bars: THREE.MeshStandardMaterial[];
  phase: number;
  grace: number;
  ramSide: number;
  active: boolean;
  target: THREE.Vector3;
  nextPlan: number;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

export class Police implements System {
  readonly blocks = new Roadblocks();
  heat = 0;
  heatF = 0;
  units: Cop[] = [];
  busted = false;
  bustedTimer = 0;
  evadeTimer = 0;
  nearestDist = 999;
  contactCooldown = 0;
  escapeCount = 0;
  private suspicion = 0;
  immunity = 0;
  private chaseTime = 0;
  startChase(level = 1) {
    if (this.heat || this.immunity > 0) return;
    this.heatF = this.heat = level;
    this.evadeTimer = this.chaseTime = this.suspicion = 0;
  }
  release() {
    this.heatF = this.heat = this.bustedTimer = this.suspicion = this.evadeTimer = 0;
    this.busted = false;
    this.immunity = 8;
    this.nearestDist = 999;
    for (const u of this.units) {
      u.active = u.group.visible = false;
    }
  }

  init(ctx: Ctx): void {
    this.blocks.init(ctx);
    ctx.bus.on('collide-traffic', (p: { impulse: number }) => {
      if (ctx.track.open && !ctx.career.active && ctx.race.racing && p.impulse > 5) this.startChase();
      if (ctx.race.mode === 'pursuit' && ctx.race.racing)
        this.heatF = Math.min(5.4, this.heatF + p.impulse * 0.05);
    });
  }

  reset(): void {
    this.blocks.reset();
    this.suspicion = this.chaseTime = this.immunity = 0;
    this.escapeCount = 0;
    this.contactCooldown = 0;
    this.nearestDist = 999;
    this.heatF = 0;
    this.heat = 0;
    this.busted = false;
    this.bustedTimer = 0;
    this.evadeTimer = 0;
    for (const u of this.units) {
      u.active = false;
      u.group.visible = false;
    }
  }

  private spawnUnit(ctx: Ctx): void {
    let u = this.units.find((x) => !x.active);
    if (!u) {
      const built = buildCopCar();
      ctx.scene.add(built.group);
      const vehicle = new Vehicle(COP_SPEC, false);
      u = {
        vehicle,
        group: built.group,
        wheels: built.wheels,
        bars: built.barMaterials,
        phase: 0,
        grace: 1,
        ramSide: 1,
        active: false,
        target: new THREE.Vector3(),
        nextPlan: 0,
      };
      this.units.push(u);
    }
    const player = ctx.race.racers.player;
    const track = ctx.track;
    const cl = track.cl;
    const back = 22 + this.units.indexOf(u) * 13;
    const i =
      (((track.findStation(player.vehicle.position.x, player.vehicle.position.z, player.vehicle.hintT) -
        Math.round(back / cl.ds)) %
        cl.count) +
        cl.count) %
      cl.count;
    const lat = track.raceAt(i / cl.count) + (Math.random() < 0.5 ? -2 : 2);
    const p = track.crossPoint(i, lat, _a);
    u.vehicle.placeAt(_b.set(p.x, p.y + COM_HEIGHT, p.z), Math.atan2(cl.tx[i], cl.tz[i]));
    u.vehicle.hintT = i / cl.count;
    u.vehicle.velocity
      .set(cl.tx[i], 0, cl.tz[i])
      .multiplyScalar(Math.max(9, Math.abs(player.vehicle.st.speed)));
    if (track.open) {
      const v = player.vehicle;
      let placed = false;
      for (const offset of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
        const angle = v.yaw + offset;
        const d = 32 + this.units.indexOf(u) * 24;
        const spot = onStreet(
          { x: v.position.x - d * Math.sin(angle), y: v.position.y, z: v.position.z - d * Math.cos(angle) },
          angle,
        );
        if (
          solid(spot.x, spot.z, 3, spot.y) ||
          distance(spot, v.position) < 20 ||
          this.units.some((o) => o.active && distance(o.vehicle.position, spot) < 9)
        )
          continue;
        if (ctx.traffic.cars.some((c) => c.active && distance(c.pos, spot) < 7)) continue;
        u.vehicle.placeAt(_a.set(spot.x, spot.y + COM_HEIGHT, spot.z), spot.yaw);
        u.vehicle.velocity
          .set(Math.sin(spot.yaw), 0, Math.cos(spot.yaw))
          .multiplyScalar(Math.max(10, Math.abs(v.st.speed) * 0.94));
        placed = true;
        u.nextPlan = 0;
        break;
      }
      if (!placed) return;
    }
    u.vehicle.st.nitro = 100;
    u.grace = 1.2;
    u.ramSide = Math.random() < 0.5 ? -1 : 1;
    u.active = true;
    u.group.visible = true;
  }

  update(ctx: Ctx, dt: number): void {
    const racers = ctx.race.racers;
    const player = racers.player;
    const pv = player.vehicle;
    const racing = ctx.race.state === RaceState.Racing;
    this.contactCooldown = Math.max(0, this.contactCooldown - dt);

    if (ctx.race.mode !== 'pursuit' && !ctx.track.open) return;
    if (!racing || this.busted) {
      for (const u of this.units) {
        if (!u.active) continue;
        this.syncCopVisual(u, dt);
      }
      this.nearestDist = 999;
      return;
    }

    if (!ctx.track.open) this.blocks.update(ctx, dt);
    const speed = Math.abs(pv.st.speed);
    if (ctx.track.open) {
      this.immunity = Math.max(0, this.immunity - dt);
      if (!this.heat) {
        this.suspicion = Math.max(0, this.suspicion + dt * (speed > 38 || pv.st.nitroActive ? 1 : -0.6));
        if (this.suspicion >= 2.1 && !ctx.career.active) this.startChase();
        if (!this.heat) return;
      }
      this.chaseTime += dt;
      this.heatF = Math.min(5, this.heatF + dt * (speed > 40 ? 0.052 : 0.026));
    } else
      this.heatF = Math.min(
        5,
        Math.max(this.heatF, 1 + 4.5 * Math.max(0, player.totalProgress - 1)) +
          dt * (speed > 44 ? 0.036 : 0.021),
      );
    this.heat = Math.floor(this.heatF);
    const want = Math.min(4, this.heat);
    if (
      this.units.filter((u) => u.active).length < want &&
      (!ctx.track.open || (this.evadeTimer < 0.1 && this.contactCooldown <= 0))
    ) {
      this.spawnUnit(ctx);
      this.contactCooldown = 1.55;
    }
    let seen = false;

    // ---- per-unit pursuit ----
    let nearest = 999;
    let boxers = 0;
    for (const u of this.units) {
      if (!u.active) continue;
      const v = u.vehicle;
      u.grace -= dt;
      u.phase += dt * 11;

      const dist = v.position.distanceTo(pv.position);
      if (dist < nearest) nearest = dist;
      if (
        ctx.track.open &&
        ((dist < 25 && Math.abs(v.position.y - pv.position.y) < 5) ||
          (dist < 92 + 6 * this.heat && clear(v.position, pv.position)))
      )
        seen = true;
      if (dist > (ctx.track.open ? 420 : 185)) {
        u.active = false;
        u.group.visible = false;
        continue;
      }

      // Follow the actual street until in striking distance. Direct pursuit
      // alone would put the interceptor through buildings on the hairpin.
      const track = ctx.track,
        cl = track.cl;
      const i = track.open ? 0 : track.findStation(v.position.x, v.position.z, v.hintT);
      const ahead = clamp(7 + Math.abs(v.st.speed) * 0.5, 8, 36);
      const j = (i + Math.round(ahead / cl.ds)) % cl.count;
      if (!track.open) track.crossPoint(j, u.ramSide * 1.5, _a);
      if (track.open) {
        u.nextPlan -= dt;
        if (u.nextPlan <= 0) {
          u.nextPlan = 0.14;
          const path = route(v.position, pv.position);
          const lead = path.find((p) => distance(v.position, p) > ahead) ?? path.at(-1)!;
          u.target.set(lead.x, lead.y + COM_HEIGHT, lead.z);
          if (path.length === 1) u.target.addScaledVector(pv.velocity, 0.14);
        }
        _a.copy(u.target);
      }
      if (dist < ahead + 6 && (!track.open || clear(v.position, pv.position))) {
        _a.copy(pv.position).addScaledVector(pv.velocity, 0.22);
        _a.x += Math.cos(pv.yaw) * u.ramSide * 1.05;
        _a.z -= Math.sin(pv.yaw) * u.ramSide * 1.05;
      }
      const err = wrapAngle(Math.atan2(_a.x - v.position.x, _a.z - v.position.z) - v.yaw);
      const inp = v.input;
      inp.steer = clamp(
        ((err - v.st.slipAngle * 0.6) * 4) / Math.max(0.4, v.steeringRate(Math.abs(v.st.speed))),
        -1,
        1,
      );
      let target = speed + Math.min(14, 4 + dist * 0.25);
      if (track.open) {
        target = Math.min(50 + this.heat * 4, Math.max(22, target));
        if (!clear(v.position, pv.position))
          target = Math.min(target, Math.sqrt(128 + 28 * Math.max(0, distance(v.position, u.target) - 6)));
        if (Math.abs(err) > 0.6) target = Math.min(target, 11);
      } else
        for (let d = 0; d < 130; d += 8) {
          const k = Math.abs(cl.curv[(i + Math.round(d / cl.ds)) % cl.count]);
          target = Math.min(target, Math.sqrt(21 / Math.max(k, 0.001) + d * 34));
        }
      // Ease to a stop behind a stationary suspect, leaving enough distance
      // to brake before the bumpers touch even on a downhill approach.
      if (track.open && speed < 5 && dist < 48)
        target = Math.min(
          target,
          speed + Math.min(Math.sqrt(20 * Math.max(0, dist - 6.5)), 1.6 * Math.max(0, dist - 6.5)),
        );
      else if (dist < 9 && speed < 4) target = Math.max(0, dist - 4);
      const dv = target - v.st.speed;
      inp.throttle = clamp(dv * 0.5, 0, 1);
      inp.brake = v.st.speed > 0.6 ? clamp(-dv * 0.6, 0, 1) : 0;
      inp.handbrake = false;
      inp.nitro = (!track.open || this.heat > 3) && dist > 44 && dv > 8 && v.st.nitro > 10;

      v.step(dt, track);
      v.updateProgress(track);
      if (v.stuckTimer > 2.6 && dist > 16) {
        u.active = false;
        u.group.visible = false;
        continue;
      }
      this.syncCopVisual(u, dt);

      if (Math.abs(pv.st.speed) < 3.2 && dist < 10 && Math.abs(v.position.y - pv.position.y) < 3) {
        boxers++;
      }
    }
    if (ctx.track.open) {
      this.evadeTimer = seen || this.chaseTime < 1 ? 0 : this.evadeTimer + dt;
      if (this.evadeTimer >= 5) {
        this.escapeCount++;
        this.release();
        ctx.career.escape(ctx);
        return;
      }
    }
    this.nearestDist = nearest;

    if (boxers >= 1 && !this.busted) {
      this.bustedTimer += dt;
      if (this.bustedTimer > 3) {
        this.busted = true;
        if (ctx.track.open) ctx.career.arrest(ctx);
        else ctx.race.endBusted(ctx);
      }
    } else {
      this.bustedTimer = Math.max(0, this.bustedTimer - dt * 0.8);
    }
  }

  syncCopVisual(u: Cop, dt: number): void {
    const v = u.vehicle;
    u.group.position.set(v.position.x, v.position.y - COM_HEIGHT, v.position.z);
    u.group.rotation.set(-v.st.bodyPitch, v.yaw, -v.st.bodyRoll, 'YXZ');
    const spin = v.st.wheelSpin % (Math.PI * 2);
    for (const w of u.wheels) w.rotation.x = spin;
    const on = Math.sin(u.phase);
    u.bars[0].emissiveIntensity = on > 0.2 ? 19 : 0.12;
    u.bars[1].emissiveIntensity = on < -0.2 ? 19 : 0.12;
    u.bars[0].userData.pulse(on > 0.2);
    u.bars[1].userData.pulse(on < -0.2);
    void dt;
  }
}
