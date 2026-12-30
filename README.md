# Le Kef Flight and Grand Prix du Kef

Two browser games that share one engine and one model of Le Kef, Tunisia. `index.html` is the flight. `race.html` is the street race.


In the flight you take a twin-engine stealth jet up at sunset and hold off five waves of raiders, or fly free past seven landmarks. Built with Three.js, TypeScript and Vite. The aircraft and the race car come from Blender, both opening films from Remotion, and code generates the terrain, city, effects and sound.

## Run

```sh
npm install
npm run dev      # dev server with hot reload
npm run build    # type check and production build into dist/
npm run preview  # serve the production build
npm test         # terrain, flight, camera, particle and race tests
```

You need a browser with WebGL 2.

## Flight controls

| Key | Gamepad | Action |
| --- | --- | --- |
| S / ↓, W / ↑ | Left stick | Climb, dive |
| A D / ← → | Left stick | Bank |
| Shift | Left trigger | Boost |
| Space | Right trigger or A | Cannon |
| F | X | Missile. It homes once the ring closes and the lock tone holds |
| G | B | Flares. They shake off missiles within 900 m |
| C | Y | Camera: chase, near, nose |
| P or Esc | Start | Pause |
| M, N, I, H | | Sound, music, invert pitch, key list |
| R | | Restart free flight |
| X, O | | Test explosion, post effects on or off |

Touch devices get a thumb stick and buttons.

## Mission

Raiders come in five waves. Hunters chase you. Strikers circle the Kasbah and wear the city down. You lose when the city falls or your third aircraft does. Kills within seven seconds of each other multiply the score up to five times. The hull repairs itself after five seconds without a hit. Veteran doubles the damage from cannon fire and strikes.

## Systems

| System | Where | How it works |
| --- | --- | --- |
| Terrain | `src/world` | `heightfield.ts` is one analytic height function. Web workers build 600 m chunks at three detail levels, in priority order, around a point ahead of the aircraft. |
| Aircraft | `src/aircraft` | Original twin-engine stealth jet in the spirit of the fictional F-52, loaded from `src/assets/models/jet.glb`. Flaperons, stabilators, rudders and nozzle petals move with the controls. |
| Combat | `src/combat` | Waves, raider pilots, lock-on, homing missiles and tracers. It runs without a renderer, so the tests play whole missions. |
| Sound | `src/audio` | Mixing desk, layered score, engines, weapons and warnings. See Sound below. |
| Lighting | `src/environment` | Sun at 13.5°. A texel-snapped shadow map covers nearby ground. Workers ray-march the height field to bake mountain shadows for all ground. Fog and sky share one colour function. |
| Camera | `src/camera` | Damped heading, pitch and roll. Copies 50% of the bank, looks further ahead with speed, and widens from 56° to 86°. |
| Particles | `src/effects` | Ring-buffer pools. The CPU writes a particle once and the vertex shader animates its whole life. |
| Post | `src/post` | HDR scene, bloom from a separate depth-tested glow layer, radial blur at the frame edge, then ACES tone mapping and a warm grade. |

## Geography

Landmarks sit on one compressed route: Dar El Kous basilica, the Kasbah, Sidi Bou Makhlouf, the baths of Ras El Ain, Jebel Dyr, Althiburos and Jugurtha's Table. Distances are not to scale, and the buildings are stylised, not surveyed.

## Debugging

Open `/?debug` to get a `game` object in the console with the loop stopped. Call `game.step(1 / 30, { pitch: 0, roll: 0, boost: true, gun: false })` and `game.render()` to advance it by hand.

## Blender models

`blender/build.py` builds the jet, the raider and the missile from code, then bakes panel lines, wear and markings into textures. You need Python 3.13 and Blender's own Python package. The finished files are in `src/assets/models`, so the game does not need Blender to run.

```sh
pip install bpy==5.3.1
node blender/decals.mjs            # markings sheet, needs Playwright
python blender/build.py --quick    # small textures, about 20 seconds
python blender/build.py            # final textures, a few minutes
python blender/film.py film/public/shots/hero --shot hero   # studio frames for the film
```

## Opening film

`film/` is a Remotion project with its own `package.json`. It cuts Cycles renders of the jet together with footage captured from the running game. `score.py` synthesises the music.

```sh
npx vite --port 5199               # the game, for capture
node film/capture.mjs              # game footage into film/public/shots
python film/score.py               # needs numpy
cd film && npm install && npm run render
```

Copy `film/out/le-kef-flight.mp4` to `public/film/` to use it in the game. Remotion is free for individuals and for companies of up to three people. Larger companies need a licence: see its LICENSE.md.

## Grand Prix du Kef

Open `/race.html`. Ten cars race on a 3.54 km loop: the avenue, Porte de Tunis, Sidi Bou Makhlouf, the souk chicane, the climb, the hairpin under the ramparts, the Kasbah walls and the medina. The layout follows the real order of the districts, not surveyed streets. Teams, drivers and sponsors are invented.

