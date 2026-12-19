import { CARS, type CarSpec } from '../car/CarSpecs';
import { engines } from '../audio/Engine';
import {
  paints,
  finishes,
  vinyls,
  kits,
  rims,
  alloys,
  spoilers,
  type Look,
  currentLook,
  saveLook,
  factory,
} from '../car/Custom';
import { icon } from './Icons';
import './garage.css';

const tabs = ['Paint', 'Vinyls', 'Body kits', 'Rims', 'Spoilers', 'Specs'];
const angles = [0.78, 1.57, 2.33, 0.04];
const el = (id: string) => document.getElementById(id)!;
const pad = (n: number) => String(n).padStart(2, '0');
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const wheelIcon = (k: number) => {
  const n = [10, 6, 5, 12, 10, 5][k];
  const path = [
    'M-1 0L0 -12',
    'M0 0V-12',
    'M0 0V-5L-3 -12M0 -5L3 -12',
    'M0 0Q0 -7 4 -12',
    'M0 0L4 -12M0 0L-4 -12',
    'M0 0L-1 -12',
  ][k];
  return `<svg viewBox="-14 -14 28 28" fill="none" stroke="currentColor"><circle r="12" stroke-width="2"/><circle r="2.8" fill="currentColor"/>${Array.from({ length: n }, (_, i) => `<path d="${path}" stroke-width="${[1.65, 3, 1.6, 2.1, 1, 4.5][k]}" transform="rotate(${(i * 360) / n})"/>`).join('')}</svg>`;
};
const graphics = [
  'M3 20L27 4',
  'M2 9H28M2 15H28',
  'M1 4H10L29 19H12L19 16Z',
  'M0 12H30M21 12A6 6 0 1 0 9 12A6 6 0 1 0 21 12Z',
  'M0 20L9 4H13L4 20ZM9 20L18 4H22L13 20ZM18 20L27 4H30L22 20Z',
  'M3 6H9M13 6H17M22 6H24M8 12H14M18 12H22M27 12H29M3 18H9M13 18H17M22 18H24',
];
export class Garage {
  spec = CARS[0];
  look = factory(this.spec);
  revision = 0;
  yaw = angles[0];
  pitch = 0.15;
  zoom = 1;
  private page = 0;
  private history: Look[] = [];
  private held = false;
  private until = 0;
  private persistent = true;
  get revving() {
    return this.held || this.until > performance.now();
  }
  private view(i: number) {
    this.yaw = angles[i];
    this.pitch = [0.136, 0.084, 0.135, 0.116][i];
    this.zoom = 1;
  }
  mount(root: HTMLElement) {
    root.innerHTML = `<div class="g-heading">
  <div class="g-top">${icon('garage')} Garage <span id="number"></span></div>
  <h1 id="model"></h1><div id="spec"></div></div>
  <div class="tools"><button id="rev" title="Hold R or press and hold to rev" aria-label="Rev engine">${icon('sound')}<span>Rev engine <b>R</b></span><strong id="garage-rpm"></strong><i></i></button>
  <button data-a="close" aria-label="Back" class="tool">${icon('close')}</button></div>
  <div class="g-nav"><button class="tool" data-a="prev" aria-label="Previous car">${icon('prev')}</button>
  <button class="tool" data-a="next" aria-label="Next car">${icon('next')}</button></div>
  <div class="g-views"><span>Drag to rotate</span>${['Front ¾', 'Side', 'Rear ¾', 'Front'].map((t, i) => `<button data-view="${i}">${t}</button>`).join('')}<button data-zoom="-1" aria-label="Zoom out">−</button><button data-zoom="1" aria-label="Zoom in">+</button></div>
  <div class="g-dock">
   <div class="g-bar"><div class="g-tabs">${tabs.map((t, i) => `<button data-tab="${i}">${t}</button>`).join('')}</div>
    <div class="g-edit"><span id="g-save"></span><button id="undo">↶ Undo</button><button id="reset-car">Factory reset</button></div>
   </div>
   <div class="g-row"><div id="g-options"></div><button class="action primary" data-a="choose"><span>Select car ${icon('go')}</span></button></div>
  </div>`;
    root.onpointerdown = (e) => {
      if ((e.target as Element).closest('button,input,label,.g-dock')) return;
      root.setPointerCapture(e.pointerId);
    };
    root.onpointermove = (e) => {
      if (!root.hasPointerCapture(e.pointerId)) return;
      this.yaw -= e.movementX * 0.009;
      this.pitch = clamp(this.pitch + e.movementY * 0.004, -0.035, 0.76);
    };
    root.onwheel = (e) => {
      if (!(e.target as Element).closest('.g-dock'))
        this.zoom = clamp(this.zoom * Math.exp(-e.deltaY * 0.001), 0.8, 1.65);
    };
    const rev = el('rev');
    rev.onpointerdown = (e) => {
      rev.setPointerCapture(e.pointerId);
      this.press();
    };
    rev.onlostpointercapture = () => this.release();
    rev.oncontextmenu = (e) => e.preventDefault();
    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyR' || e.code === 'Space') this.release();
    });
    window.addEventListener('blur', () => this.stop());
    root.onclick = (e) => {
      const b = (e.target as Element).closest('button');
      if (!b || b.dataset.a) return;
      b.blur();
      const { view, tab, part, value } = b.dataset;
      if (view) this.view(+view);
      if (b.dataset.zoom) this.zoom = clamp(this.zoom + 0.16 * Number(b.dataset.zoom), 0.8, 1.65);
      if (tab) {
        this.page = +tab;
        this.view([0, 1, 0, 1, 2, 0][this.page]);
        this.draw();
      }
      if (b === rev && e.detail === 0) {
        this.press();
        this.release();
      }
      if (b.id === 'undo' && this.history.length) this.set(this.history.pop()!, true);
      if (b.id === 'reset-car') this.set(factory(this.spec));
      if (part && value) this.set({ ...this.look, [part]: part === 'paint' ? value : Number(value) });
    };
    root.onchange = (e) => {
      const input = e.target as HTMLInputElement;
      if (input.type === 'color') this.set({ ...this.look, [input.name]: input.value });
    };
  }
  press() {
    if (!this.held) this.until = performance.now() + 370;
    this.held = true;
  }
  release() {
    this.held = false;
  }
  stop() {
    this.release();
    this.until = 0;
  }
  update(rpm: number, muted: boolean) {
    const r = el('garage-rpm'),
      text = muted ? 'Muted' : rpm + ' RPM';
    if (r.textContent !== text) r.textContent = text;
    const rev = el('rev');
    rev.style.setProperty('--rpm', String(rpm / engines[this.spec.sound].limit));
    rev.classList.toggle('firing', this.revving);
  }
  show(s: CarSpec, i: number, opening: boolean) {
    this.stop();
    this.spec = s;
    this.look = currentLook(s);
    this.revision++;
    this.history = [];
    if (opening) {
      this.page = 0;
      this.view(0);
    }
    el('number').textContent = pad(i + 1) + ' / ' + pad(CARS.length);
    el('model').textContent = s.name;
    el('spec').textContent = [
      s.brand,
      engines[s.sound].label,
      s.drive,
      Math.round(s.topSpeed * 3.6) + ' km/h',
    ].join('   /   ');
    this.draw();
  }
  private set(v: Look, undo = false) {
    if (JSON.stringify(v) === JSON.stringify(this.look)) return;
    if (!undo) {
      this.history.push(this.look);
      if (this.history.length > 30) this.history.shift();
    }
    this.look = v;
    this.persistent = saveLook(this.spec, v);
    this.revision++;
    this.draw();
  }
  private draw() {
    document
      .querySelectorAll<HTMLElement>('#garage [data-tab]')
      .forEach((b, i) => b.setAttribute('aria-pressed', String(i === this.page)));
    el('g-save').textContent = this.persistent ? (this.history.length ? 'Saved' : '') : 'Session only';
    (el('undo') as HTMLButtonElement).disabled = !this.history.length;
    const s = this.spec,
      l = this.look;
    const pick = (key: 'paint' | 'ink', label: string) =>
      `<label class="g-color" data-custom="${key === 'paint' && !paints.includes(l.paint)}" style="--color:${l[key]}" title="${label}"><input type=color name="${key}" value="${l[key]}" aria-label="${label}"><span>+</span></label>`;
    const tile = (key: keyof Look, v: string | number, label: string, content: string, style = '') =>
      `<button data-part="${key}" data-value="${v}" aria-pressed="${l[key] === v}" title="${label}" aria-label="${label}" style="${style}">${content}</button>`;
    const chips = (key: 'paint' | 'alloy', arr: string[]) =>
      `<div class="g-chips">${arr.map((c, i) => tile(key, key === 'paint' ? c : i, key === 'paint' ? c : ['Silver', 'Graphite', 'Bronze', 'Pearl', 'Black'][i], '', '--color:' + c)).join('')}${key === 'paint' ? pick('paint', 'Custom paint') : ''}</div>`;
    const group = (key: keyof Look, names: string[]) =>
      `<div class="g-parts">${names.map((n, i) => tile(key, i, n, (key === 'rim' ? wheelIcon(i) : key === 'vinyl' ? `<svg viewBox="0 0 30 24"><path d="${graphics[i]}" fill="currentColor" stroke="currentColor" stroke-width="2"/></svg>` : '') + n)).join('')}</div>`;
    const stats = [
      ['Speed', s.statSpeed],
      ['Acceleration', s.statAccel],
      ['Handling', s.statHand],
      ['Nitrous', s.statNitro],
    ]
      .map(([t, v]) => `<div>${t}<div><i style="width:${Number(v) * 100}%"></i></div></div>`)
      .join('');
    el('g-options').innerHTML = [
      chips('paint', paints) + group('finish', finishes),
      group('vinyl', vinyls) + `<div class="g-ink">Vinyl color ${pick('ink', 'Vinyl color')}</div>`,
      group('kit', kits),
      group('rim', rims) + chips('alloy', alloys),
      group('spoiler', spoilers),
      `<div id="stats">${stats}</div>`,
    ][this.page];
  }
}
