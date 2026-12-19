import { clamp01 } from '../types';
import type { CarSpec } from '../car/CarSpecs';

type Sound = CarSpec['sound'];
// One cycle is two crankshaft turns. The weights describe the relative
// strength of each firing pulse reaching the listener at the tailpipes.
export const engines = {
  w16: {
    label: '8.0 L   Quad-turbo W16',
    idle: 740,
    limit: 6900,
    pulses: [1, 0.33, 0.63, 0.28, 0.71, 0.24, 0.61, 0.39, 1, 0.49, 0.5, 0.24, 0.83, 0.41, 0.78, 0.37],
    res: 118,
    damping: 1.7,
    boost: 1,
    inertia: 0.34,
  },
  v12: {
    label: '6.5 L   V12',
    idle: 1050,
    limit: 8750,
    pulses: [1, 0.53, 0.85, 0.62, 0.96, 0.68, 0.9, 0.71, 1, 0.55, 0.83, 0.5],
    res: 532,
    damping: 0.73,
    boost: 0,
    inertia: 0.23,
  },
  v8t: {
    label: '4.0 L   Twin-turbo V8',
    idle: 810,
    limit: 7800,
    pulses: [1, 0.26, 0.54, 1, 0.48, 0.9, 0.88, 0.29],
    res: 168,
    damping: 1.35,
    boost: 0.66,
    inertia: 0.3,
  },
  v10: {
    label: '5.2 L   V10',
    idle: 1120,
    limit: 9100,
    pulses: [1, 0.3, 0.72, 0.49, 0.91, 0.37, 0.85, 0.35, 0.76, 0.36],
    res: 384,
    damping: 0.8,
    boost: 0,
    inertia: 0.19,
  },
  i6t: {
    label: '3.0 L   Twin-turbo I6',
    idle: 870,
    limit: 8200,
    pulses: [1, 0.71, 0.85, 0.66, 0.9, 0.82],
    res: 257,
    damping: 1,
    boost: 0.91,
    inertia: 0.26,
  },
  flat6: {
    label: '3.8 L   Turbo flat-six',
    idle: 940,
    limit: 7400,
    pulses: [1, 0.25, 0.57, 0.93, 0.31, 0.73],
    res: 153,
    damping: 1.16,
    boost: 0.55,
    inertia: 0.28,
  },
} satisfies Record<Sound, unknown>;

