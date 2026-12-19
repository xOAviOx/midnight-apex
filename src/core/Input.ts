import { clamp, clamp01 } from '../types';

export interface InputState {
  steer: number;        // -1..1, + = right
  throttle: number;     // 0..1
  brake: number;        // 0..1
  handbrake: boolean;
  nitro: boolean;
  lookBack: boolean;
  pausePressed: boolean;
  confirmPressed: boolean;
  backPressed: boolean;
  resetPressed: boolean;
  cameraPressed: boolean;
}

const STEER_RATE = 23;   // units/s building lock
const STEER_CROSS = 36;   // crossing centre or unwinding
const STICK_DEAD = 0.09;
const STICK_SAT = 0.95;
const STICK_EXP = 1.04;

/** Keyboard + gamepad input. Analogue sticks use a small dead zone and a near-linear response. */
export class Input {
  readonly state: InputState = {
    steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false, lookBack: false,
    pausePressed: false, confirmPressed: false, backPressed: false,
    resetPressed: false, cameraPressed: false,
  };

  private keys = new Set<string>();
  private pressed = new Set<string>();
  private prevPadConfirm = false;
  private prevPadBack = false;
  private prevPadPause = false;

  constructor() {
    window.addEventListener('keydown', (e) => this.key(e, true), { passive: false });
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => { this.keys.clear(); });
  }

  touch(code:string,down:boolean) {
    if(down) this.keys.add(code);
    else this.keys.delete(code);
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (down && e.target instanceof Element && e.target.closest('dialog')) return;
    const code = e.code;
    const onButton = e.target instanceof HTMLElement && e.target.tagName === 'BUTTON';
    if (code === 'Space' || code.startsWith('Arrow')) {
      if (!onButton) e.preventDefault();
    }
    if (down) {
      if (!this.keys.has(code)) this.pressed.add(code);
      this.keys.add(code);
    } else {
      this.keys.delete(code);
    }
  }

  update(_dt: number): void {
    const s = this.state;
    const k = this.keys;
    const held = (...codes) => codes.some((c) => k.has(c));

    // --- digital steering ramps (frame-rate independent) ---
    const digital = (held('ArrowRight', 'KeyD') ? 1 : 0) - (held('ArrowLeft', 'KeyA') ? 1 : 0);
    let stick = 0;
    let padThrottle = 0, padBrake = 0;
    let padHandbrake = false, padNitro = false, padLook = false;
    let padConfirm = false, padBack = false, padPause = false;
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad) continue;
      const ax = pad.axes[0] ?? 0;
      const mag = Math.min(Math.abs(ax), STICK_SAT);
      if (mag > STICK_DEAD) {
        const shaped = Math.sign(ax) *
          Math.pow((mag - STICK_DEAD) / (STICK_SAT - STICK_DEAD), STICK_EXP);
        if (Math.abs(shaped) > Math.abs(stick)) stick = clamp(shaped, -1, 1);
      }
      padThrottle = Math.max(padThrottle, clamp01(pad.buttons[7]?.value ?? 0));
      padBrake = Math.max(padBrake, clamp01(pad.buttons[6]?.value ?? 0));
      if (pad.buttons[0]?.pressed) padHandbrake = true;   // A
      if (pad.buttons[2]?.pressed) padNitro = true;       // X
      if (pad.buttons[1]?.pressed) padLook = true;       // B
      padConfirm = padConfirm || !!pad.buttons[0]?.pressed;
      padBack = padBack || !!pad.buttons[1]?.pressed;
      padPause = padPause || !!pad.buttons[9]?.pressed;
      break; // first pad only
    }

    if (stick !== 0) {
      s.steer = stick;
    } else {
      const crossing = s.steer !== 0 && Math.sign(digital) !== Math.sign(s.steer);
      const rate = (crossing || digital === 0 ? STEER_CROSS : STEER_RATE) * _dt;
      const delta = digital - s.steer;
      s.steer += delta < -rate ? -rate : delta > rate ? rate : delta;
      s.steer = Math.abs(s.steer) < 1e-4 ? 0 : s.steer;
    }

    s.throttle = Math.max(held('ArrowUp', 'KeyW') ? 1 : 0, padThrottle);
    s.brake = Math.max(held('ArrowDown', 'KeyS') ? 1 : 0, padBrake);
    s.handbrake = held('Space') || padHandbrake;
    s.nitro = held('ShiftLeft', 'ShiftRight') || padNitro;
    s.lookBack = held('KeyQ') || padLook;

    // --- edges ---
    const p = this.pressed;
    const edge = (...codes) => codes.some((c) => p.has(c));
    s.pausePressed = edge('Escape', 'KeyP') || (padPause && !this.prevPadPause);
    this.prevPadPause = padPause;
    s.confirmPressed = edge('Enter', 'Space', 'KeyE', 'NumpadEnter') || (padConfirm && !this.prevPadConfirm);
    this.prevPadConfirm = padConfirm;
    s.backPressed = edge('Backspace', 'Delete') || (padBack && !this.prevPadBack);
    this.prevPadBack = padBack;
    s.resetPressed = edge('KeyR');
    s.cameraPressed = edge('KeyC');
    this.pressed.clear();
  }
}
