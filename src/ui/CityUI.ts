import { events, goal, upgrades, money, lengthOf, type Tune } from '../game/Career';
import { network, district, junction, distance, snap, route, type Point } from '../world/Streets';
import { RaceState, wrapAngle, type Ctx } from '../types';
import { icon } from './Icons';
import './city.css';

const el = (id: string) => document.getElementById(id)!;
const text = (id: string, s: string) => {
  const n = el(id);
  if (n.textContent !== s) n.textContent = s;
};
const time = (s: number) => Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');
const num = (n: number) => String(n).padStart(2, '0');
const meter = (n: number) => (n > 999 ? (n / 1000).toFixed(1) + ' km' : Math.round(n) + ' m');
const accent = '#ff5026',
  cyan = '#64e7ff';
const labels = ['Engine', 'Tires', 'Nitrous'];
const effects = [
  'More acceleration and top speed',
  'More grip and faster cornering',
  'Longer burns per tank',
];
const paths = { avenue: new Path2D(), bay: new Path2D(), cut: new Path2D(), flyover: new Path2D() };
for (const e of network) {
  const path = paths[e.kind];
  path.moveTo(-e.points[0].x, -e.points[0].z);
  for (let j = 2; j < e.points.length; j += 2) path.lineTo(-e.points[j].x, -e.points[j].z);
  path.lineTo(-e.points.at(-1)!.x, -e.points.at(-1)!.z);
}
function roads(g: CanvasRenderingContext2D, mini: boolean) {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const kind of ['avenue', 'bay', 'cut', 'flyover'] as const) {
    const w = kind === 'cut' ? (mini ? 12 : 8) : mini ? 24 : 15;
    g.lineWidth = w + 6;
    g.strokeStyle = '#101a26';
    g.stroke(paths[kind]);
    g.lineWidth = w;
    g.strokeStyle =
      kind === 'cut' ? '#70c799' : kind === 'flyover' ? '#ffc274' : mini ? '#cad7e3' : '#718296';
    g.stroke(paths[kind]);
    g.strokeStyle = mini ? '#314051' : '#303c4c';
    if (kind !== 'cut') {
      g.lineWidth = w - 6;
      g.stroke(paths[kind]);
    }
  }
}
function drawPath(g: CanvasRenderingContext2D, points: Point[], color: string, width: number) {
  g.beginPath();
  for (const p of points) g.lineTo(-p.x, -p.z);
  g.lineWidth = width;
  g.strokeStyle = color;
  g.stroke();
}
function dot(g: CanvasRenderingContext2D, p: Point, color: string, size: number) {
  g.beginPath();
  g.arc(-p.x, -p.z, size, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.strokeStyle = '#061021';
  g.lineWidth = size * 0.14;
  g.stroke();
}
function arrow(g: CanvasRenderingContext2D, size: number) {
  g.beginPath();
  g.moveTo(0, -size);
  g.lineTo(size * 0.64, size * 0.74);
  g.lineTo(0, size * 0.48);
  g.lineTo(-size * 0.64, size * 0.74);
  g.closePath();
  g.strokeStyle = '#fff';
  g.lineWidth = size * 0.14;
  g.fillStyle = accent;
  g.fill();
  g.stroke();
}
export class CityUI {
  private board!: HTMLDialogElement;
  private canvas!: HTMLCanvasElement;
  private tab = 'events';
  private custom: Point | null = null;
  private padDown = false;
  private padReady = false;
  init(ctx: Ctx) {
    const dialog = (this.board = document.createElement('dialog'));
    dialog.id = 'board';
    dialog.innerHTML = `<div id="city-head"><div><small>Port Meridian</small><h1>City map</h1></div>
   <div id="ledger"></div><button class="tool" data-city="close" title="Drive (M)" aria-label="Close map">${icon('close')}</button></div>
   <div class="city-layout"><div class="city-left"><canvas id="fullmap" width="1200" height="1110"></canvas><div class="legend"><i></i>You<b></b>Route<b style="background:#ffc274"></b>Flyover<b style="background:#70c799"></b>Shortcut<span>Select a street for GPS</span></div></div>
   <div class="city-right"><div class="city-tabs"><button data-city="events">Career</button><button data-city="tune">Workshop</button></div>
   <div id="city-list"></div>
   <div id="brief"></div>
   <div class="city-actions"><button data-city="go" id="go-city"></button><button data-city="gps" id="set-gps">Set route</button></div>
   </div></div><div id="city-foot"><button data-city="close">${icon('prev')} Free roam</button><span id="rank"></span><button data-city="chase">${icon('pursuit')} Start chase</button></div>`;
    document.getElementById('ui')!.appendChild(dialog);
    const c = ctx.career;
    this.canvas = el('fullmap') as HTMLCanvasElement;
    this.canvas.onclick = (e) => {
      const r = this.canvas.getBoundingClientRect();
      const q = snap({
        x: (0.5 - (e.clientX - r.left) / r.width) * 2727.27 - 200,
        z: (0.5 - (e.clientY - r.top) / r.height) * 2522.73,
      });
      const idx = events.findIndex((m, i) => i <= c.unlocked && distance(q, junction(m.path[0])) < 54);
      if (idx >= 0) {
        c.selected = idx;
        this.custom = null;
      } else this.custom = q;
      this.tab = 'events';
      this.render(ctx);
    };
    dialog.oncancel = (e) => {
      e.preventDefault();
      c.closeBoard(ctx);
    };
    dialog.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-city]');
      if (!b) return;
      const a = b.dataset.city!;
      if (a === 'close') c.closeBoard(ctx);
      else if (a === 'chase') {
        c.closeBoard(ctx);
        ctx.police.startChase();
      } else if (a === 'events' || a === 'tune') {
        this.tab = a;
        this.custom = null;
        this.render(ctx);
      } else if (a === 'go') this.confirm(ctx);
      else if (a === 'gps') c.travel(ctx, this.custom ? null : junction(events[c.selected].path[0]));
      else if (a.startsWith('buy-')) {
        c.buy(a.slice(4) as Tune);
        this.render(ctx);
      } else {
        c.selected = Number(a);
        this.custom = null;
        this.render(ctx);
      }
      b.blur();
    });
    dialog.onkeydown = (e) => {
      if (e.code === 'KeyM') {
        e.stopPropagation();
        if (e.repeat) return;
        c.closeBoard(ctx);
        dialog.close();
        return;
      }
      if (e.code === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
        this.confirm(ctx);
        e.preventDefault();
        return;
      }
      if (e.code.startsWith('Arrow') && this.tab === 'events') {
        e.preventDefault();
        this.select(ctx, ['ArrowLeft', 'ArrowUp'].includes(e.code) ? -1 : 1);
      }
    };
  }
  private confirm(ctx: Ctx) {
    const c = ctx.career;
    if (this.tab === 'tune') c.closeBoard(ctx);
    else if (this.custom) c.travel(ctx, this.custom);
    else if (!ctx.police.heat) c.begin(ctx);
    else c.closeBoard(ctx);
  }
  private select(ctx: Ctx, delta: number) {
    const c = ctx.career;
    c.selected = (c.selected + delta + c.unlocked + 1) % (c.unlocked + 1);
    this.custom = null;
    this.render(ctx);
    el('go-city').focus();
  }
  syncBoard(ctx: Ctx) {
    if (ctx.career.board && !this.board.open) {
      this.custom = null;
      this.tab = 'events';
      this.padReady = false;
      this.board.showModal();
      this.render(ctx);
      el('go-city').focus({ preventScroll: true });
    }
    if (!ctx.career.board && this.board.open) this.board.close();
  }
  updateBoard(ctx: Ctx) {
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((p) => p?.connected);
    if (!pad) return;
    const down = (n: number) => pad.buttons[n]?.pressed;
    const d = down(13) || pad.axes[1] > 0.55 ? 1 : down(12) || pad.axes[1] < -0.55 ? -1 : 0;
    const active = !!(d || down(0) || down(1));
    if (!active) this.padReady = true;
    if (this.padReady && active && !this.padDown) {
      if (d) this.select(ctx, d);
      else if (down(1)) ctx.career.closeBoard(ctx);
      else this.confirm(ctx);
    }
    this.padDown = active;
  }
  private render(ctx: Ctx) {
    const c = ctx.career,
      m = events[c.selected],
      p = ctx.racers.player.position;
    const stops = m.path.map(junction);
    const path = [stops[0]];
    for (let i = 1; i < stops.length; i++) path.push(...route(stops[i - 1], stops[i]));
    const tuning = this.tab === 'tune';
    const wanted = ctx.police.heat > 0;
    el('ledger').innerHTML = `<b>${money(c.data.cash)}</b> ${c.data.rep.toLocaleString('en-US')} REP`;
    text('rank', `${c.rank}  /  ${c.count} of ${events.length} won`);
    this.board
      .querySelectorAll('.city-tabs button')
      .forEach((n) => n.classList.toggle('on', (n as HTMLElement).dataset.city === this.tab));
    this.board.querySelector<HTMLButtonElement>('[data-city=chase]')!.disabled =
      wanted || ctx.police.immunity > 0;
    const list = el('city-list');
    if (tuning) {
      list.innerHTML = upgrades
        .map(
          (
            k,
            i,
          ) => `<button class="mod" data-city="buy-${k}" ${!c.price(k) || c.price(k) > c.data.cash ? 'disabled' : ''}>
    <span>${labels[i]} · ${c.data.tune[k]}/3<small>${effects[i]}</small></span><b>${c.price(k) ? money(c.price(k)) : 'Max'}</b></button>`,
        )
        .join('');
      text('brief', 'Upgrades apply to your entire city garage. Earn cash from events and escapes.');
    } else {
      list.innerHTML = events
        .map(
          (
            ev,
            i,
          ) => `<button data-city="${i}" class="job ${i === c.selected && !this.custom ? 'on' : ''}" ${i > c.unlocked ? 'disabled' : ''}>
     <i>${i < c.count ? '✓' : num(i + 1)}</i>${ev.name}<small>${i > c.unlocked ? 'Locked' : ev.kind}</small></button>`,
        )
        .join('');
      const current = list.querySelector<HTMLElement>('.on');
      if (current) list.scrollTop = current.offsetTop - list.offsetTop - list.clientHeight * 0.4;
      const best = c.data.best[c.selected];
      el('brief').innerHTML = this.custom
        ? `<strong>${district(this.custom)}</strong>${meter(lengthOf([p, ...route(p, this.custom)]))} to destination`
        : `<strong>${m.name}<b>${money(Math.round(m.pay * (best ? 0.25 : 1)))}</b></strong>
     ${wanted ? 'Lose the police to enter' : goal(m)}
     <small>${m.kind === 'Escape' ? 'Heat ' + (c.selected > 5 ? '3' : '1') : meter(lengthOf(path))} · ${district(path[0])}${best ? '  /  Best ' + (m.kind === 'Speed trap' ? best + ' km/h' : time(best)) : ''}</small>`;
    }
    text('go-city', tuning ? 'Drive' : this.custom ? 'Set route' : wanted ? 'Resume pursuit' : 'Start event');
    el('set-gps').hidden = tuning;
    text('set-gps', this.custom ? 'Clear GPS' : 'Drive there');
    const g = this.canvas.getContext('2d')!;
    g.setTransform(0.44, 0, 0, 0.44, 512, 555);
    g.fillStyle = '#101a26';
    g.fillRect(-1300, -1300, 3000, 2600);
    g.fillStyle = '#17354a';
    g.fillRect(1022, -1300, 600, 2600);
    g.fillStyle = '#1d3736';
    g.fillRect(-10, -344, 184, 199);
    for (const [x, z, r] of [
      [280, -832, 460],
      [-745, -264, 310],
      [490, 668, 230],
    ]) {
      const glow = g.createRadialGradient(x, z, 0, x, z, r);
      glow.addColorStop(0, '#214040');
      glow.addColorStop(1, '#21404000');
      g.fillStyle = glow;
      g.fillRect(x - r, z - r, 2 * r, 2 * r);
    }
    roads(g, false);
    g.textAlign = 'center';
    g.font = 'italic 800 58px "Barlow Condensed"';
    g.fillStyle = '#b0beca';
    for (const [name, x, z] of [
      ['NORTH PARK', 0, -880],
      ['OLD QUARTER', -720, 380],
      ['MIDTOWN', -153, 217],
      ['BAYSIDE', 907, -245],
      ['IRONWORKS', -110, 818],
      ['MARKET ROW', 530, 400],
    ] as const)
      g.fillText(name, x, z);
    if (this.custom) drawPath(g, [p, ...route(p, this.custom)], cyan, 21);
    else if (!tuning && m.kind !== 'Escape') drawPath(g, path, cyan, 21);
    for (const [i, e] of events.entries()) {
      const a = junction(e.path[0]);
      const selected = c.selected === i && !this.custom;
      dot(
        g,
        a,
        selected ? accent : i < c.count ? '#66d0bd' : i > c.unlocked ? '#617384' : '#f1f4fc',
        selected ? 58 : 43,
      );
      g.fillStyle = selected ? '#fff' : '#101a26';
      g.font = 'italic 900 53px "Barlow Condensed"';
      g.fillText(num(i + 1), -a.x, -a.z + 15);
    }
    if (!tuning && !this.custom && m.kind !== 'Escape') {
      const dest = path.at(-1)!;
      g.beginPath();
      g.arc(-dest.x, -dest.z, 58, 0, Math.PI * 2);
      g.strokeStyle = cyan;
      g.lineWidth = 9;
      g.stroke();
    }
    if (this.custom) dot(g, this.custom, cyan, 30);
    for (const u of ctx.police.units) if (u.active) dot(g, u.vehicle.position, '#438eff', 26);
    g.save();
    g.translate(-p.x, -p.z);
    g.rotate(-ctx.racers.player.vehicle.yaw);
    arrow(g, 34);
    g.restore();
  }
  results(ctx: Ctx) {
    const c = ctx.career,
      m = c.active!;
    text('result-mode', m.name + '   /   ' + m.kind);
    text(
      'outcome',
      c.cleared && c.count === events.length && c.selected === events.length - 1 ? 'Champion' : c.result,
    );
    el('results-body').innerHTML =
      `<div class="stats-line">${time(ctx.race.time)} · ${m.kind === 'Speed trap' ? c.carSpeed : Math.round(ctx.race.topSpeed)} km/h</div>
   <div class="record">${c.cleared ? '+' + money(c.reward) + '   /   +' + c.rep + ' REP' : goal(m)}</div>
   <p>${c.count} / 12 won  ·  ${c.rank}  ·  ${money(c.data.cash)}</p>`;
  }
  drive(ctx: Ctx, map: HTMLCanvasElement) {
    const c = ctx.career,
      p = ctx.racers.player.position,
      v = ctx.racers.player.vehicle,
      m = c.active,
      police = ctx.police;
    const next = c.next;
    const near = c.nearby(p);
    const count = ctx.race.state === RaceState.Countdown;
    text(
      'position',
      m && m.kind !== 'Escape' ? c.index + ' / ' + (c.path.length - 1) : police.heat ? 'H' + police.heat : '',
    );
    text('lap', m ? m.name : district(p));
    text(
      'timer',
      m
        ? time(m.kind === 'Run' || m.kind === 'Escape' ? Math.max(0, m.limit - ctx.race.time) : ctx.race.time)
        : money(c.data.cash) + '  ·  ' + c.data.rep + ' REP',
    );
    text(
      'event-extra',
      police.heat
        ? police.evadeTimer > 0.2
          ? 'Evading  ·  ' + Math.ceil(5 - police.evadeTimer) + ' s'
          : 'Pursuit   ' + '♦'.repeat(police.heat) + '♢'.repeat(5 - police.heat)
        : m
          ? goal(m)
          : 'Free roam',
    );
    el('hud').classList.toggle('chased', !!police.heat && police.nearestDist < 40);
    el('route').classList.toggle('urgent', !!police.heat);
    const dirs = c.directions;
    let hint = '';
    if (next && dirs.length) {
      const aim = dirs.find((q) => distance(q, p) > 20) ?? next;
      const e = wrapAngle(Math.atan2(aim.x - p.x, aim.z - p.z) - v.yaw);
      let instruction =
        Math.abs(e) > 2.35 ? '↶ Turn around' : Math.abs(e) > 0.75 ? (e > 0 ? '← Left' : '→ Right') : '';
      const beyond = m ? c.path[c.index + 1] : null;
      let d = 0,
        prev: Point = p;
      for (let i = 0; i < dirs.length; i++) {
        const q = dirs[i],
          after = dirs[i + 1] ?? beyond;
        d += distance(q, prev);
        if (!instruction && after && d < 190) {
          const turn = wrapAngle(
            Math.atan2(after.x - q.x, after.z - q.z) - Math.atan2(q.x - prev.x, q.z - prev.z),
          );
          if (Math.abs(turn) > 0.56 && (i > 0 || d > 11)) {
            instruction = turn > 0 ? '↰ Left' : '↱ Right';
            break;
          }
        }
        prev = q;
      }
      hint = (instruction || (!beyond && m ? 'Finish' : '↑ Ahead')) + '  ·  ' + meter(d);
    }
    text('route', count ? '' : hint);
    const enter = near >= 0 && !m && !police.heat && Math.abs(v.st.speed) < 18;
    el('join').hidden = !enter;
    if (enter) text('join', 'E  /  ' + events[near].name);
    text(
      'notice',
      count
        ? goal(m!)
        : police.bustedTimer > 0
          ? 'Arrest   ' + Math.floor((police.bustedTimer * 100) / 3) + '%'
          : c.messageLeft > 0
            ? c.message
            : v.st.drifting
              ? 'Drift  +' + Math.floor(v.liveDrift)
              : '',
    );
    if (!m) text('countdown', '');
    if (m && count) text('event-extra', m.kind);
    if (ctx.frame % 2 === 0) {
      const g = map.getContext('2d')!;
      g.clearRect(0, 0, 380, 380);
      g.save();
      g.translate(190, 190);
      g.beginPath();
      g.arc(0, 0, 184, 0, Math.PI * 2);
      g.clip();
      g.rotate(v.yaw);
      g.scale(0.63, 0.63);
      g.translate(p.x, p.z);
      roads(g, true);
      if (next) {
        const tail = m ? c.path.slice(c.index + 1) : [];
        const pts = [p, ...c.directions];
        for (const q of tail) pts.push(...route(pts.at(-1)!, q));
        drawPath(g, pts, cyan, 11);
        dot(g, next, accent, 16);
      }
      if (!m)
        for (let i = 0; i <= c.unlocked; i++)
          dot(g, junction(events[i].path[0]), i < c.count ? '#83decf' : '#ffc340', 14);
      for (const u of police.units) if (u.active) dot(g, u.vehicle.position, '#459aff', 11);
      for (const r of ctx.racers.list) if (!r.isPlayer) dot(g, r.position, '#ffbe27', 11);
      g.restore();
      g.save();
      g.translate(190, 190);
      arrow(g, 21);
      g.restore();
    }
  }
}