// Exhaust timing, resonance and throttle response vary by engine layout.
// Pulse offsets are expressed as fractions of the typical firing interval.
const character = {
  w16: { rumble: 0.33, pitch: 73, rough: 13, intake: 910, timing: [0.02, 0, -0.04, 0.03], crackle: 2 },
  v12: { rumble: 0.09, pitch: 214, rough: 6, intake: 2540, timing: [0.02, -0.017], crackle: 3 },
  v8t: {
    rumble: 0.52,
    pitch: 89,
    rough: 24,
    intake: 1340,
    timing: [0.09, -0.19, 0.12, -0.07, 0.24, -0.08, -0.15, 0.17],
    crackle: 4,
  },
  v10: { rumble: 0.17, pitch: 270, rough: 10, intake: 3140, timing: [-0.061, 0.061], crackle: 3 },
  i6t: { rumble: 0.25, pitch: 156, rough: 8, intake: 1860, timing: [-0.018, 0.023, 0], crackle: 1 },
  flat6: {
    rumble: 0.51,
    pitch: 113,
    rough: 19,
    intake: 1180,
    timing: [0.11, -0.14, 0.15, -0.086, 0.092, -0.138],
    crackle: 2,
  },
} satisfies Record<Sound, unknown>;
function pressureWave(ac: AudioContext, type: Sound, bank: number) {
  const p = engines[type],
    n = p.pulses.length;
  const re = new Float32Array(100),
    im = new Float32Array(100);
  for (let k = 1; k < 100; k++) {
    for (const [i, amp] of p.pulses.entries()) {
      const timing = character[type].timing;
      const lag = timing[i % timing.length];
      const phase = (2 * Math.PI * k * (i + lag + (bank ? Math.sin(i * 13) * 0.052 : 0))) / n;
      const wt = bank ? (i % 2 ? 0.12 : amp) : amp;
      const rolloff = Math.exp((-k * p.damping) / (n * (bank ? 1.13 : 2.8)));
      re[k] += Math.cos(phase) * wt * rolloff;
      im[k] += Math.sin(phase) * wt * rolloff;
    }
  }
  return ac.createPeriodicWave(re, im);
}
export class EngineVoice {
  private tracks: AudioScheduledSourceNode[] = [];
  private banks: OscillatorNode[] = [];
  private bus: GainNode;
  private pipe: BiquadFilterNode;
  private body: GainNode;
  private intake: BiquadFilterNode;
  private hiss: GainNode;
  private compressor: OscillatorNode;
  private whistle: GainNode;
  private tail: BiquadFilterNode;
  private growl: BiquadFilterNode;
  private bass: GainNode;
  private jitter: GainNode;
  private cutoff = 0;
  private lastThrottle = 0;
  private previous = 0;
  private shift = 0;
  private spool = 0;
  private speed = 0;
  constructor(
    private ac: AudioContext,
    readonly type: Sound,
    private dest: AudioNode,
    private noise: AudioBuffer,
  ) {
    const p = engines[type],
      ch = character[type];
    this.bus = ac.createGain();
    this.bus.gain.value = 0;
    this.bus.connect(dest);
    this.pipe = ac.createBiquadFilter();
    this.pipe.type = 'lowpass';
    this.pipe.Q.value = 0.25;
    this.tail = ac.createBiquadFilter();
    this.tail.type = 'peaking';
    this.tail.frequency.value = p.res;
    this.tail.Q.value = 1.06;
    this.tail.gain.value = 4;
    this.body = ac.createGain();
    this.body.gain.value = 0;
    this.pipe.connect(this.tail).connect(this.body).connect(this.bus);
    for (let i = 0; i < 2; i++) {
      const osc = ac.createOscillator(),
        mix = ac.createGain();
      osc.setPeriodicWave(pressureWave(ac, type, i));
      osc.frequency.value = p.idle / 120;
      mix.gain.value = i ? 0.44 + ch.rumble * 0.4 : 0.78;
      osc.connect(mix).connect(this.pipe);
      osc.start();
      this.banks.push(osc);
      this.tracks.push(osc);
    }
    const n = ac.createBufferSource();
    n.buffer = noise;
    n.loop = true;
    // The intake noise modulates both banks. Small irregular variations in
    // the firing interval break up steady tones, especially under load.
    const turbulence = ac.createBiquadFilter();
    turbulence.frequency.value = 135;
    this.jitter = ac.createGain();
    this.jitter.gain.value = ch.rough;
    n.connect(turbulence).connect(this.jitter);
    for (const osc of this.banks) this.jitter.connect(osc.detune);
    this.growl = ac.createBiquadFilter();
    this.growl.type = 'bandpass';
    this.growl.Q.value = 1.5;
    this.bass = ac.createGain();
    this.bass.gain.value = 0;
    n.connect(this.growl).connect(this.bass).connect(this.bus);
    // Emphasise the pressure at the exhaust valves in the low-frequency bed.
    const pressure = ac.createGain();
    pressure.gain.value = ch.rumble * 1.9;
    this.banks[1].connect(pressure).connect(this.bass.gain);
    this.intake = ac.createBiquadFilter();
    this.intake.type = 'bandpass';
    this.intake.Q.value = 0.85;
    this.hiss = ac.createGain();
    this.hiss.gain.value = 0;
    n.connect(this.intake).connect(this.hiss).connect(this.bus);
    n.start();
    this.tracks.push(n);
    this.compressor = ac.createOscillator();
    this.whistle = ac.createGain();
    this.whistle.gain.value = 0;
    this.compressor.connect(this.whistle).connect(this.bus);
    this.compressor.start();
    this.tracks.push(this.compressor);
  }
  private transient(amount: number, turbo: boolean, delay = 0) {
    const ac = this.ac,
      t = ac.currentTime + delay;
    const n = ac.createBufferSource(),
      g = ac.createGain(),
      bp = ac.createBiquadFilter();
    n.buffer = this.noise;
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(turbo ? 4800 : 720, t);
    const end = t + (turbo ? 0.42 : 0.135);
    bp.frequency.exponentialRampToValueAtTime(turbo ? 1350 : 63, end);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(amount, t + 0.004);
    if (turbo)
      for (let i = 1; i <= 4; i++) {
        g.gain.linearRampToValueAtTime(0.004, t + i * 0.072 - 0.017);
        g.gain.linearRampToValueAtTime(amount * (1 - 0.207 * i), t + i * 0.072);
      }
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    n.connect(bp).connect(g).connect(this.bus);
    n.start(t);
    n.stop(end);
  }
  update(rpm01: number, throttle: number, vol: number, dt: number, nitro: boolean) {
    const p = engines[this.type],
      ch = character[this.type],
      t = this.ac.currentTime;
    const rpm = clamp01(rpm01);
    if (this.previous - rpm > 0.135 && throttle > 0.45) {
      this.shift = 0.087;
      if (vol > 0.1) this.transient(0.75, false);
    }
    if (this.lastThrottle > 0.48 && throttle < 0.2 && this.previous > 0.42 && vol > 0.1) {
      if (p.boost) this.transient(0.72 * p.boost, true);
      for (let i = 0; i < ch.crackle; i++)
        this.transient((0.91 - i * 0.138) * this.previous, false, 0.076 + i * 0.095 + Math.random() * 0.03);
    }
    this.shift = Math.max(0, this.shift - dt);
    if (rpm > 0.96 && throttle > 0.9) this.cutoff = (this.cutoff + dt) % (0.08 + p.inertia * 0.09);
    else this.cutoff = 0;
    const cut = this.cutoff > 0.061 || this.shift > 0;
    const demand = cut ? 0 : throttle;
    this.previous = rpm;
    this.lastThrottle = throttle;
    this.spool += (rpm * demand - this.spool) * (1 - Math.exp(-dt * (demand ? 5 : 9)));
    this.speed += (rpm - this.speed) * (1 - Math.exp(-dt * 28));
    const idle = (1 - rpm) * (0.013 * Math.sin(t * 18) + 0.008 * Math.sin(t * 33));
    const hz = ((p.idle + this.speed * (p.limit - p.idle)) * (1 + idle)) / 120;
    this.banks.forEach((osc, i) => osc.frequency.setTargetAtTime(hz * (1 + i * 0.0028), t, 0.019));
    this.growl.frequency.setTargetAtTime(ch.pitch * (1 + 1.7 * rpm), t, 0.035);
    this.bass.gain.setTargetAtTime((0.43 + 0.65 * demand + 0.275 * rpm) * (1 + ch.rumble), t, 0.033);
    this.jitter.gain.setTargetAtTime(ch.rough * (3.5 + 4.4 * demand + 1.6 * rpm), t, 0.04);
    this.bus.gain.setTargetAtTime(vol, t, 0.035);
    this.body.gain.setTargetAtTime(
      (0.25 + demand * 0.36 + rpm * 0.14 + (nitro ? 0.1 : 0)) * (cut ? 0.28 : 1),
      t,
      0.009,
    );
    this.pipe.frequency.setTargetAtTime((360 + demand * 940 + rpm * 3850) / p.damping, t, 0.044);
    this.tail.frequency.setTargetAtTime(p.res * (1 + rpm * 0.52), t, 0.05);
    this.intake.frequency.setTargetAtTime(205 + rpm * ch.intake, t, 0.045);
    this.hiss.gain.setTargetAtTime(0.067 + rpm * 0.206 + demand * (0.25 + 0.122 * rpm), t, 0.04);
    this.compressor.frequency.setTargetAtTime(1140 + this.spool * 3700, t, 0.06);
    this.whistle.gain.setTargetAtTime(p.boost * 0.042 * this.spool, t, 0.058);
  }
  dispose() {
    const t = this.ac.currentTime;
    this.bus.gain.setTargetAtTime(0, t, 0.01);
    for (const n of this.tracks) n.stop(t + 0.06);
    this.tracks[0].onended = () => this.bus.disconnect();
  }
}
