import * as THREE from 'three';
import type { Ctx } from '../types';
import { buildCopCar } from '../car/CarModel';

const locations = [0.176, 0.535, 0.721];

/** Reuse a pair of interceptors for each barricade. Offset the pair toward
 * one barrier so the opposite side always has a clear lane. */
export class Roadblocks {
  readonly pair = [buildCopCar(), buildCopCar()];
  readonly motion = this.pair.map(() => ({ v: new THREE.Vector3(), spin: 0, t: 0 }));
  private index = 0;
  private openSide = 1;
  crashTime = 0;
  warning = '';
  marker = new THREE.Vector3();
  visible = false;

  init(ctx: Ctx) {
    for (const car of this.pair) ctx.scene.add(car.group);
    this.reset();
  }

  reset() {
    this.index = 0;
    this.crashTime = 0;
    this.openSide = Math.random() < 0.5 ? 1 : -1;
    this.hide();
  }

  private hide() {
    this.visible = false;
    this.warning = '';
    for (const car of this.pair) car.group.visible = false;
  }

  hit() {
    if (!this.crashTime) this.crashTime = 0.001;
  }

  update(ctx: Ctx, dt: number) {
    if (this.index >= locations.length) return;
    const player = ctx.racers.player;
    const v = player.vehicle;
    const track = ctx.track,
      cl = track.cl;
    const t = locations[this.index];
    const dist = (1 + t - player.totalProgress) * track.length;
    if (dist > 275 || dist < -35) {
      if (dist < -35) {
        this.index++;
        this.openSide *= -1;
        this.crashTime = 0;
      }
      if (this.visible) this.hide();
      return;
    }
    if (!this.visible) {
      const i = Math.round(t * cl.count);
      track.crossPoint(i, -this.openSide * 2.8, this.marker);
      this.pair.forEach(({ group }, n) => {
        const station = i + n * 3;
        group.visible = true;
        this.motion[n].v.set(0, 0, 0);
        this.motion[n].spin = 0;
        this.motion[n].t = t;
        track.crossPoint(station, -this.openSide * (n === 0 ? 5.1 : 0.25), group.position);
        group.rotation.set(0, Math.atan2(cl.tx[i], cl.tz[i]) + this.openSide * (1.34 + n * 0.42), 0);
      });
      this.visible = true;
    }
    this.warning =
      dist > 0 && dist < 175 && !this.crashTime
        ? `Roadblock  ·  Keep ${this.openSide > 0 ? 'right ›' : '‹ left'}  ·  ${Math.round(dist)} m`
        : '';
    if (this.crashTime > 0) this.crashTime += dt;
    for (const [n, { group, barMaterials }] of this.pair.entries()) {
      barMaterials[0].emissiveIntensity = Math.sin(ctx.time * 20) > 0 ? 18 : 0.1;
      barMaterials[1].emissiveIntensity = Math.sin(ctx.time * 20) < 0 ? 18 : 0.1;
      barMaterials.forEach((mat) => mat.userData.pulse(mat.emissiveIntensity > 1));
      const m = this.motion[n];
      if (this.crashTime > 0) {
        group.position.addScaledVector(m.v, dt);
        group.position.y = track.groundAt(group.position, t);
        group.rotation.y += dt * m.spin;
        m.v.multiplyScalar(Math.exp(-1.64 * dt));
        m.spin *= Math.exp(-2.3 * dt);
      }
    }
  }
}
