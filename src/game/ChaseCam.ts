import * as THREE from 'three';
import { clamp, lerp, smooth, wrapAngle, RaceState, BASE_TOP_SPEED } from '../types';
import type { Ctx, System } from '../types';

export type CamMode = 'chase' | 'near' | 'far';

/** Smooth the car-relative boom so camera lag doesn't grow with road speed. */
export class ChaseCam implements System {
  mode: CamMode = 'chase';
  private camYaw = 0;
  private fov = 56;
  private height = 2;
  private distance = 6;
  private shakeAmt = 0;
  private state = RaceState.Menu;
  private ground = 0;
  private target = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private reversed = false;
  orbit = 0;

  cycleMode(): void {
    this.mode = this.mode === 'chase' ? 'near' : this.mode === 'near' ? 'far' : 'chase';
  }

  shake(amount: number): void {
    this.shakeAmt = Math.min(1, this.shakeAmt + amount);
  }

  update(ctx: Ctx, dt: number): void {
    const cam = ctx.camera;
    const v = ctx.racers.player.vehicle;
    const pos = v.position;
    const menu = ctx.race.state === RaceState.Menu;
    const portrait = cam.aspect < 1;
    const reverse = !menu && ctx.input.state.lookBack;
    const cut =
      this.state === RaceState.Menu ||
      this.state === RaceState.Results ||
      this.state === RaceState.Paused ||
      reverse !== this.reversed ||
      (ctx.race.state === RaceState.Countdown && this.state !== RaceState.Countdown) ||
      ctx.input.state.resetPressed;
    this.reversed = reverse;
    this.state = ctx.race.state;
    const sf = clamp(Math.abs(v.st.speed) / BASE_TOP_SPEED, 0, 1.25);
    const floor = ctx.track.groundAt(pos, v.hintT);
    const y = Math.max(pos.y - 0.52, floor);
    this.ground = cut ? y : lerp(this.ground, y, smooth(14, dt));

    if (menu) {
      const angle = v.yaw - 0.78 + this.orbit + Math.sin(ctx.time * 0.32) * 0.12;
      this.dir.set(Math.sin(angle), 0, Math.cos(angle));
      const r = 7.6;
      cam.position.copy(pos).addScaledVector(this.dir, -r);
      cam.position.y = y + 1.4 + (r - 6.4) * 0.12;
      this.target.copy(pos).y = y + 0.65;
      // Keep the orbit inside the barriers on narrow screens.
      const frameWidth = portrait ? 6 : 8.9;
      this.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(frameWidth / (2 * r * cam.aspect)));
      cam.setViewOffset(
        ctx.width,
        ctx.height,
        portrait ? 0 : -ctx.width * 0.15,
        portrait ? ctx.height * 0.145 : 0,
        ctx.width,
        ctx.height,
      );
    } else {
      if (cam.view?.enabled) cam.clearViewOffset();
      const velYaw = v.st.speed > 6 ? Math.atan2(v.velocity.x, v.velocity.z) : v.yaw;
      const yaw = v.yaw + wrapAngle(velYaw - v.yaw) * 0.58;
      this.camYaw = cut ? yaw : this.camYaw + wrapAngle(yaw - this.camYaw) * smooth(13, dt);
      const near = this.mode === 'near',
        far = this.mode === 'far';
      const dist = (reverse ? 5.6 : near ? 5.35 : far ? 8.8 : 6.58) + sf * 0.65 + (portrait ? 1.9 : 0);
      // Raise the boom above the light bars when an interceptor is on the bumper.
      const clearance = reverse ? 0 : clamp((10 - ctx.police.nearestDist) / 6, 0, 1);
      const height = (reverse ? 1.72 : near ? 1.65 : far ? 3.6 : 2.38) + sf * 0.27 + clearance * 0.74;
      const k = cut ? 1 : smooth(7, dt);
      this.height = lerp(this.height, height, k);
      this.distance = lerp(this.distance, dist, k);
      this.fov = lerp(this.fov, (portrait ? 75 : near ? 54 : 56) + sf * 9 + ctx.fovPunch * 6, k);
      this.dir.set(Math.sin(this.camYaw), 0, Math.cos(this.camYaw)).multiplyScalar(reverse ? -1 : 1);
      cam.position.copy(pos).addScaledVector(this.dir, -this.distance);
      const behind = ctx.track.groundAt(cam.position, v.hintT);
      const rise = ctx.track.open ? clamp(behind - floor, -1.35, 1.35) : 0;
      cam.position.y = Math.max(this.ground + this.height + rise, behind + 0.7);
      this.target.copy(pos).addScaledVector(this.dir, 6);
      this.target.y =
        this.ground +
        (near ? 0.74 : far ? 1.18 : 1.03) -
        clearance * 0.53 +
        clamp(ctx.track.groundAt(this.target, v.hintT) - floor, -0.7, 0.7);
      if (cut) this.shakeAmt = 0;
      this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.6);
      cam.position.x += (Math.random() - 0.5) * this.shakeAmt * 0.2;
      cam.position.y += (Math.random() - 0.5) * this.shakeAmt * 0.15;
    }
    cam.fov = this.fov;
    cam.updateProjectionMatrix();
    cam.lookAt(this.target);
    if (!menu) cam.rotation.z += -v.st.bodyRoll * 0.32;
  }
}
