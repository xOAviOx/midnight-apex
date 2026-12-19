import * as streets from './world/Streets';
import { facades } from './world/Architecture';
import { District } from './world/District';
import { Career } from './game/Career';
import { Simulation, advance } from './game/Simulation';
import { CityReflections } from './render/CityReflections';
import { WetRoad } from './render/WetRoad';
import * as THREE from 'three';
import { createSettings } from './core/Settings';
import { Bus } from './core/Bus';
import { Input } from './core/Input';
import { prewarm } from './core/Prewarm';
import { setTextureCap } from './render/Textures';
import { RenderPipeline } from './render/Renderer';
import { Sky } from './render/Sky';
import { Track } from './world/Track';
import { TrackGeometry } from './world/TrackGeometry';
import { City } from './world/City';
import { Traffic } from './game/Traffic';
import { Police } from './game/Police';
import { Racers } from './game/Racers';
import { Race } from './game/Race';
import { ChaseCam } from './game/ChaseCam';
import { FX } from './fx/FX';
import { Studio } from './render/Studio';
import { AudioSys } from './audio/AudioSys';
import { Hud } from './ui/Hud';
import { RaceState, BASE_TOP_SPEED } from './types';
import type { Ctx } from './types';

/**
 * Bootstrap: builds the Ctx, inits each system with paint-yielding steps so
 * the boot curtain animates, then runs the fixed-cadence game loop.
 */

const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

