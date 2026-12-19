import { EngineVoice, engines } from './Engine';
import { clamp01 } from '../types';
import type { Ctx, System } from '../types';
import { RaceState } from '../types';
import type { Vehicle } from '../car/Vehicle';
import type { CarSpec } from '../car/CarSpecs';

/**
 * Everything is synthesised: per-car engine voices (oscillator stacks shaped
 * by rpm/throttle with turbo whistles and blow-off), tyre squeal, wind,
 * impacts, nitro, a wailing siren, and a small synthwave loop with a
 * feedback-delay arp. The context unlocks on the first user gesture.
 */

export class AudioSys implements System {
  private actx: AudioContext | null = null;
  private master!: GainNode;
  private engineBus!: GainNode;
  private fxBus!: GainNode;
  private musicBus!: GainNode;
  private noiseBuf!: AudioBuffer;
  private playerEngine!: EngineVoice;
  private aiEngines: EngineVoice[] = [];
  private aiTargets: Vehicle[] = [];
  private copEngine: EngineVoice | null = null;
  private squealGain!: GainNode;
  private squealBP!: BiquadFilterNode;
  private windGain!: GainNode;
  private nitroGain!: GainNode;
  private sirenOsc!: OscillatorNode;
  private sirenLfo!: OscillatorNode;
  private sirenGain!: GainNode;
  private musicGainNode!: GainNode;
  private musicTimer = 0;
  private step16 = 0;
  private unlocked = false;
  private started = false;
  preview: CarSpec | null = null;
  revving = false;
  rev = 0;
  private carId = '';
  get rpm() {
    if (!this.preview) return 0;
    const e = engines[this.preview.sound];
    return Math.round(e.idle + (e.limit - e.idle) * this.rev);
  }

