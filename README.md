# Le Kef Flight and Grand Prix du Kef

Two browser games that share one engine and one model of Le Kef, Tunisia. `index.html` is the flight. `race.html` is the street race.


A 3D browser flying game over the highlands of Le Kef, Tunisia, at golden hour. Built with Three.js, TypeScript and Vite. All geometry, textures and effects are generated in code, so there are no asset files to load.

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

| Key | Action |
| --- | --- |
| S / ↓ | Climb |
| W / ↑ | Dive |
| A D / ← → | Bank |
| Shift | Boost |
| Space | Fire a rocket and drop flares |
| F | Flares only |
| X | Test explosion ahead of the aircraft |
| R | Reset |
| I | Invert pitch |
| P | Turn post effects on or off, for comparison |
| H | Hide the controls list |

Touch devices get a thumb stick and buttons. Fly near all seven landmarks to complete the visited counter.

## Systems

| System | Where | How it works |
| --- | --- | --- |
| Terrain | `src/world` | `heightfield.ts` is one analytic height function. Web workers build 600 m chunks at three detail levels, in priority order, around a point ahead of the aircraft. |
| Aircraft | `src/aircraft` | Original twin-engine stealth jet in the spirit of the fictional F-52: chined hull, side intakes, diamond wings, canted tails, brushed gunmetal skin, gold-tinted reflective canopy. |
| Lighting | `src/environment` | Sun at 13.5°. A texel-snapped shadow map covers nearby ground. Workers ray-march the height field to bake mountain shadows for all ground. Fog and sky share one colour function. |
| Camera | `src/camera` | Damped heading, pitch and roll. Copies 50% of the bank, looks further ahead with speed, and widens from 56° to 86°. |
| Particles | `src/effects` | Ring-buffer pools. The CPU writes a particle once and the vertex shader animates its whole life. |
| Post | `src/post` | HDR scene, bloom from a separate depth-tested glow layer, radial blur at the frame edge, then ACES tone mapping and a warm grade. |

## Geography

Landmarks sit on one compressed route: Dar El Kous basilica, the Kasbah, Sidi Bou Makhlouf, the baths of Ras El Ain, Jebel Dyr, Althiburos and Jugurtha's Table. Distances are not to scale, and the buildings are stylised, not surveyed.

## Debugging

Open `/?debug` to get a `game` object in the console with the loop stopped. Call `game.step(1 / 30, { pitch: 0, roll: 0, boost: true })` and `game.render()` to advance it by hand.

## Grand Prix du Kef

Open `/race.html`. Ten cars race on a 3.54 km loop: the avenue, Porte de Tunis, Sidi Bou Makhlouf, the souk chicane, the climb, the hairpin under the ramparts, the Kasbah walls and the medina. The layout follows the real order of the districts, not surveyed streets. Teams, drivers and sponsors are invented.

| Key | Action |
| --- | --- |
| W S A D or arrows | Accelerate, brake, steer |
| Shift | Battery boost |
| Space | Open the rear wing (on the avenue, within one second of the car ahead) |
| Q E | Shift gears in manual |
| C, B | Change camera, look back |
| R, P, M, H | Back to track, pause, sound, key list |

A gamepad works too: triggers, left stick, A for boost, X for the wing, bumpers for gears. Phones get a steering pad and accelerate by themselves.

`src/race/` layout:

- `circuit.ts`: centre line, racing line, target speeds, and the road cut into the terrain.
- `CarPhysics.ts`: two-axle tyre model with downforce, gearbox, battery, movable wing and walls.
- `Rivals.ts`, `RaceDirector.ts`: opponents, start lights, laps, positions and results. Rivals adjust their pace by up to 5% to stay near you.
- `CarModel.ts`, `SteeringWheel.ts`, `TrackMesh.ts`, `StreetScene.ts`, `CityKit.ts`: everything you see.
- `RaceCamera.ts`, `RaceEffects.ts`, `RaceAudio.ts`, `RaceInput.ts`, `RaceHud.ts`: presentation. All sound is synthesised.
- `RaceGame.ts`: wires it together. `race.html?debug` exposes `window.game` and leaves the loop to you.
