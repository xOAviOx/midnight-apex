import { RaceState, type Ctx } from '../types';
import { contacts } from './Contacts';

// All road users advance on the same clock. Even a closing speed of 240 m/s
// moves the cars only 2 m relative to one another between contact solves.
export function advance(ctx: Ctx, dt: number) {
  const { race, racers, traffic, police, career, track } = ctx;
  if (race.state === RaceState.Paused || race.state === RaceState.Menu) return;
  race.update(ctx, dt);
  racers.update(ctx, dt);
  traffic.update(ctx, dt);
  police.update(ctx, dt);
  if (race.racing) {
    contacts(ctx);
    if (track.open) career.update(ctx, dt);
  }
}
export class Simulation {
  private remaining = 0;
  tick(ctx: Ctx, dt: number) {
    this.remaining += dt;
    const step = 1 / 120;
    while (this.remaining >= step) {
      advance(ctx, step);
      this.remaining -= step;
    }
    for (const r of ctx.racers.list) r.syncVisual(dt);
    for (const u of ctx.police.units) if (u.active) ctx.police.syncCopVisual(u, dt);
  }
}
