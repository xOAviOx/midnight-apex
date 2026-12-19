import { Flow } from './Flow';
import { distance, grade } from '../world/Streets';
import * as THREE from 'three';
import { clamp, mulberry32, RaceState } from '../types';
import type { Ctx, System } from '../types';
import { buildTrafficCar } from '../car/CarModel';
import type { Vehicle } from '../car/Vehicle';

/**
 * City traffic follows a lane plan until a collision transfers control to
 * the contact solver. The original circuit uses its own distance coordinates.
 */

interface TrafficCar {
  group: THREE.Group;
  wheels: THREE.Mesh[];
  t: number;
  dir: 1 | -1;
  lateral: number;
  speed: number;
  wheelSpin: number;
  pos: THREE.Vector3;
  yaw: number;
  knocked: boolean;
  kvel: THREE.Vector3;
  kspin: number;
  ktime: number;
  active: boolean;
}

const _rel = new THREE.Vector3();

export class Traffic implements System {
  cars: TrafficCar[] = [];
  private flow = new Flow();
  private trackCount = 0;
  private rng = mulberry32(0x7ea77);

  init(ctx: Ctx): void {
    this.trackCount = Math.round(6 + ctx.settings.trafficDensity * 8);
    const want = Math.round(10 + ctx.settings.trafficDensity * 44);
    const palette = [0x546173, 0x772723, 0x1e2d4e, 0xcfcab9, 0x243036, 0x7e8b92];
    for (let i = 0; i < want; i++) {
      const group = buildTrafficCar(i % 5 === 1 ? 1 : i % 5 === 2 ? 2 : 0);
      ((group.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).color.setHex(
        palette[i % palette.length],
      );
      group.visible = false;
      ctx.scene.add(group);
      this.cars.push({
        group,
        wheels: group.userData.wheels as THREE.Mesh[],
        t: 0,
        dir: 1,
        lateral: 0,
        speed: 10,
        wheelSpin: 0,
        pos: new THREE.Vector3(),
        yaw: 0,
        knocked: false,
        kvel: new THREE.Vector3(),
        kspin: 0,
        ktime: 0,
        active: false,
      });
    }
    this.reset(ctx);
  }

  reset(ctx: Ctx): void {
    const track = ctx.track;
    const pt = ctx.race?.racers?.player?.vehicle.trackT ?? 0;
    if (track.open) {
      this.flow.reset(ctx, this.cars);
      return;
    }
    let k = 0;
    for (const c of this.cars) {
      if (k >= this.trackCount) {
        c.active = false;
        c.group.visible = false;
        continue;
      }
      // spread around the lap, skipping the player's start zone
      let t = (110 + k * 49 + this.rng() * 26) / track.length;
      const dT = Math.min(Math.abs(t - pt), 1 - Math.abs(t - pt)) * track.length;
      if (dT < 70) t = (t + 0.12) % 1;
      this.spawn(c, t, k % 3 === 2 ? -1 : 1);
      k++;
    }
    // The simulation stops during garage previews, so hide last race's cars here.
    if (ctx.race.state === RaceState.Menu || ctx.race.mode === 'trial') {
      for (const c of this.cars) c.group.visible = false;
    }
  }

  private spawn(c: TrafficCar, t: number, dir: 1 | -1): void {
    c.t = ((t % 1) + 1) % 1;
    c.dir = dir;
    c.lateral = dir === 1 ? 2.6 + this.rng() * 2.6 : -(2.6 + this.rng() * 2.6);
    c.speed = 8 + this.rng() * 6;
    c.knocked = false;
    c.kspin = 0;
    c.active = true;
    c.group.visible = true;
    c.group.userData.stopLights.emissiveIntensity = 1.5;
    c.group.rotation.set(0, c.yaw, 0);
  }

  update(ctx: Ctx, dt: number): void {
    const track = ctx.track;
    const racers = ctx.race.racers;
    const player = racers.player;
    const playerT = player.vehicle.trackT;
    const cl = track.cl;
    if (ctx.race.mode === 'trial' || ctx.race.state === RaceState.Menu) {
      for (const c of this.cars) c.group.visible = false;
      return;
    }
    if (!ctx.race.racing) dt = 0;

    for (const [index, c] of this.cars.entries()) {
      if (track.open && (!c.active || !c.knocked)) {
        this.flow.move(ctx, c, index, dt);
        continue;
      }
      if (!c.active) continue;
      if (c.knocked) {
        c.pos.addScaledVector(c.kvel, dt);
        c.kvel.multiplyScalar(Math.max(0, 1 - 2.4 * dt));
        c.yaw += c.kspin * dt;
        c.pos.y = track.groundAt(c.pos, c.t);
        if (track.open) {
          const g = grade(c.pos, c.yaw);
          c.group.rotation.set(-g.pitch, c.yaw, g.bank, 'YXZ');
        } else c.group.rotation.y = c.yaw;
        c.kspin *= Math.max(0, 1 - 1.8 * dt);
        c.ktime -= dt;
        c.group.position.copy(c.pos);
        if (c.ktime <= 0 && distance(player.position, c.pos) > 84) {
          if (track.open) {
            this.flow.spawn(ctx, c);
            continue;
          }
          // recycle far from the player
          const ahead = 0.05 + this.rng() * 0.22;
          this.spawn(c, (playerT + ahead) % 1, this.rng() < 0.7 ? 1 : -1);
        }
        continue;
      }

      c.t += (c.dir * c.speed * dt) / track.length;
      c.t = ((c.t % 1) + 1) % 1;
      const i = Math.round(c.t * cl.count) % cl.count;
      const p = track.crossPoint(i, c.lateral, _rel);
      const ds = (c.t * cl.count - Math.round(c.t * cl.count)) * cl.ds;
      c.pos.set(p.x + ds * cl.tx[i], p.y + ds * cl.ty[i], p.z + ds * cl.tz[i]);
      c.yaw = Math.atan2(cl.tx[i] * c.dir, cl.tz[i] * c.dir);
      c.group.position.copy(c.pos);
      c.group.rotation.set(0, c.yaw, 0);
      c.kvel.set(Math.sin(c.yaw) * c.speed, 0, Math.cos(c.yaw) * c.speed);
      c.wheelSpin += (c.speed / 0.31) * dt;
      for (const w of c.wheels) w.rotation.x = c.wheelSpin % (Math.PI * 2);

      // recycle when far from the player
      let dT = Math.abs(c.t - playerT);
      dT = Math.min(dT, 1 - dT);
      if (dT * track.length > 730) {
        const ahead = 0.115 + this.rng() * 0.12;
        this.spawn(c, (playerT + ahead) % 1, this.rng() < 0.7 ? 1 : -1);
      }

      const block = ctx.police.blocks;
      if (block.visible && block.marker.distanceToSquared(c.pos) < 144) {
        this.spawn(c, (playerT + 0.19) % 1, 1);
        c.group.visible = false;
        continue;
      }
      c.group.visible = true;
    }
  }

  /** Lateral avoidance offset an AI racer should add to its aim point. */
  avoidanceFor(v: Vehicle, range: number): number {
    let steer = 0;
    const f = v.forwardVec(_rel);
    const rx = Math.cos(v.yaw),
      rz = -Math.sin(v.yaw);
    for (const c of this.cars) {
      if (!c.active || !c.group.visible) continue;
      const dx = c.pos.x - v.position.x;
      const dz = c.pos.z - v.position.z;
      if (dx * dx + dz * dz > range * range) continue;
      const along = dx * f.x + dz * f.z;
      if (along < 1 || along > range) continue;
      const side = dx * rx + dz * rz;
      if (Math.abs(side) > 2.4) continue;
      const urgency = 1 - along / range;
      steer += Math.sign(side || 1) * 3.6 * urgency;
    }
    return clamp(steer, -3, 3);
  }
}