async function boot(): Promise<void> {
  const settings = createSettings();
  setTextureCap(settings.textureCap);

  const bus = new Bus();
  const input = new Input();
  const track = new Track();
  const race = new Race();
  const career = new Career();
  const simulation = new Simulation();
  const racers = new Racers();
  const traffic = new Traffic();
  const police = new Police();
  race.racers = racers;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 4200);

  const render = new RenderPipeline();
  const sky = new Sky();
  const geo = new TrackGeometry();
  const city = new City();
  const chaseCam = new ChaseCam();
  const fx = new FX();
  const audio = new AudioSys();
  let studio: Studio | undefined;
  const hud = new Hud();

  const ctx: Ctx = {
    renderer: null as unknown as THREE.WebGLRenderer,
    scene,
    camera,
    time: 0,
    dt: 0.016,
    frame: 0,
    width: window.innerWidth,
    height: window.innerHeight,
    settings,
    bus,
    input,
    track,
    career,
    district: null as unknown as District,
    race,
    racers,
    traffic,
    police,
    envMap: null,
    sun: null,
    sunDirection: new THREE.Vector3(0, 1, 0),
    speedIntensity: 0,
    fovPunch: 0,
    nitro01: 0,
    shake: () => {
      /* wired below */
    },
  };
  ctx.shake = (amount: number, seconds?: number) => chaseCam.shake(amount);

  // ---------------------------------------------------------- boot ui ----
  const bootEl = document.getElementById('boot')!;
  const barEl = bootEl.querySelector('.bar i') as HTMLElement;
  const stepEl = bootEl.querySelector('.step') as HTMLElement;
  const setStep = (pct: number, text: string): void => {
    barEl.style.width = `${Math.round(pct * 100)}%`;
    stepEl.textContent = text;
  };

  setStep(0.04, 'waking the gpu');
  await frame();
  render.init(ctx);
  resize();

  setStep(0.14, 'raising the dusk sky');
  await frame();
  await sky.init(ctx);

  setStep(0.3, 'pouring asphalt');
  await frame();
  const circuit = new THREE.Group();
  const atmosphere = new Set(scene.children);
  const fronts = await facades();
  geo.init(ctx);

  setStep(0.52, 'building the city');
  await frame();
  city.init(ctx, fronts);
  const road = scene.getObjectByName('road') as THREE.Mesh;
  ctx.district = new District(
    fronts,
    road.material as THREE.Material,
    scene.children.filter((o) => o.name === 'trees') as THREE.InstancedMesh[],
  );
  for (const o of [...scene.children]) if (!atmosphere.has(o)) circuit.add(o);
  scene.add(circuit, ctx.district.group);
  ctx.district.group.visible = false;
  function switchWorld(open: boolean) {
    track.open = open;
    circuit.visible = !open;
    ctx.district.group.visible = open;
    if (open) ctx.district.init(ctx);
    else career.leave();
  }
  sky.refreshEnvironment(ctx);
  const wetRoad = new WetRoad();
  const reflections = ctx.settings.qualityNum>=2 ? new CityReflections() : null;

  setStep(0.66, 'parking traffic');
  await frame();
  traffic.init(ctx);

  setStep(0.74, 'rolling out the grid');
  await frame();
  racers.playerSpecId = hud.selectedCarId;
  racers.init(ctx);

  setStep(0.8, 'wiring pursuit');
  await frame();
  police.init(ctx);
  race.init(ctx);

  setStep(0.85, 'charging effects');
  await frame();
  fx.init(ctx);

  setStep(0.89, 'tuning audio');
  await frame();
  audio.init(ctx);

  setStep(0.92, 'Loading garage');
  await frame();
  hud.init(ctx);

  let reflectionReady = false;
  wetRoad.init(ctx);
  hud.setCallbacks({
    onStart: (mode) => {
      if (mode === 'roam' || mode === 'career') {
        switchWorld(true);
        if (!reflectionReady) {
          wetRoad.refresh(ctx);
          reflectionReady = true;
        }
        career.enter(ctx, mode);
      } else {
        switchWorld(false);
        race.start(ctx, mode, mode === 'circuit' ? 3 : 1);
      }
    },
    onCarChange: () => racers.setPlayerCar(ctx, hud.selectedCarId),
    onRestart: () =>
      track.open
        ? career.active
          ? career.begin(ctx)
          : career.cruise(ctx, false)
        : race.start(ctx, race.mode, race.mode === 'circuit' ? 3 : 1),
    onMenu: () => {
      bus.emit('ui', { name: 'menu' });
      switchWorld(false);
      race.ghost.hide();
      race.state = RaceState.Menu;
      racers.placeGrid(ctx);
    },
    onResume: () => race.pauseToggle(),
  });

  setStep(0.96, 'Starting engine');
  sky.update(ctx, 0);
  await frame();
  try {
    await prewarm(ctx);
  } catch (e) {
    console.warn('[boot] prewarm failed', e);
  }

  // dev/test handle (also used by the browser-driven test pass)
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug'))
    (window as unknown as Record<string, unknown>).__apex = {
      ctx,
      race,
      racers,
      police,
      traffic,
      render,
      career,
      streets,
      audio,
      advance: (dt: number) => advance(ctx, dt),
    };

  bootEl.classList.add('done');
  setTimeout(() => bootEl.remove(), 700);

  // ------------------------------------------------------------ input ----
  window.addEventListener('resize', resize);
  function resize(): void {
    const w = Math.max(16, window.innerWidth);
    const h = Math.max(16, window.innerHeight);
    ctx.width = w;
    ctx.height = h;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    render.resize(w, h);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (race.state === RaceState.Racing || race.state === RaceState.Countdown))
      race.pauseToggle();
  });

  // ------------------------------------------------------------- loop ----
  let last = performance.now();
  let fovPunch = 0;

  const loop = (now: number): void => {
    requestAnimationFrame(loop);
    const dt = Math.min((now - last) / 1000, 0.075);
    last = now;

    input.update(dt);

    if (
      !career.board &&
      input.state.pausePressed &&
      race.state !== RaceState.Menu &&
      race.state !== RaceState.Results
    ) {
      race.pauseToggle();
    }
    const paused = race.state === RaceState.Paused;

    ctx.dt = dt;
    ctx.frame++;
    if (!paused) ctx.time += dt;

    if (!paused) {
      simulation.tick(ctx, dt);
    }

    // per-frame signals for the grade + camera
    const pv = racers.player?.vehicle;
    if (pv) {
      const sp = Math.abs(pv.st.speed);
      ctx.speedIntensity = Math.min(1.3, sp / BASE_TOP_SPEED);
      const target = pv.st.nitroActive ? 1 : 0;
      fovPunch += (target - fovPunch) * Math.min(1, dt * (target > fovPunch ? 7 : 2.2));
      ctx.fovPunch = fovPunch;
      ctx.nitro01 = pv.st.nitroActive ? 1 : 0;
      // manual reset (R)
      if (input.state.resetPressed && race.state === RaceState.Racing) {
        pv.respawnToTrack(track);
        racers.player.syncVisual(0);
      }
    }
    if (input.state.cameraPressed && race.racing) chaseCam.cycleMode();

    if (!paused) chaseCam.update(ctx, dt);
    sky.update(ctx, dt);
    if (!paused) fx.update(ctx, dt);
    audio.preview = hud.showroom ? hud.garageUI.spec : null;
    audio.revving = hud.showroom && hud.garageUI.revving;
    audio.update(ctx, paused ? 0.0001 : dt);
    hud.update(ctx);
    if (hud.showroom && race.state === RaceState.Menu) {
      hud.garageUI.update(audio.rpm, ctx.settings.masterVolume === 0);
      studio ??= new Studio(ctx.renderer);
      studio.render(hud.garageUI, dt, audio.rev);
      return;
    }
    if (studio) {
      studio.dispose();
      studio = undefined;
    }
    if (race.state === RaceState.Menu) return;

    if (track.open) {
      ctx.district.update(racers.player.position,ctx.race.time);
      career.showMarkers(ctx);
      if (career.board) return;
    }
    reflections?.render(ctx);
    wetRoad.render(ctx);
    render.render(ctx, dt);
  };
  requestAnimationFrame((t) => {
    last = t;
    requestAnimationFrame(loop);
  });
}

boot().catch((e) => {
  console.error('[boot] fatal', e);
  const bootEl = document.getElementById('boot');
  if (bootEl) {
    const step = bootEl.querySelector('.step');
    if (step) step.textContent = 'Unable to start. Check WebGL 2 and reload.';
  }
});