| Key | Action |
| --- | --- |
| W S A D or arrows | Accelerate, brake, steer |
| Shift | Battery boost |
| Space | Open the rear wing (on the avenue, within one second of the car ahead) |
| Q E | Shift gears in manual |
| C, B | Change camera, look back |
| R, P, M, N, H | Back to track, pause, sound, music, key list |

A gamepad works too: triggers, left stick, A for boost, X for the wing, bumpers for gears. Phones get a steering pad and accelerate by themselves.

`src/race/` layout:

- `circuit.ts`: centre line, racing line, target speeds, and the road cut into the terrain.
- `CarPhysics.ts`: two-axle tyre model with downforce, gearbox, battery, movable wing and walls.
- `Rivals.ts`, `RaceDirector.ts`: opponents, start lights, laps, positions and results. Rivals adjust their pace by up to 5% to stay near you.
- `Suspension.ts`, `roadSurface.ts`: four spring-dampers, tyres and anti-roll bars on a road with kerbs, bumps and paving. Physics and graphics share it.
- `CarModel.ts`, `CarGrid.ts`, `carMaterials.ts`: the rig, the instanced drawing of the whole field, and paint, carbon, tyre and lamp shaders.
- `StreetProbes.ts`: HDR pictures of the street that the clear coat mirrors.
- `SteeringWheel.ts`, `TrackMesh.ts`, `StreetScene.ts`, `CityKit.ts`: everything you see.
- `RaceCamera.ts`, `RaceEffects.ts`, `RaceAudio.ts`, `RaceInput.ts`, `RaceHud.ts`: presentation.
- `RaceGame.ts`: wires it together. `race.html?debug` exposes `window.game` and leaves the loop to you.

### How the car is made

`blender/car.py` models the car, bakes it and writes `src/assets/models/car.glb`. The design is original.

| Step | Where |
| --- | --- |
| Subdivision surface | Nose, tub, airbox, sidepods, halo and driver are low cages under a Subdivision Surface modifier |
| Bevel | Every panel, wing plate, upright, wheel and lamp gets a Bevel modifier |
| PBR materials | One baked atlas each for car and wheels: colour, roughness, metalness, normals |
| Clear coat | Lacquer layer on paint, carbon, helmet and stickers |
| Ray tracing | Cycles traces the shading in the textures, the soft shadow under the car, the wheel picture and the studio shots of the film. The running game uses rasterised graphics and does not trace rays |
| Rig | Body, hubs, steering, wheels, rear flap and 24 arms that follow their joints |
| Suspension | Seven degrees of freedom, solved 480 times a second |
| HDRI | 14 HDR probes photographed around the lap when the game starts |
| Emission | Rain light, side lamps, brake discs and screens feed the bloom pass |
| Motion blur | Per pixel, from camera and car movement. Wheels blur along their own rotation |
| Tone mapping | ACES curve in the final pass |
| Instancing | Ten cars and their 40 wheels take about 65 draw calls, shadows included. A full frame fell from 859 to 549 |

```sh
python blender/car.py --quick                      # small textures, about 40 seconds
python blender/car.py                              # final textures, about 6 minutes
node film/capture-race.mjs --decals decals.png     # sticker sheet, with the dev server on port 5199
python blender/car_film.py film/public/shots/race/hero --shot hero --decals decals.png   # also cage, bevel, pbr, coat
node film/capture-race.mjs                         # street shots
python film/race_score.py
cd film && npm run render:race                     # writes out/grand-prix-du-kef.mp4, copy it to public/film/
```

## Sound

`sound/` holds a small studio in Python: orchestra, choir, oud, nay, zokra, darbuka, taiko, engines and explosions, all made from code with no samples. It writes MP3 files to `src/assets/sound`, so the games do not need Python to run.

- `studio.py`: instruments, room reverb, loudness and saving. Loops wrap their own echo, so they repeat without a click.
- `music.py`: two original scores in D hijaz, one minute each. Each has four layers that run in step, plus short cues for lights, waves, wins and losses.
- `effects.py`: the V6 at four engine speeds with and without load, tyres, kerbs, crashes, crowd, jet, afterburner, cannon, missiles and blasts.

The games mix it live. `src/audio/Stage.ts` is the mixing desk, `Score.ts` fades the layers in time, and `RaceAudio.ts` and `FlightAudio.ts` decide what you hear. The music follows the action: speed, close rivals and the last lap in the race, and raiders, missiles and damage in the flight. M turns all sound off. N turns the music off, and so does a button in the pause menu.

```sh
python sound/music.py       # needs numpy and ffmpeg, about a minute
python sound/effects.py
```

## Hosting

`netlify.toml` holds the Netlify build. `public/_redirects` and `public/_headers` hold the addresses and cache rules. `/` shows `home.html`, `/flight` the flight and `/race` the race.
