import * as THREE from 'three';
import { buildCar, type CarVisual } from '../car/CarModel';
import { carById } from '../car/CarSpecs';
import { clamp01, lerp, wrapAngle, type Ctx } from '../types';

// Store one pose every tenth of a second. Integer positions in centimetres
// and yaw in milliradians keep a typical personal best below 25 kB.
type Pose = [number, number, number, number];
interface Run {
  time: number;
  car: string;
  poses: Pose[];
}
const key = 'apex.ghost.1';

export class Ghost {
  private best?: Run;
  private recording: Pose[] = [];
  private visual?: CarVisual;
  private tint = new THREE.MeshBasicMaterial({
    color: 0x74d9ff,
    transparent: true,
    depthWrite: false,
    opacity: 0.18,
  });

  constructor() {
    try {
      const run: Run = JSON.parse(localStorage.getItem(key) || 'null');
      if (
        run &&
        Number.isFinite(run.time) &&
        run.poses.length <= 6001 &&
        run.poses.every((p) => Array.isArray(p) && p.length === 4 && p.every(Number.isFinite))
      )
        this.best = run;
    } catch {
      /* Private browsing or invalid previous data. */
    }
  }

  start(ctx: Ctx) {
    this.recording = [];
    if (this.visual) this.visual.group.visible = false;
    if (ctx.race.mode !== 'trial' || !this.best) return;
    if (this.visual?.spec.id !== this.best.car) {
      if (this.visual) {
        ctx.scene.remove(this.visual.group);
        this.visual.dispose();
      }
      this.visual = buildCar(carById(this.best.car));
      this.visual.group.traverse((part) => {
        if(part.name==='underbody')part.visible=false;
        if (part instanceof THREE.Mesh) {
          part.material = this.tint;
          part.castShadow = false;
        }
        if (part instanceof THREE.Sprite) part.visible = false;
      });
      ctx.scene.add(this.visual.group);
    }
    this.visual.group.visible = false;
  }

  hide() {
    if (this.visual) this.visual.group.visible = false;
  }

  update(ctx: Ctx) {
    if (ctx.race.mode !== 'trial') return;
    const v = ctx.racers.player.vehicle;
    const time = ctx.race.time * 10;
    const i = Math.floor(time);
    if (i >= this.recording.length && i <= 6000) {
      const p = v.position;
      this.recording.push([
        Math.round(p.x * 100),
        Math.round(p.y * 100),
        Math.round(p.z * 100),
        Math.round(v.yaw * 1000),
      ]);
    }
    if (!this.visual || !this.best) return;
    const a = this.best.poses[i],
      b = this.best.poses[i + 1];
    const body = this.visual.group;
    if (!a || !b) {
      body.visible = false;
      return;
    }
    const u = time - i;
    body.position.set(lerp(a[0], b[0], u) / 100, lerp(a[1], b[1], u) / 100 - 0.52, lerp(a[2], b[2], u) / 100);
    body.rotation.y = a[3] / 1000 + wrapAngle((b[3] - a[3]) / 1000) * u;
    const separation = body.position.distanceTo(v.position);
    this.tint.opacity = 0.16 * clamp01((separation - 2) / 4);
    body.visible = this.tint.opacity > 0.01 && separation < 160;
  }

  finish(ctx: Ctx) {
    this.hide();
    if (ctx.race.mode !== 'trial' || ctx.race.time > 600 || this.recording.length < 2) return;
    if (this.best && ctx.race.time >= this.best.time) return;
    this.best = { time: ctx.race.time, car: ctx.racers.playerSpecId, poses: this.recording };
    try {
      localStorage.setItem(key, JSON.stringify(this.best));
    } catch {
      /* Use session best. */
    }
  }
}
