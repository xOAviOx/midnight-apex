import { Ghost } from './Ghost';
import { RaceState } from '../types';
import type { Ctx, System, RaceMode } from '../types';
import type { Racers } from './Racers';

/**
 * Race director: state machine (menu -> countdown -> racing -> results),
 * lap accounting per racer, live places, and the finish.
 */

export class Race implements System {
  state: RaceState = RaceState.Menu;
  mode: RaceMode = 'circuit';
  laps = 3;
  topSpeed = 0;
  readonly ghost = new Ghost();
  time = 0;
  countdown = 0;
  results: Array<{ name: string; time: number; place: number; isPlayer: boolean; dnf: boolean }> = [];
  racers!: Racers;
  private lastCount = 4;
  private placeTimer = 0;
  private finishedTimer = 0;
  private pausedFrom: RaceState = RaceState.Menu;
  private ctx: Ctx | null = null;

  init(_ctx: Ctx): void {
    this.state = RaceState.Menu;
  }

  start(ctx: Ctx, mode: RaceMode, laps = 3): void {
    this.mode = mode;
    this.laps = mode === 'circuit' ? laps : 1;
    this.time = 0;
    this.countdown = 3.05;
    this.placeTimer = 0;
    this.topSpeed = 0;
    this.lastCount = 4;
    this.results = [];
    this.finishedTimer = 0;
    this.state = RaceState.Countdown;
    ctx.bus.emit('ui', { name: 'race-start' });
    ctx.racers.placeGrid(ctx);
    this.ghost.start(ctx);
  }

  pauseToggle(): void {
    if (this.state === RaceState.Paused) {
      this.state = this.pausedFrom;
    } else if (this.state === RaceState.Racing || this.state === RaceState.Countdown) {
      this.pausedFrom = this.state;
      this.state = RaceState.Paused;
    }
  }

  get racing(): boolean {
    return this.state === RaceState.Racing;
  }

  update(ctx: Ctx, dt: number): void {
    this.ctx = ctx;
    switch (this.state) {
      case RaceState.Countdown: {
        this.countdown -= dt;
        const c = Math.ceil(this.countdown);
        if (c !== this.lastCount) {
          this.lastCount = c;
          if (c >= 0 && c <= 3) ctx.bus.emit('countdown', c);
        }
        if (this.countdown <= 0) {
          this.state = RaceState.Racing;
          this.ghost.update(ctx);
          ctx.bus.emit('go', undefined);
        }
        break;
      }
      case RaceState.Racing: {
        this.time += dt;
        if(ctx.track.open){
          this.topSpeed=Math.max(this.topSpeed,this.racers.player.vehicle.st.speed*3.6);
          break;
        }
        this.ghost.update(ctx);
        this.topSpeed = Math.max(this.topSpeed, this.player!.vehicle.st.speed * 3.6);
        this.placeTimer -= dt;
        if (this.placeTimer <= 0) {
          this.placeTimer = 0.3;
          this.computePlaces();
        }
        for (const r of this.racers.list) {
          if (r.finished) continue;
          const lapsDone = r.vehicle.lap - 1;

          if (lapsDone >= this.laps) {
            r.finished = true;
            r.finishTime = this.time;
            this.computePlaces();
            if (r.isPlayer) {
              this.ghost.finish(ctx);
              ctx.bus.emit('finish', { place: r.place });
              this.state = RaceState.Finished;
              this.finishedTimer = 2.4;
            }
          }
        }
        break;
      }
      case RaceState.Finished: {
        this.finishedTimer -= dt;
        if (this.finishedTimer <= 0) {
          this.buildResults();
          this.state = RaceState.Results;
          ctx.bus.emit('ui', { name: 'results' });
        }
        break;
      }
      default:
        break;
    }
  }

  computePlaces(): void {
    const list = [...this.racers.list];
    list.sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });
    list.forEach((r, i) => {
      const place = i + 1;
      if (place !== r.place) {
        const prev = r.place;
        r.place = place;
        if (r.isPlayer && this.ctx) this.ctx.bus.emit('position', { place, prev });
      }
    });
  }

  private buildResults(): void {
    const list = [...this.racers.list];
    list.sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });
    this.results = list.map((r, i) => ({
      name: r.name,
      time: r.finished ? r.finishTime : this.time,
      place: i + 1,
      isPlayer: r.isPlayer,
      dnf: !r.finished,
    }));
  }

  get player(): Racers['player'] | null { return this.racers?.player ?? null; }
  get playerPlace(): number { return this.racers?.player?.place ?? 1; }
  get playerLap(): number {
    const lap = this.racers?.player?.vehicle?.lap ?? 1;
    return Math.min(Math.max(lap, 1), this.laps);
  }
  get playerBestLap(): number {
    const t = this.racers?.player?.lapTimes ?? [];
    return t.length ? Math.min(...t) : 0;
  }

  endBusted(ctx: Ctx): void {
    if (this.state === RaceState.Racing) {
      this.state = RaceState.Finished;
      this.finishedTimer = 2.2;
      ctx.bus.emit('busted', undefined);
    }
  }
}