  init(ctx: Ctx): void {
    const unlock = () => {
      if (this.unlocked) return;
      this.unlocked = true;
      this.start(ctx);
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    // bus wiring (safe before audio starts; events no-op until unlocked)
    ctx.bus.on('countdown', (n: number) => this.blip(n === 0 ? 880 : 440, 0.12, 0.25));
    ctx.bus.on('collide-wall', (p: { impulse: number }) => this.thump(clamp01(p.impulse / 18)));
    ctx.bus.on('collide-traffic', (p: { impulse: number }) => this.thump(clamp01(p.impulse / 18) * 0.9));
    ctx.bus.on('collide-car', (p: { impulse: number }) => this.thump(clamp01(p.impulse / 16) * 0.8));
    ctx.bus.on('police-hit', (p: { impulse: number }) => this.thump(clamp01(p.impulse / 15) * 0.7));
    ctx.bus.on('nitro-start', () => this.setNitro(true));
    ctx.bus.on('nitro-end', () => this.setNitro(false));
    ctx.bus.on('gear', () => this.blip(1400, 0.03, 0.05));
    ctx.bus.on('ui', () => this.blip(660, 0.04, 0.08));
  }

  private start(ctx: Ctx): void {
    if (this.started) return;
    this.started = true;
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const actx = new AC();
    this.actx = actx;
    actx.resume().catch(() => {
      /* autoplay; the next gesture resumes */
    });

    this.master = actx.createGain();
    this.master.gain.value = ctx.settings.masterVolume;
    const comp = actx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    this.master.connect(comp).connect(actx.destination);
    this.engineBus = actx.createGain();
    this.engineBus.gain.value = 0.9;
    this.fxBus = actx.createGain();
    this.fxBus.gain.value = 0.9;
    this.musicBus = actx.createGain();
    this.musicBus.gain.value = 0.34;
    this.engineBus.connect(this.master);
    this.fxBus.connect(this.master);
    this.musicBus.connect(this.master);

    // shared white noise
    const len = actx.sampleRate * 2;
    this.noiseBuf = actx.createBuffer(1, len, actx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // player engine
    this.playerEngine = new EngineVoice(
      actx,
      ctx.race.racers?.player?.vehicle.spec.sound ?? 'v8t',
      this.engineBus,
      this.noiseBuf,
    );
    // Two AI voices following the nearest rivals.
    this.aiEngines.push(new EngineVoice(actx, 'v8t', this.engineBus, this.noiseBuf));
    this.aiEngines.push(new EngineVoice(actx, 'v12', this.engineBus, this.noiseBuf));

    // tyre squeal
    const sq = actx.createBufferSource();
    sq.buffer = this.noiseBuf;
    sq.loop = true;
    this.squealBP = actx.createBiquadFilter();
    this.squealBP.type = 'bandpass';
    this.squealBP.frequency.value = 900;
    this.squealBP.Q.value = 3.5;
    this.squealGain = actx.createGain();
    this.squealGain.gain.value = 0;
    sq.connect(this.squealBP).connect(this.squealGain).connect(this.fxBus);
    sq.start();

    // wind
    const wnd = actx.createBufferSource();
    wnd.buffer = this.noiseBuf;
    wnd.loop = true;
    const wlp = actx.createBiquadFilter();
    wlp.type = 'lowpass';
    wlp.frequency.value = 500;
    this.windGain = actx.createGain();
    this.windGain.gain.value = 0;
    wnd.connect(wlp).connect(this.windGain).connect(this.fxBus);
    wnd.start();
    this.windLP = wlp;

    // nitro
    const nz = actx.createBufferSource();
    nz.buffer = this.noiseBuf;
    nz.loop = true;
    const nzHP = actx.createBiquadFilter();
    nzHP.type = 'highpass';
    nzHP.frequency.value = 900;
    this.nitroGain = actx.createGain();
    this.nitroGain.gain.value = 0;
    nz.connect(nzHP).connect(this.nitroGain).connect(this.fxBus);
    nz.start();

    // siren: wail LFO on a triangle
    this.sirenOsc = actx.createOscillator();
    this.sirenOsc.type = 'triangle';
    this.sirenOsc.frequency.value = 700;
    this.sirenLfo = actx.createOscillator();
    this.sirenLfo.type = 'sine';
    this.sirenLfo.frequency.value = 0.16;
    const lfoAmt = actx.createGain();
    lfoAmt.gain.value = 220;
    this.sirenLfo.connect(lfoAmt).connect(this.sirenOsc.frequency);
    this.sirenGain = actx.createGain();
    this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenGain).connect(this.fxBus);
    this.sirenOsc.start();
    this.sirenLfo.start();

    this.musicGainNode = this.musicBus;
    this.step16 = 0;
    this.musicTimer = actx.currentTime + 0.1;
  }

  private windLP!: BiquadFilterNode;
  private nitroOn = false;

  private blip(freq: number, dur: number, vol: number): void {
    if (!this.actx) return;
    const t = this.actx.currentTime;
    const o = this.actx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const g = this.actx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.fxBus);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private thump(strength: number): void {
    if (!this.actx) return;
    const t = this.actx.currentTime;
    const s = clamp01(strength);
    const o = this.actx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(120 + s * 60, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.16);
    const g = this.actx.createGain();
    g.gain.setValueAtTime(0.55 * s, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(this.fxBus);
    o.start(t);
    o.stop(t + 0.25);
    const n = this.actx.createBufferSource();
    n.buffer = this.noiseBuf;
    const lp = this.actx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    const ng = this.actx.createGain();
    ng.gain.setValueAtTime(0.4 * s, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    n.connect(lp).connect(ng).connect(this.fxBus);
    n.start(t);
    n.stop(t + 0.32);
  }

  private setNitro(on: boolean): void {
    this.nitroOn = on;
  }

  update(ctx: Ctx, dt: number): void {
    if (!this.actx) return;
    const actx = this.actx;
    const t = actx.currentTime;
    this.master.gain.setTargetAtTime(
      ctx.race.state === RaceState.Paused || document.hidden ? 0 : ctx.settings.masterVolume,
      t,
      0.06,
    );
    this.musicBus.gain.setTargetAtTime(ctx.settings.music ? (this.preview ? 0.055 : 0.28) : 0, t, 0.1);

    const player = ctx.race.racers?.player;
    if (!player) return;
    const v = player.vehicle;
    const st = v.st;

    // player engine
    const racing = ctx.race.state === RaceState.Racing;
    const engine = this.preview ?? v.spec;
    if (this.carId !== engine.id) {
      this.carId = engine.id;
      this.rev = 0;
    }
    if (this.playerEngine.type !== engine.sound) {
      this.playerEngine.dispose();
      this.playerEngine = new EngineVoice(actx, engine.sound, this.engineBus, this.noiseBuf);
    }
    const profile = engines[engine.sound];
    this.rev +=
      ((this.revving ? 1.12 : 0) - this.rev) *
      (1 - Math.exp(-dt / (profile.inertia * (this.revving ? 1 : 1.6))));
    if (this.rev > 0.99) this.rev = 0.942;
    this.playerEngine.update(
      this.preview ? this.rev : racing ? st.rpm01 : 0,
      this.preview ? Number(this.revving) : racing ? v.input.throttle : 0,
      this.preview ? 0.8 : racing ? 0.74 : 0,
      dt,
      racing && st.nitroActive,
    );
    // nitro events are edge-driven from the vehicle state here
    if (st.nitroActive && !this.nitroOn) {
      this.nitroOn = true;
      ctx.bus.emit('nitro-start', undefined);
    } else if (!st.nitroActive && this.nitroOn) {
      this.nitroOn = false;
      ctx.bus.emit('nitro-end', undefined);
    }
    this.nitroGain.gain.setTargetAtTime(this.nitroOn && racing ? 0.13 : 0, t, this.nitroOn ? 0.05 : 0.2);

    // AI engines

    if (racing) this.aiRetarget(ctx);
    for (let i = 0; i < this.aiEngines.length; i++) {
      const target = this.aiTargets[i];
      if (!target || !racing) {
        this.aiEngines[i].update(0.05, 0, 0, dt, false);
        continue;
      }
      if (this.aiEngines[i].type !== target.spec.sound) {
        this.aiEngines[i].dispose();
        this.aiEngines[i] = new EngineVoice(actx, target.spec.sound, this.engineBus, this.noiseBuf);
      }
      const dist = target.position.distanceTo(v.position);
      const vol = clamp01(1 - dist / 120) ** 1.4 * 0.4;
      this.aiEngines[i].update(
        Math.max(target.st.rpm01, 0.05),
        target.input.throttle,
        vol,
        dt,
        target.st.nitroActive,
      );
    }

    // cop engine
    const police = ctx.police;
    const copNear = police.nearestDist;
    if (racing && police.heat >= 1 && copNear < 240) {
      if (!this.copEngine) {
        this.copEngine = new EngineVoice(actx, 'v8t', this.engineBus, this.noiseBuf);
      }
      const vol = clamp01(1 - copNear / 240) ** 1.3 * 0.5;
      const rpm = clamp01(0.25 + (police.units.find((u) => u.active)?.vehicle.st.rpm01 ?? 0.4));
      this.copEngine.update(Math.max(rpm, 0.1), 1, vol, dt, false);
    } else if (this.copEngine) {
      this.copEngine.update(0.1, 0, 0, dt, false);
    }

    // siren
    const sirenVol =
      police.heat >= 1 && copNear < 280 && racing ? clamp01(1 - copNear / 280) ** 1.5 * 0.34 : 0;
    this.sirenGain.gain.setTargetAtTime(sirenVol, t, 0.2);

    // tyres
    const slip =
      Number(racing) * clamp01(Math.abs(st.slipAngle) * 2.6 - 0.18) * clamp01(Math.abs(st.speed) / 14);
    this.squealGain.gain.setTargetAtTime(slip * 0.24, t, 0.05);
    this.squealBP.frequency.setTargetAtTime(760 + slip * 700, t, 0.08);

    // wind
    const spd = racing ? clamp01(Math.abs(st.speed) / 95) : 0;
    this.windGain.gain.setTargetAtTime(spd * spd * 0.22, t, 0.15);
    this.windLP.frequency.setTargetAtTime(320 + spd * 900, t, 0.2);

    // music scheduler (synthwave, 84 BPM 16ths)
    if (this.musicTimer < t) this.musicTimer = t + 0.05;
    const sixteenth = 60 / 84 / 4;
    while (this.musicTimer < t + 0.3) {
      this.scheduleMusic(this.musicTimer, this.step16);
      this.step16 = (this.step16 + 1) % 256;
      this.musicTimer += sixteenth;
    }
  }

  private aiRetarget(ctx: Ctx): void {
    const player = ctx.race.racers.player;
    if (!player) return;
    const sorted = ctx.race.racers.list
      .filter((r) => !r.isPlayer)
      .sort(
        (a, b) =>
          a.vehicle.position.distanceTo(player.vehicle.position) -
          b.vehicle.position.distanceTo(player.vehicle.position),
      );
    this.aiTargets = sorted.slice(0, 2).map((r) => r.vehicle);
  }

  // ------------------------------------------------------------- music ----

  private scheduleMusic(when: number, step: number): void {
    const actx = this.actx!;
    // A minor: Am - F - G - Am over 4 bars
    const bar = Math.floor(step / 16) % 4;
    const roots = [55, 55, 65.41, 49]; // A1 A1 C2 G1
    const root = roots[bar];
    const beat = step % 16;

    // kick on quarters
    if (beat % 4 === 0) {
      const o = actx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(140, when);
      o.frequency.exponentialRampToValueAtTime(42, when + 0.12);
      const g = actx.createGain();
      g.gain.setValueAtTime(0.5, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.22);
      o.connect(g).connect(this.musicBus);
      o.start(when);
      o.stop(when + 0.25);
    }
    // bass: 8ths with octave bounce
    if (beat % 2 === 0) {
      const oct = beat % 8 === 4 ? 2 : 1;
      const o = actx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = root * oct;
      const lp = actx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 320;
      const g = actx.createGain();
      g.gain.setValueAtTime(0.0, when);
      g.gain.linearRampToValueAtTime(0.24, when + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.24);
      o.connect(lp).connect(g).connect(this.musicBus);
      o.start(when);
      o.stop(when + 0.28);
    }
    // arp: 16ths on chord tones through a feedback delay
    if (beat % 2 === 1 || beat % 4 === 2) {
      const chord = bar === 2 ? [196, 261.6, 392] : bar === 1 ? [174.6, 220, 349.2] : [220, 261.6, 440];
      const note = chord[(step * 3) % chord.length];
      const o = actx.createOscillator();
      o.type = 'square';
      o.frequency.value = note;
      const g = actx.createGain();
      g.gain.setValueAtTime(0.06, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.16);
      o.connect(g).connect(this.musicBus);
      // one shared delay for space
      if (!this.delay) {
        this.delay = actx.createDelay(0.5);
        this.delay.delayTime.value = 0.214;
        this.delayFB = actx.createGain();
        this.delayFB.gain.value = 0.32;
        this.delay.connect(this.delayFB).connect(this.delay);
        this.delay.connect(this.musicBus);
      }
      g.connect(this.delay);
      o.start(when);
      o.stop(when + 0.2);
    }
  }

  private delay: DelayNode | null = null;
  private delayFB: GainNode | null = null;

  resize(_w: number, _h: number): void {
    /* not audio reactive */
  }
  dispose(): void {
    this.actx?.close().catch(() => {
      /* fine */
    });
  }
}
