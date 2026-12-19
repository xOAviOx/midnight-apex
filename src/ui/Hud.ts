import { CityUI } from './CityUI';
import { roadKm } from '../world/Streets';
import '@fontsource/anton/latin-400.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800-italic.css';
import '@fontsource/barlow-condensed/latin-900-italic.css';
import './hud.css';
import { Garage } from './Garage';
import { CARS } from '../car/CarSpecs';
import { RaceState, type RaceMode, type Ctx, type System } from '../types';
import { icon } from './Icons';

interface HudCallbacks {
  onStart(mode: RaceMode): void;
  onCarChange(): void;
  onRestart(): void;
  onMenu(): void;
  onResume(): void;
}

const modes = ['career', 'roam', 'circuit', 'pursuit', 'trial', 'garage'] as const;
const labels = ['Career', 'Free roam', 'Circuit race', 'Police pursuit', 'Time trial', 'Garage'];
const read = (k: string) => {
  try {
    return localStorage.getItem('apex.' + k);
  } catch {
    return null;
  }
};
const save = (k: string, v: string) => {
  try {
    localStorage.setItem('apex.' + k, v);
  } catch {}
};
const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
const clock = (s: number) => `${pad(s / 60)}:${pad(s % 60)}.${pad((s * 100) % 100)}`;
const el = (id: string) => document.getElementById(id)!;
const txt = (id: string, value: string) => {
  const n = el(id);
  if (n.textContent !== value) n.textContent = value;
};
const tool = (key: Parameters<typeof icon>[0], title: string) =>
  `<button class="tool" data-a="${key}" aria-label="${title}" title="${title}">${icon(key)}</button>`;
const close = tool('close', 'Back');
const action = (key: string, label: string, primary = false) =>
  `<button class="action ${primary ? 'primary' : ''}" data-a="${key}"><span>${label}</span></button>`;
const controls = [
  ['W / ↑', 'Accelerate'],
  ['S / ↓', 'Brake & reverse'],
  ['A D / ← →', 'Steer'],
  ['Shift', 'Nitrous'],
  ['Space', 'Handbrake'],
  ['Q', 'Look back'],
  ['C', 'Change camera'],
  ['R', 'Reset car'],
  ['M / E', 'Map / Enter event'],
  ['H', 'Start chase in city'],
  ['Esc', 'Pause'],
];
const wordmark = `<svg class="logo" viewBox="0 0 440 204" role="img" aria-label="Midnight Apex">
  <defs><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".5 .85" numOctaves="3" stitchTiles="stitch"/>
    <feColorMatrix type="saturate" values="0"/><feComponentTransfer>
    <feFuncR type="linear" slope="3.6" intercept="-0.55"/><feFuncG type="linear" slope="3.6" intercept="-0.55"/><feFuncB type="linear" slope="3.6" intercept="-0.55"/></feComponentTransfer>
  </filter><mask id="wear"><rect width="100%" height="100%" fill="white"/><rect width="100%" height="100%" filter="url(#grain)" opacity=".78"/></mask></defs>
  <g transform="translate(57 0) skewX(-16)" mask="url(#wear)">
    <text y="87" x="0" textLength="378" lengthAdjust="spacingAndGlyphs" fill="#f7f7f4" font-size="98">MIDNIGHT</text>
    <g fill="#ff4321"><text x="0" y="194" textLength="302" lengthAdjust="spacingAndGlyphs" font-size="119">APEX</text>
    <path d="M304 99h67l-17 21h-66zm-13 29h57l-16 20h-27zM310 156h15l-10 12z"/></g>
  </g></svg>`;

export class Hud implements System {
  private city = new CityUI();
  private cb!: HudCallbacks;
  private carIdx = CARS.findIndex((s) => s.id === read('car'));
  private modeIdx = 0;
  readonly garageUI = new Garage();
  private garage = false;
  private prevState = -1;
  private record = 0;
  private map!: HTMLCanvasElement;
  private path: { x: number; z: number }[] = [];
  private padDir = 0;
  private previousButton = false;
  private padMap = false;
  private muted = read('mute') === '1';
  private volume = Number(read('volume') ?? 0.52);
  get selectedCarId() {
    return CARS[this.carIdx]?.id ?? 'mrage';
  }
  get showroom() {
    return this.garage;
  }
  setCallbacks(cb: HudCallbacks) {
    this.cb = cb;
  }

