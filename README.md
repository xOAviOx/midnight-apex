# Midnight Apex

[Play Midnight Apex in your browser](https://midnight-apex-eight.vercel.app/)

A single-player street racer built with Three.js, WebGL 2, TypeScript and Vite. Explore Port Meridian's 51.2 km of connected roads, including 110 intersections across six districts and a sweeping expressway over the bay. The six cars vary in handling, acceleration, engine sounds, paint and boost endurance.

![Free roam in Midtown](screenshots/free-roam.png)

[Career map](screenshots/career.png) · [Skyline Flyover](screenshots/skyline.png) · [Parkway Viaduct](screenshots/parkway.png) · [Old Quarter](screenshots/old-quarter.png) · [Bay Expressway](screenshots/expressway.png) · [Police chase](screenshots/rear-view.png) · [Garage](screenshots/garage.png) · [Circuit](screenshots/race.png)

## Play locally

On macOS, double-click [Play Midnight Apex.command](Play%20Midnight%20Apex.command) in Finder. It opens [the game](http://127.0.0.1:5173/) and starts a local server if needed. If the launcher starts the server, keep its Terminal window open while playing and press Control-C there to stop it.

For manual setup, use Node 22.12 or newer. From this directory run `npm ci` on a new machine, then `npm run dev -- --host 127.0.0.1`. Use a browser with WebGL 2 and hardware acceleration enabled. The title art and sky panorama load locally. Racing, reflections and vehicle motion render live.

## Explore Port Meridian

**Free roam** starts in Midtown. Press **M** to open the city map. Click a street and choose **Set route** for GPS directions. To enter a race, select an unlocked event and choose **Start event** or **Drive there**. Press **E** at the start marker to join. Pause and choose **Leave event** to return to the city.

**Flyovers and shortcuts** appear in gold and green on both maps. Click the middle of a gold line to route onto that flyover. From the starting point in Midtown you can drive beneath Skyline Flyover, then follow the winding boulevard past the park. For a climb, head north to Parkway Viaduct. Foundry Link crosses the southern industrial district. The 19 narrow green routes cut between blocks. Watch for cross traffic as you rejoin the avenues.

**Traffic** includes sedans, estates and crossovers. They follow curved lanes, turn at junctions, queue at lights and brake for slower vehicles. Free roam runs up to 54 nearby civilian cars at High or Ultra. Lower quality settings and career events use fewer.

**Career** opens the event list. Start with *First light*, a timed run in Midtown. Win each event to unlock the next. The three chapters include 12 timed runs, sprints, speed traps, police escapes and rival duels in total. Follow the checkpoints in order. For speed traps, cross the finish at or above the target speed. Each chapter ends with a duel.

Spend winnings in the **Workshop** on three levels each of engine, grip and nitrous upgrades. Purchases apply to all six cars in the city. Winning a replay earns a quarter of the original cash prize and can improve your personal best.

**Police chases** can start when you sustain about 137 km/h, use nitrous for a few seconds or hit traffic hard. Press **H** in free roam to start one directly. Up to four interceptors join as heat climbs. Break sight by turning corners or outrun them, then stay clear for five seconds. A free-roam escape earns $400 and 60 REP. Get pinned at low speed for three seconds and you're busted.

## Quick races and garage

The original 3.11 km course through downtown, the tunnel and the hillside remains available separately.

- **Circuit race** pits you against five drivers for three laps with two-way traffic. Brake before the orange arrows. The minimap rotates with the car. Floor it on the long return straight.
- **Police pursuit** gives you one lap to get out. Watch the roadblock warnings for the open lane. If a patrol car holds you below roughly 12 km/h for three seconds, you get busted.
- **Time trial** clears other cars off the road. Beat your personal best to replace the ghost. Ghost poses are recorded at 10 Hz for runs of up to ten minutes.
- **Garage** opens the studio. Use the side arrows or A / D to switch cars. Hold **R** or **Rev engine** to hear the current engine, then release to hear the exhaust and turbo spool down. Drag to orbit and tilt, scroll or tap − / + to zoom, or use a preset view.

### Customize a car

[Garage preview](screenshots/garage.png) · [Rear view](screenshots/garage-rear.png) · [The same car in free roam](screenshots/custom-roam.png) · [Listen to the six engines](screenshots/engines.mp3)

| Tab | Options |
| --- | --- |
| Paint | Pick a swatch or use + to mix a custom color. Choose gloss, metallic or satin. |
| Vinyls | Twin stripes, Flash, Heritage, Circuit or Fade with a separate color picker. Clean removes vinyl. |
| Body kits | Factory, Street, Widebody and Track change the bodywork, wheel stance and aero details. |
| Rims | Six wheel designs and five alloy finishes. |
| Spoilers | Delete, Lip, Ducktail, GT wing and Time attack. |
| Specs | Compare speed, acceleration, handling and nitrous. |

Each edit saves locally for that car. Undo rolls back recent changes while you are viewing the car. Factory reset restores the current model’s stock appearance. Select car or Enter equips it for driving. Escape keeps your previous selection and retains your edits. Garage parts are cosmetic. Career performance upgrades live in the Workshop.

The cars use original procedural models. The engine demo was captured from the in-game Web Audio synthesizer, in this order.

| Car | Engine | Idle / redline (rpm) |
| --- | --- | --- |
| Raven GT-S | Twin-turbo inline-six | 870 / 8,200 |
| Kaiser RS | Turbo flat-six | 940 / 7,400 |
| VS-16 Sangre | Quad-turbo W16 | 740 / 6,900 |
| SV-X Agressa | V12 | 1,050 / 8,750 |
| F79 Stallion | Twin-turbo V8 | 810 / 7,800 |
| Aero-XT 765 | V10 | 1,120 / 9,100 |

The browser saves career progress, upgrades, preferences, car choice, event records and the fastest time-trial ghost locally. Use the same browser, hostname and port to resume. Clearing site data removes these saves.

## Controls

**Steering sensitivity** defaults to 125%. Use the gear icon on the title screen or open **Settings** while paused. The steering slider goes from 75% to 165% and saves as you adjust it. Small taps make lane changes at speed. For tight turns, brake before the intersection and hold the steering key through the corner. The handbrake initiates a slide.

| Action | Keyboard | Standard gamepad |
| --- | --- | --- |
| Accelerate | W or ↑ | Right trigger |
| Brake, then reverse | S or ↓ | Left trigger |
| Steer | A / D or ← / → | Left stick |
| Handbrake | Space | A |
| Nitrous | Shift while accelerating | X while accelerating |
| Rear view | Hold Q | Hold B |
| Cycle chase view | C | |
| Reset car on course | R | |
| Open the city map in free roam | M | Y |
| Join an event at its marker | E | A |
| Start a chase in free roam | H | |
| Pause or resume | Esc or P | Start |
| Select menu item | Enter | A |

Touch devices show driving buttons. Landscape gives the widest view of traffic. Open the gear icon on the main menu to set volume, music, blur or graphics quality. Medium and higher include real-time wet-road reflections. High and Ultra add ambient occlusion and live reflections of the surrounding city in your car’s paint and windows. Use Low for lighter devices. Render resolution adjusts under sustained load.

## Verify

Run `npm run typecheck`, `npm run build` and `npm run preview -- --host 127.0.0.1`. Vite serves the production build on [port 4173](http://127.0.0.1:4173/) by default.

The optional browser tests use Python Playwright. With the preview server running in a separate terminal, run the following in a disposable environment.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install playwright
.venv/bin/python -m playwright install chromium
APEX_URL=http://127.0.0.1:4173/ .venv/bin/python tests/garage.py
APEX_URL=http://127.0.0.1:4173/ .venv/bin/python tests/smoke.py
APEX_URL=http://127.0.0.1:4173/ .venv/bin/python tests/inputs.py
APEX_URL=http://127.0.0.1:4173/ .venv/bin/python tests/city.py
APEX_URL=http://127.0.0.1:4173/ .venv/bin/python tests/contacts.py
APEX_URL=http://127.0.0.1:4173/ .venv/bin/python tests/roads.py
```

Set `CHROME_CHANNEL=chrome` to use installed Chrome instead. The [race test](tests/smoke.py) checks navigation and live inputs, then advances the same vehicle, race, traffic and pursuit code at a fixed timestep with a test driver. The client exposes `window.__apex` in development and in production with the `?debug` query. The [input test](tests/inputs.py) uses the regular game page and checks keyboard, simulated multi-touch and emulated gamepad input through the visible HUD.

The [garage test](tests/garage.py) measures audio output and rev response on every car, exercises the parts menus and checks that the saved build reaches a moving car after reload. It also checks four viewport sizes.

The [road test](tests/roads.py) drives every shortcut and flyover both ways. It checks road levels and vehicle resets at crossings, samples traffic over 40 simulated seconds, measures steering response and verifies that sensitivity saves across a reload.

The [career test](tests/city.py) checks GPS, an arrest, all 12 events with a test driver, purchases, save persistence and the transition back to circuit racing. The [collision test](tests/contacts.py) checks head-on impacts, cross traffic, stopped wrecks, rivals, police, glancing blows, a wall and a five-car pileup. The simulation advances at 120 Hz and uses oriented rectangles to approximate vehicle footprints. Impacts transfer momentum and can spin the cars. The body panels do not deform.

The [artwork notes](ARTWORK.md) include the prompts for the title, sky and two architectural texture sheets. The city combines reusable, generated façades with modeled awnings, towers, fire escapes and rooftop details. Cars, signs, asphalt, trees and effects are generated by the code. Fonts are served locally through Fontsource.