  init(ctx: Ctx) {
    if (this.carIdx < 0) this.carIdx = CARS.findIndex((s) => s.id === 'mrage');
    const root = el('ui');
    root.innerHTML = `
      <main id="menu">
        <div class="tools">${tool('sound', 'Toggle sound')}${tool('settings', 'Settings')}${tool('expand', 'Fullscreen')}</div>
        <section class="title-group">${wordmark}
        <nav>${modes
          .map(
            (m, i) => `<button data-a="${m}" class="mode">
          ${icon(m)}<span>${labels[i]}</span>${icon('go')}</button>`,
          )
          .join('')}</nav></section>
        <footer>
          <div class="hints"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>Enter</kbd> Select</span>
          <button data-a="controls">${icon('keyboard')} Controls</button></div>
          <div class="location">${icon('pin')} <strong>Port Meridian</strong><i></i><span id="summary"></span></div>
        </footer>
      </main>
      <section id="garage" hidden></section>
      <section id="hud" hidden>
        <div class="score"><div id="position"></div><div class="times"><b id="lap"></b><div id="timer"></div></div></div>
        <div id="event-extra"></div>
        <div class="tools"><button class="tool" id="map-toggle" data-a="map" aria-label="City map" title="City map (M)">${icon('roam')}<span>M</span></button>${tool('pause', 'Pause')}</div>
        <button id="join" data-a="join"></button>
        <div id="route"></div>
        <canvas id="minimap" width="380" height="380"></canvas>
        <div class="cluster">
          <svg viewBox="0 0 210 176" class="dial"><path id="rpm-base" d="M30 161A93 93 0 1 1 180 161" pathLength="100"/>
          <path id="rpm" d="M30 161A93 93 0 1 1 180 161" pathLength="100"/></svg>
          <span id="gear"></span><b id="speed"></b><span class="unit">km/h</span>
          <div class="boost">${icon('bolt')}<div><i id="tank"></i></div></div>
        </div>
        <div id="countdown"></div><div id="notice"></div>
        <div class="touch">
          <div><button data-key="KeyA" aria-label="Left">${icon('prev')}</button><button data-key="KeyD" aria-label="Right">${icon('next')}</button></div>
          <div><button data-key="Space">Drift</button><button data-key="ShiftLeft">${icon('bolt')}</button><button data-key="KeyS">Brake</button><button data-key="KeyW">Gas</button></div>
        </div>
      </section>
      <section class="shade" id="pause" hidden><div class="panel">
        <small id="paused-mode"></small><h1>Paused</h1>
        <div class="actions">${action('resume', 'Resume', true)}${action('restart', 'Restart')}${action('menu', 'Main menu')}</div>
        <div class="extras"><button class="action" data-a="abandon" hidden><span>Leave event</span></button>${action('controls', 'Controls')}${action('settings', 'Settings')}</div>
      </div></section>
      <section class="shade" id="results" hidden><div class="panel">
        <small id="result-mode"></small><h1 id="outcome"></h1><div id="results-body"></div>
        <div class="actions">${action('restart', 'Race again', true)}${action('menu', 'Main menu')}</div>
      </div></section>
      <dialog id="controls">${close}<h1>Controls</h1><div class="bindings">${controls.map(([key, action]) => `<div><kbd>${key}</kbd> ${action}</div>`).join('')}</div>
      <p>Gamepad &nbsp; · &nbsp; Left stick to steer, triggers for gas and brake, A to drift, X for nitrous and B for rear view.</p></dialog>
      <dialog id="settings">${close}<h1>Settings</h1>
        <label>Steering <output id="sensitivity"></output><input aria-label="Steering sensitivity" id="steering" type="range" min="75" max="165" step="5"></label>
        <label>Volume <input id="volume" type="range" min="0" max="1" step=".01"></label>
        <label>Music <input id="music" type="checkbox" checked></label>
        <label>Motion blur <input id="blur" type="checkbox"></label>
        <label id="quality-label">Graphics<select id="quality">${['low', 'medium', 'high', 'ultra'].map((q) => `<option>${q}</option>`).join('')}</select></label>
        <p id="reload-note">Changing graphics quality reloads the game.</p>
        ${action('apply', 'Done', true)}
      </dialog>`;
    this.city.init(ctx);
    this.map = el('minimap') as HTMLCanvasElement;
    this.path = ctx.track.minimapPath();
    this.select(ctx, 0);
    this.volumeUI(ctx);
    const steering = el('steering') as HTMLInputElement;
    steering.value = String(ctx.settings.steering);
    txt('sensitivity', steering.value + '%');
    steering.oninput = () => {
      ctx.settings.steering = +steering.value;
      txt('sensitivity', steering.value + '%');
      save('steering', steering.value);
    };
    const slider = el('volume') as HTMLInputElement;
    slider.oninput = () => {
      this.volume = +slider.value;
      this.muted = false;
      this.volumeUI(ctx);
    };
    for (const k of ['music', 'blur'] as const) {
      const n = el(k) as HTMLInputElement;
      const setting = k === 'music' ? 'music' : 'motionBlur';
      n.checked = ctx.settings[setting];
      n.onchange = () => {
        ctx.settings[setting] = n.checked;
        save(k, n.checked ? '1' : '0');
      };
    }
    root.querySelectorAll<HTMLButtonElement>('.mode').forEach((b, i) => {
      // Revealing the menu under a parked cursor also fires pointerenter.
      b.onpointermove = (e) => {
        if (e.pointerType === 'mouse' && (e.movementX || e.movementY) && this.modeIdx !== i) {
          if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
          this.select(ctx, i);
        }
      };
      b.onfocus = () => this.select(ctx, i);
    });
    root.querySelectorAll<HTMLButtonElement>('[data-key]').forEach((b) => {
      b.onpointerdown = (e) => {
        b.setPointerCapture(e.pointerId);
        ctx.input.touch(b.dataset.key!, true);
      };
      b.onlostpointercapture = () => ctx.input.touch(b.dataset.key!, false);
    });
    this.garageUI.mount(el('garage'));
    root.onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-a]');
      if (!b) return;
      b.blur();
      this.activate(ctx, b.dataset.a!);
    };
    window.addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]')) return;
      if (ctx.track.open && ctx.race.racing && !e.repeat) {
        if (e.code === 'KeyM') this.activate(ctx, 'map');
        if (e.code === 'KeyE') this.activate(ctx, 'join');
        if (e.code === 'KeyH' && !ctx.career.active) this.activate(ctx, 'chase');
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (
        this.garage &&
        (e.code === 'KeyR' || (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)))
      ) {
        e.preventDefault();
        this.garageUI.press();
        return;
      }
      if (e.code === 'Escape' && this.garage) this.activate(ctx, 'close');
      if (ctx.race.state === RaceState.Menu) {
        if (e.code === 'KeyH') this.activate(ctx, 'controls');
        const d = ['ArrowUp', 'ArrowLeft', 'KeyW', 'KeyA'].includes(e.code)
          ? -1
          : ['ArrowDown', 'ArrowRight', 'KeyS', 'KeyD'].includes(e.code)
            ? 1
            : 0;
        if (d) this.move(ctx, d);
      }
      if (
        e.repeat ||
        !['Enter', 'NumpadEnter', 'Space'].includes(e.code) ||
        e.target instanceof HTMLButtonElement
      )
        return;
      if (ctx.race.state === RaceState.Menu) this.activate(ctx, this.garage ? 'choose' : modes[this.modeIdx]);
      else if (ctx.race.state === RaceState.Results)
        this.activate(ctx, ctx.track.open && ctx.career.cleared ? 'continue' : 'restart');
      else if (ctx.race.state === RaceState.Paused) this.activate(ctx, 'resume');
    });
  }

  private volumeUI(ctx: Ctx) {
    ctx.settings.masterVolume = this.muted ? 0 : this.volume;
    (el('volume') as HTMLInputElement).value = String(ctx.settings.masterVolume);
    document.querySelector('[data-a=sound]')!.innerHTML = icon(ctx.settings.masterVolume ? 'sound' : 'muted');
    save('mute', this.muted ? '1' : '0');
    save('volume', String(this.volume));
  }

  private select(ctx: Ctx, i: number) {
    this.modeIdx = (i + modes.length) % modes.length;
    document.querySelectorAll('.mode').forEach((b, j) => b.classList.toggle('active', this.modeIdx === j));
    const len = `${(ctx.track.length / 1000).toFixed(2)} km`;
    txt(
      'summary',
      [
        `${ctx.career.count} / 12 events`,
        `${roadKm.toFixed(1)} km of streets`,
        `${len}  ·  3 laps`,
        'Escape in 1 lap',
        `${len}  ·  Solo`,
        '6 cars',
      ][this.modeIdx],
    );
  }

  private move(ctx: Ctx, dir: number) {
    if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
    if (this.garage) this.activate(ctx, dir < 0 ? 'prev' : 'next');
    else this.select(ctx, this.modeIdx + dir);
  }

  private activate(ctx: Ctx, a: string) {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
    if (a === 'close' || a === 'apply') {
      if (dialog) {
        const q = (el('quality') as HTMLSelectElement).value;
        if (a === 'apply' && q !== ctx.settings.quality) {
          save('quality', q);
          const url = new URL(location.href);
          url.searchParams.delete('quality');
          location.replace(url.href);
        }
        dialog.close();
        return;
      }
      if (this.garage) {
        const saved = read('car') ?? 'mrage';
        this.carIdx = Math.max(
          0,
          CARS.findIndex((s) => s.id === saved),
        );
        this.cb.onCarChange();
        this.garageUI.stop();
        this.garage = false;
      }
    } else if (a === 'sound') {
      if (!this.volume) {
        this.volume = 0.52;
        this.muted = false;
      } else this.muted = !this.muted;
      this.volumeUI(ctx);
    } else if (a === 'expand') {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen?.().catch(() => {});
    } else if (a === 'settings' || a === 'controls') {
      (el('quality') as HTMLSelectElement).value = ctx.settings.quality;
      el('quality-label').hidden = el('reload-note').hidden = ctx.race.state !== RaceState.Menu;
      (el(a) as HTMLDialogElement).showModal();
    } else if (a === 'garage' || a === 'prev' || a === 'next') {
      this.garage = true;
      this.carIdx = (this.carIdx + (a === 'garage' ? 0 : a === 'prev' ? -1 : 1) + CARS.length) % CARS.length;
      this.garageUI.show(CARS[this.carIdx], this.carIdx, a === 'garage');
    } else if (a === 'choose') {
      save('car', this.selectedCarId);
      this.cb.onCarChange();
      this.garageUI.stop();
      this.garage = false;
      this.select(ctx, 0);
    } else if (a === 'map') ctx.career.openBoard(ctx);
    else if (a === 'join') ctx.career.challenge(ctx);
    else if (a === 'chase') ctx.police.startChase();
    else if (a === 'abandon') {
      ctx.career.cruise(ctx);
      ctx.career.openBoard(ctx);
    } else if (a === 'continue') {
      if (ctx.career.cleared) ctx.career.selected = ctx.career.unlocked;
      ctx.career.cruise(ctx);
      ctx.career.openBoard(ctx);
    } else if (a === 'resume' || a === 'pause') this.cb.onResume();
    else if (a === 'restart') this.cb.onRestart();
    else if (a === 'menu') this.cb.onMenu();
    else if (a === 'career' || a === 'roam' || a === 'trial' || a === 'circuit' || a === 'pursuit')
      this.cb.onStart(a);
    this.screens(ctx);
  }

  private screens(ctx: Ctx) {
    const s = ctx.race.state;
    el('menu').hidden = s !== RaceState.Menu || this.garage;
    el('garage').hidden = s !== RaceState.Menu || !this.garage;
    if (s === RaceState.Menu && this.prevState !== s) this.select(ctx, this.modeIdx);
    el('hud').hidden = ![RaceState.Racing, RaceState.Countdown, RaceState.Finished].includes(s);
    el('pause').hidden = s !== RaceState.Paused || ctx.career.board;
    document.querySelector<HTMLButtonElement>('[data-a=abandon]')!.hidden =
      !ctx.track.open || !ctx.career.active;
    el('map-toggle').hidden = !ctx.track.open || !!ctx.career.active;
    el('join').hidden = true;
    el('hud').classList.toggle('city-driving', ctx.track.open);
    this.city.syncBoard(ctx);
    el('results').hidden = s !== RaceState.Results;
    const label = labels[modes.indexOf(ctx.race.mode)] + '  /  Port Meridian';
    if (s === RaceState.Paused) txt('paused-mode', label);
    if (s === RaceState.Countdown || s === RaceState.Results)
      this.record = Number(read('best.' + ctx.race.mode));
    if (s === RaceState.Results && this.prevState !== s) this.results(ctx, label);
    this.prevState = s;
  }

  private results(ctx: Ctx, label: string) {
    const r = ctx.race;
    const row = el('results').querySelector('.actions')!;
    if (ctx.track.open) {
      const c = ctx.career;
      row.innerHTML = c.cleared
        ? action('continue', 'Continue', true) + action('restart', 'Replay')
        : action('restart', 'Retry', true) + action('continue', 'City map');
      this.city.results(ctx);
      return;
    }
    row.innerHTML = action('restart', 'Race again', true) + action('menu', 'Main menu');
    txt('result-mode', label);
    txt(
      'outcome',
      ctx.police.busted
        ? 'Busted'
        : r.mode === 'pursuit'
          ? 'Escaped'
          : r.mode === 'trial'
            ? 'Trial complete'
            : r.playerPlace === 1
              ? 'Victory'
              : 'Race complete',
    );
    const pb = !ctx.police.busted && (!this.record || r.time < this.record);
    if (pb) save('best.' + r.mode, String(r.time));
    el('results-body').innerHTML =
      `<div class="stats-line">${clock(r.time)} &nbsp; / &nbsp; ${Math.round(r.topSpeed)} km/h &nbsp; / &nbsp; ${Math.round(r.player!.vehicle.st.driftScore)} drift pts</div>` +
      (r.mode === 'circuit'
        ? `<table>${r.results.map((v) => `<tr class="${v.isPlayer ? 'you' : ''}"><td>${pad(v.place)}</td><td>${v.name}</td><td>${v.dnf ? 'Behind' : clock(v.time)}</td></tr>`).join('')}</table>`
        : '') +
      `<div class="record">${pb ? 'New personal best' : this.record ? 'Personal best   ' + clock(this.record) : 'Reach the finish to escape'}</div>`;
  }

  update(ctx: Ctx) {
    const r = ctx.race,
      mode = r.mode,
      police = ctx.police;
    if (r.state !== this.prevState) this.screens(ctx);
    if (ctx.career.board) {
      this.city.updateBoard(ctx);
      return;
    }
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((p) => p?.connected);
    if (pad && !document.querySelector('dialog[open]')) {
      const press = (n: number) => pad.buttons[n]?.pressed;
      if (press(3) && !this.padMap && ctx.track.open && r.racing) this.activate(ctx, 'map');
      this.padMap = !!press(3);
      const axis = this.garage ? pad.axes[0] : pad.axes[1];
      const dir = press(13) || press(15) || axis > 0.55 ? 1 : press(12) || press(14) || axis < -0.55 ? -1 : 0;
      if (!this.padDir && dir && r.state === RaceState.Menu) this.move(ctx, dir);
      this.padDir = dir;
      if (!this.previousButton && press(0)) {
        if (r.state === RaceState.Menu) this.activate(ctx, this.garage ? 'choose' : modes[this.modeIdx]);
        else if (ctx.track.open && r.racing && !el('join').hidden) this.activate(ctx, 'join');
        else if (r.state === RaceState.Results)
          this.activate(ctx, ctx.track.open && ctx.career.cleared ? 'continue' : 'restart');
        else if (r.state === RaceState.Paused) this.activate(ctx, 'resume');
      }
      this.previousButton = !!press(0);
      if (
        ctx.input.state.backPressed &&
        (this.garage || r.state === RaceState.Results || r.state === RaceState.Paused)
      )
        this.activate(ctx, this.garage ? 'close' : 'menu');
    }
    if (el('hud').hidden) return;
    const v = ctx.racers.player.vehicle,
      st = v.st;
    const circuit = mode === 'circuit',
      pursuit = mode === 'pursuit';
    const progress = Math.max(0, Math.min(1, ctx.racers.player.totalProgress - 1));
    txt('position', circuit ? `${r.playerPlace} / 6` : `${Math.floor(progress * 100)}%`);
    txt('lap', circuit ? `Lap ${r.playerLap} / ${r.laps}` : pursuit ? 'Pursuit' : 'Time trial');
    txt('timer', clock(r.time));
    txt(
      'event-extra',
      pursuit
        ? `Heat  ${'♦'.repeat(police.heat)}${'♢'.repeat(5 - police.heat)}  ·  ${Math.ceil((1 - progress) * ctx.track.length)} m left`
        : this.record
          ? `Best   ${clock(this.record)}`
          : '',
    );
    txt('speed', String(Math.round(Math.abs(st.speed) * 3.6)));
    txt('gear', st.speed < -0.5 ? 'R' : String(st.gear));
    el('rpm').style.strokeDasharray = `${st.rpm01 * 100} 100`;
    el('tank').style.width = st.nitro + '%';
    el('hud').classList.toggle('boosting', st.nitroActive);
    const countdown = r.state === RaceState.Countdown;
    const finished = r.state === RaceState.Finished;
    const place = r.playerPlace;
    const word = finished
      ? police.busted
        ? 'Busted'
        : pursuit
          ? 'Escaped'
          : circuit
            ? place + (['', 'st', 'nd', 'rd'][place] || 'th')
            : 'Finish'
      : countdown
        ? String(Math.min(3, Math.ceil(r.countdown)))
        : r.time < 0.8
          ? 'Go'
          : '';
    const cd = el('countdown');
    if (cd.textContent !== word) {
      cd.textContent = word;
      cd.animate(
        [
          { transform: 'translate(-50%,-50%) scale(1.4)', opacity: 0 },
          { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
        ],
        160,
      );
    }
    txt(
      'notice',
      finished
        ? ''
        : countdown
          ? pursuit
            ? 'Escape the police in one lap'
            : mode === 'trial'
              ? this.record
                ? 'Beat your ghost'
                : 'Set your fastest lap'
              : '3 laps  /  6 drivers'
          : police.bustedTimer > 0
            ? `Arrest  ${Math.min(100, Math.floor((police.bustedTimer * 100) / 3))}%`
            : st.wrongWay
              ? 'Wrong way'
              : st.drifting
                ? `Drift  +${Math.floor(v.liveDrift)}`
                : '',
    );
    if (ctx.track.open) this.city.drive(ctx, this.map);
    else if (ctx.frame % 3 === 0 || countdown) this.drawMap(ctx);
  }

  private drawMap(ctx: Ctx) {
    const g = this.map.getContext('2d')!;
    const v = ctx.racers.player.vehicle;
    const cl = ctx.track.cl;
    const i = ctx.track.findStation(v.position.x, v.position.z, v.hintT);
    let warning = '';
    for (let d = 0; d <= 150; d += 5) {
      const k = cl.curv[(i + Math.round(d / cl.ds)) % cl.count];
      if (Math.abs(k) > 0.007) {
        warning = (k > 0 ? '↱ Right' : '↰ Left') + (d > 5 ? '  ·  ' + d + ' m' : '');
        break;
      }
    }
    const block = ctx.police.blocks;
    txt('route', ctx.race.racing && !v.st.wrongWay ? block.warning || warning : '');
    el('hud').classList.toggle('chased', ctx.police.nearestDist < 35);
    el('route').classList.toggle('urgent', !!block.warning);
    g.clearRect(0, 0, 380, 380);
    g.save();
    g.translate(190, 190);
    g.beginPath();
    g.arc(0, 0, 182, 0, Math.PI * 2);
    g.clip();
    g.rotate(v.yaw);
    g.translate(v.position.x, v.position.z);
    g.beginPath();
    this.path.forEach(({ x, z }) => g.lineTo(-x, -z));
    g.closePath();
    g.lineJoin = 'round';
    for (const [color, width] of [
      ['#020509', 24],
      ['#dadde2', 17],
      ['#303b48', 12],
    ] as const) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.stroke();
    }
    g.fillStyle = '#ff4829';
    g.fillRect(-10, -5, 20, 10);
    if (block.visible) {
      g.fillStyle = '#3985ff';
      g.beginPath();
      g.arc(-block.marker.x, -block.marker.z, 11, 0, 2 * Math.PI);
      g.fill();
    }
    for (const r of [...ctx.racers.list, ...ctx.police.units]) {
      if (r === ctx.racers.player || ('active' in r && !r.active) || ('finished' in r && r.finished))
        continue;
      const p = r.vehicle.position;
      g.fillStyle = 'active' in r ? '#3795ff' : '#ffc043';
      g.beginPath();
      g.arc(-p.x, -p.z, 7, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    g.fillStyle = '#ff4922';
    g.strokeStyle = 'white';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(190, 168);
    g.lineTo(204, 206);
    g.lineTo(190, 200);
    g.lineTo(176, 206);
    g.closePath();
    g.fill();
    g.stroke();
  }
}
