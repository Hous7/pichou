import * as THREE from 'three';
import { AdaptiveResolution } from '../core/AdaptiveResolution';
import type { Film } from '../ui/Film';
import { clamp, damp, hash2, lerp, saturate, wrapAngle } from '../core/math';
import { FOG_DENSITY, installAtmosphericFog } from '../environment/atmosphere';
import { GoldenHourLighting, STREET_COVERAGE } from '../environment/GoldenHourLighting';
import { Sky } from '../environment/Sky';
import { PostPipeline } from '../post/PostPipeline';
import { STREET_LOD } from '../world/chunkBuilder';
import { installGroundModifier, installKeepOut } from '../world/heightfield';
import { LandmarkSystem } from '../world/landmarks/LandmarkSystem';
import { siteById } from '../world/landmarkSites';
import { TerrainSystem } from '../world/TerrainSystem';
import { autopilot } from './autopilot';
import { CarGrid, SHUTTER, type CarParts } from './CarGrid';
import type { CarModel, CarPose } from './CarModel';
import { CarPhysics, MAX_RPM, type CarContext, type DriverInput } from './CarPhysics';
import { carveGround, circuit, lapDistance, nearCircuit, START_S } from './circuit';
import { RaceAudio, type PassingCar } from './RaceAudio';
import { RaceCamera, VIEW_NAMES, type CameraTarget } from './RaceCamera';
import { formatTime, RaceDirector, type RaceEvent } from './RaceDirector';
import { RaceEffects } from './RaceEffects';
import { loadStore, RaceHud, saveStore } from './RaceHud';
import { RaceInput, type RaceAction } from './RaceInput';
import { Rival, TEAMS, type OnTrack } from './Rivals';
import { SteeringWheel } from './SteeringWheel';
import { StreetProbes } from './StreetProbes';
import { StreetScene } from './StreetScene';
import { Suspension } from './Suspension';
import { GRID_SLOTS, gridSlot } from './TrackMesh';

// Every module that samples terrain must see the road cut and the cleared street.
installGroundModifier(carveGround);
installKeepOut(nearCircuit);

const MAX_STEP = 1 / 60;
const MAX_PIXEL_RATIO = 1.75;
const PLAYER_SLOT = 7;
const PACE = { rookie: 0.84, pro: 0.9, legend: 0.96 };
const HELP = { full: 0.9, some: 0.45, none: 0 };
const INTRO = 3.4;
const RECORD_STORE = 'kef-gp-record';
const GHOST_RATE = 20;
const IDLE: DriverInput = { throttle: 0, brake: 0, steer: 0, ers: false, drs: false };
const FORWARD = new THREE.Vector3(0, 0, 0);
const CIRCLES = [-1.75, 0, 1.75];

type Stage = 'menu' | 'intro' | 'drive' | 'after';

interface Lap {
  time: number;
  /** x, z, heading, repeating at GHOST_RATE. */
  path: number[];
}

export class RaceGame {
  readonly car = new CarPhysics();
  readonly race = new RaceCamera();
  readonly input = new RaceInput();
  readonly terrain = new TerrainSystem({
    bands: [
      { radius: 1.9, lod: STREET_LOD },
      { radius: 3.4, lod: 0 },
      { radius: 6, lod: 1 },
      { radius: 11, lod: 2 },
    ],
    propRadius: 4.2,
    createWorker: () => new Worker(new URL('./race.worker.ts', import.meta.url), { type: 'module' }),
  });
  readonly hud: RaceHud;
  rivals: Rival[] = [];
  director!: RaceDirector;
  stage: Stage = 'menu';
  private readonly renderer: THREE.WebGLRenderer;
  private readonly post: PostPipeline;
  private readonly scene = new THREE.Scene();
  private readonly sky = new Sky();
  private readonly lighting = new GoldenHourLighting(STREET_COVERAGE);
  private readonly landmarks = new LandmarkSystem();
  private readonly street = new StreetScene();
  private readonly effects = new RaceEffects();
  private readonly audio = new RaceAudio();
  private readonly models: CarModel[];
  private readonly grid: CarGrid;
  private readonly probes: StreetProbes;
  /** Springs of each rival. The player's belong to the physics. */
  private readonly springs = TEAMS.slice(1).map(() => new Suspension());
  private frameTime = 0;
  private readonly wheel = new SteeringWheel(0x23252b);
  private readonly timer = new THREE.Timer();
  private readonly resolution: AdaptiveResolution;
  private readonly home: THREE.Vector3;
  private readonly me: OnTrack = { s: 0, lat: 0, speed: 0 };
  private readonly field: OnTrack[] = [];
  private readonly target: CameraTarget = { x: 0, y: 0, z: 0, heading: 0, slope: 0, speed: 0, s: 0, gLong: 0, gLat: 0, rumble: 0 };
  private readonly bodies: THREE.Matrix4[] = [];
  private readonly look = { speed: 0, vanishingPoint: new THREE.Vector2(0.5, 0.5), motion: { dt: 0, shutter: SHUTTER, bodies: this.bodies } };
  private readonly scratch = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly pose = {} as CarPose;
  private time = 0;
  private stageTime = 0;
  private ready = false;
  private paused = false;
  private started = -1;
  private excitement = 0;
  private towerTimer = 0;
  private wrongWay = 0;
  private gear = 1;
  private record: Lap;
  private recording: number[] = [];
  private keysHidden = false;

  constructor(canvas: HTMLCanvasElement, hud: RaceHud, parts: CarParts, private readonly film: Film) {
    installAtmosphericFog();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.post = new PostPipeline(this.renderer);
    this.scene.fog = new THREE.FogExp2(0xffffff, FOG_DENSITY);
    this.scene.environment = Sky.createEnvironment(this.renderer);
    this.scene.environmentIntensity = 1.3;

    const kasbah = siteById('kasbah');
    this.home = new THREE.Vector3(kasbah.x, 0, kasbah.z);
    this.grid = new CarGrid(parts, TEAMS);
    this.models = this.grid.cars;
    this.grid.ghost.visible = false;
    this.models[0].body.add(this.wheel.group);
    this.probes = new StreetProbes(this.renderer, Sky.createEnvironment(this.renderer, StreetProbes.size), this.grid.shiny);
    this.scene.add(
      this.sky.group, this.lighting.group, this.terrain.group, this.landmarks.group,
      this.street.group, this.effects.group, this.grid.ghost, this.grid.group,
    );

    const saved = loadStore<Lap>(RECORD_STORE);
    this.record = { time: saved.time ?? 0, path: saved.path ?? [] };

    this.hud = hud;
    this.hud.onStart = () => this.begin();
    this.hud.onResume = () => this.setPaused(false);
    this.hud.onQuit = () => this.toMenu();
    this.hud.onFilm = () => this.watchFilm(false);
    this.hud.onMusic = () => this.toggleMusic();
    this.hud.music(this.audio.stage.musicOn);
    this.input.onAction((a) => this.act(a));
    this.hud.mountTouch(this.input.touch, (a) => this.input.trigger(a));
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.race.shakeEnabled = false;
      this.post.blurEnabled = false;
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && (this.stage === 'drive' || this.stage === 'intro')) this.setPaused(true);
    });

    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    this.resolution = new AdaptiveResolution(ratio, (scale) => this.resize(scale));
    this.resize(ratio);
    window.addEventListener('resize', () => this.resize());
    this.timer.connect(document);
    // The menu has music, which browsers allow after the first touch or key.
    for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, () => this.audio.start(), { once: true });
    this.toMenu();
  }

  start(): void {
    this.renderer.setAnimationLoop((now) => {
      this.timer.update(now);
      const frame = this.timer.getDelta();
      // The film covers the page. Skip drawing, but keep building the city.
      this.audio.curtain(this.film.playing);
      if (this.film.playing) {
        if (!this.ready) this.step(frame);
        return;
      }
      if (this.ready) this.resolution.update(frame);
      this.step(frame);
      if (this.ready) this.render();
    });
  }

  // --- Sessions ---

  /** Browsers block sound before the first click, so the opening run is silent. */
  watchFilm(silent: boolean): void {
    this.audio.curtain(true);
    this.hud.cover(true);
    this.film.play(silent, () => {
      this.timer.reset();
      this.hud.cover(false);
    });
  }

  /** The menu plays over a live race filmed by trackside cameras. */
  private toMenu(): void {
    this.setPaused(false);
    this.stage = 'menu';
    this.line('race', 99, 0.86);
    this.director.rolling();
    this.car.reset(START_S + 40, 0);
    this.car.forward = 55;
    this.car.gear = 5;
    this.rivals.forEach((r, i) => {
      r.reset(START_S + 58 + i * 17, 0);
      r.speed = 55;
    });
    this.effects.clear();
    this.street.setLights(0);
    this.hud.lights(0, false);
    this.audio.rest();
    this.audio.setScene('menu');
    this.race.snap(this.car as never);
    this.hud.show('menu', this.record.time);
  }

  private begin(): void {
    const { settings } = this.hud;
    this.audio.start();
    this.setPaused(false);
    this.effects.clear();
    const trial = settings.mode === 'trial';
    this.line(settings.mode, trial ? Infinity : settings.laps, PACE[settings.rivals]);
    this.stageTime = 0;
    this.gear = 1;
    this.wrongWay = 0;
    this.started = -1;
    this.hud.begin(this.director);
    this.hud.show('race');
    this.street.setLights(0);
    this.syncTarget();
    this.race.snap(this.target);
    if (trial) {
      this.stage = 'drive';
      this.car.reset(START_S - 230, 0);
      this.car.forward = 50;
      this.car.gear = 5;
      this.car.battery = 1;
      this.syncMe();
      this.line('trial', Infinity, 1);
      this.hud.begin(this.director);
      this.director.rolling();
      this.syncTarget();
      this.race.snap(this.target);
      this.hud.toast('Time trial', this.record.time ? `Beat ${formatTime(this.record.time)}` : 'Set a lap to race your ghost');
      this.audio.setScene('race');
    } else {
      this.stage = 'intro';
      this.audio.setScene('grid');
    }
  }

  private pace = 0.85;

  /** Sets up entrants. In a race everyone starts from the grid. */
  private line(mode: 'race' | 'trial', laps: number, pace: number): void {
    this.pace = pace;
    const trial = mode === 'trial';
    if (!trial) {
      const mine = gridSlot(PLAYER_SLOT);
      this.car.reset(mine.s, mine.lat);
      this.car.battery = 1;
    }
    this.rivals = trial ? [] : TEAMS.slice(1, GRID_SLOTS).map((team, i) => new Rival(i, team));
    this.rivals.forEach((r, i) => {
      const slot = gridSlot(i < PLAYER_SLOT ? i : i + 1);
      r.reset(slot.s, slot.lat);
    });
    this.syncMe();
    this.field.length = 0;
    this.field.push(this.me, ...this.rivals);
    this.director = new RaceDirector(
      mode,
      laps,
      [{ team: TEAMS[0], car: this.me, isPlayer: true }, ...this.rivals.map((r) => ({ team: r.team, car: r, isPlayer: false }))],
      (e) => this.onEvent(e),
    );
    this.models.forEach((m, i) => (m.group.visible = i === 0 || !trial));
    this.grid.ghost.visible = false;
    this.springs.forEach((s) => s.reset());
    this.recording = [];
  }

  private onEvent(e: RaceEvent): void {
    if (this.stage === 'menu') return;
    if (e.type === 'light') {
      this.street.setLights(e.count);
      this.hud.lights(e.count, true);
      this.audio.setScene('lights');
      this.audio.light(e.count);
    } else if (e.type === 'go') {
      this.street.setLights(0);
      this.hud.lights(0, false);
      this.hud.toast('Go', '', 'good');
      this.audio.go();
      this.audio.setScene('race');
      this.excitement = 1;
    } else if (e.type === 'position') {
      this.audio.cue(e.to < e.from ? 'gain' : 'lost');
      this.hud.toast(`P${e.to}`, e.to < e.from ? 'Position gained' : 'Position lost', e.to < e.from ? 'good' : '');
    } else if (e.type === 'corner') {
      if (this.stage === 'drive') this.hud.corner(e.name);
    } else if (e.type === 'finalLap') {
      this.hud.toast('Final lap');
      this.audio.cue('final');
    } else if (e.type === 'lap' && e.entrant.isPlayer) {
      this.onLap(e.time, e.best);
    } else if (e.type === 'fastest' && e.entrant.isPlayer) {
      this.audio.cue('record');
      this.hud.toast('Fastest lap', formatTime(e.time), 'purple');
    } else if (e.type === 'finish' && e.entrant.isPlayer) {
      this.stage = 'after';
      this.stageTime = 0;
      this.excitement = 1;
      this.audio.cue(e.position <= 3 ? 'win' : 'finish');
      this.audio.setScene('after');
      this.hud.toast(e.position === 1 ? 'Winner' : `P${e.position}`, 'Chequered flag', e.position <= 3 ? 'good' : '');
    }
  }

  private onLap(time: number, best: boolean): void {
    const record = !this.record.time || time < this.record.time;
    if (record) {
      this.record = { time, path: this.director.mode === 'trial' ? this.recording : this.record.path };
      // A race lap sets the time to beat, but only trial laps leave a ghost.
      saveStore(RECORD_STORE, this.record);
    }
    if (record && this.director.mode === 'trial') this.audio.cue('record');
    if (this.director.mode === 'trial') this.hud.toast(formatTime(time), record ? 'New record' : `+${(time - this.record.time).toFixed(3)}`, record ? 'purple' : '');
    else if (best && this.director.player.laps > 1) this.hud.toast(formatTime(time), 'Your best lap', 'good');
    this.recording = [];
  }

  private act(a: RaceAction): void {
    if (a === 'mute') {
      this.audio.setMuted(!this.audio.muted);
      this.hud.toast(this.audio.muted ? 'Sound off' : 'Sound on');
    }
    if (a === 'music') this.toggleMusic();
    if (a === 'post') this.post.bloomEnabled = this.post.blurEnabled = this.post.gradeEnabled = !this.post.gradeEnabled;
    if (this.stage === 'menu') return;
    if (a === 'pause' && this.stage !== 'after') this.setPaused(!this.paused);
    if (this.paused) return;
    if (a === 'camera') this.hud.toast(VIEW_NAMES[this.race.cycle()]);
    if (a === 'help') this.hud.toggleKeys();
    if (this.stage !== 'drive') return;
    if (a === 'shiftUp') this.car.shift(1);
    if (a === 'shiftDown') this.car.shift(-1);
    if (a === 'reset' && this.director.phase === 'racing') this.recover();
  }

  private toggleMusic(): void {
    const { stage } = this.audio;
    stage.setMusic(!stage.musicOn);
    this.hud.music(stage.musicOn);
    this.hud.toast(stage.musicOn ? 'Music on' : 'Music off');
  }

  /** Puts the car back on the racing line, rolling. */
  private recover(): void {
    const { s } = this.car.place;
    const battery = this.car.battery;
    this.car.reset(s, circuit.at(s).line);
    this.car.battery = battery;
    this.car.forward = 12;
    this.syncTarget();
    this.race.snap(this.target);
  }

  private setPaused(on: boolean): void {
    if (this.paused === on) return;
    this.paused = on;
    if (on) this.audio.silence();
    this.hud.show(on ? 'pause' : 'race');
  }

  // --- Simulation ---

  step(frame: number, input?: DriverInput): void {
    if (!this.ready) {
      this.terrain.update(this.home, FORWARD);
      const progress = this.terrain.readiness(this.home, 3000);
      this.hud.loading(progress);
      if (progress < 1) return;
      this.ready = true;
    }
    this.terrain.update(this.home, FORWARD);
    this.frameTime = this.paused ? 0 : frame;
    if (this.paused) {
      this.input.read();
      return;
    }
    const driver = input ?? this.input.read();
    let left = Math.min(frame, 0.1);
    while (left > 1e-5) {
      const dt = Math.min(left, MAX_STEP);
      left -= dt;
      this.simulate(dt, driver);
    }
    this.updateHud(frame);
    this.updateAudio();
  }

  private simulate(dt: number, driver: DriverInput): void {
    this.time += dt;
    this.stageTime += dt;
    if (this.stage === 'intro' && this.stageTime > INTRO) {
      this.stage = 'drive';
      this.race.snap(this.target);
      this.director.begin();
      this.hud.lights(0, true);
    }

    const { director, car } = this;
    const running = director.running;
    const { settings } = this.hud;
    const self = this.stage === 'drive';
    let control = self ? driver : running ? autopilot(car, 0.86) : IDLE;
    if (this.stage === 'after') control = { ...control, throttle: control.throttle * (car.forward < 48 ? 1 : 0) };
    const help = self ? HELP[settings.help] : 0;
    const context: CarContext = {
      help,
      tractionControl: !self || settings.help !== 'none',
      drsAllowed: self && director.drsAllowed,
      slipstream: this.slipstream(),
      manual: self && settings.gears === 'manual',
    };
    if (help > 0.6 || this.input.touch.active) control = { ...control, drs: control.drs || director.drsAllowed };

    if (running) {
      if (self && this.started < 0 && control.throttle > 0) {
        this.started = director.time;
        if (director.mode === 'race' && director.time > 0.02) this.hud.toast('Go', `Reaction ${director.time.toFixed(3)} s`, director.time < 0.3 ? 'good' : '');
      }
      car.update(dt, control, context);
    } else {
      // On the grid the pedals only blip the engine.
      car.throttle = damp(car.throttle, driver.throttle, 10, dt);
      car.rpm = damp(car.rpm, 4200 + 5200 * car.throttle + 300 * Math.sin(this.time * 31) * car.throttle, 7, dt);
      car.brake = 1;
    }
    this.syncMe();
    if (running) {
      const launch = this.stage === 'menu' ? 99 : director.time;
      const mine = director.player.progress;
      for (const r of this.rivals) {
        // Rivals push harder when you pull away and ease off when you drop back, by up to 5%.
        const lead = this.stage === 'drive' ? mine - director.entrants[r.index + 1].progress : 0;
        const push = clamp((Math.abs(lead) - 25) / 220, 0, 1) * Math.sign(lead) * 0.05;
        r.update(dt, Math.min(0.985, this.pace - r.index * 0.0045 + push), launch, this.field, this.time);
      }
      this.contacts();
      this.syncMe();
    }
    director.update(dt);

    this.wallEffects();
    this.tyreEffects(dt);
    this.recordGhost();
    this.syncModels(dt);
    this.syncTarget();
    if (this.stage === 'intro') this.race.sweep(gridSlot(PLAYER_SLOT).s, this.target, saturate(this.stageTime / INTRO));
    else if (this.stage === 'menu' || this.stage === 'after') this.race.television(this.target, dt);
    else {
      this.race.lookBack = this.input.lookBack;
      this.race.update(this.target, dt);
    }
    const seated = self && this.stage === 'drive' && this.race.view === 'cockpit';
    this.models[0].headVisible = !seated;
    this.wheel.group.visible = seated;
    if (seated) this.wheel.update(car.steerAngle, car.gear, Math.abs(car.forward) * 3.6, car.battery, saturate((car.rpm / MAX_RPM - 0.62) / 0.36));
    if (self && !this.keysHidden && director.time > 25) {
      this.keysHidden = true;
      this.hud.hideKeys();
    }

    if (this.stage === 'after') {
      if (Math.floor(this.stageTime * 3) !== Math.floor((this.stageTime - dt) * 3) && this.stageTime < 9 && director.position(director.player) <= 3) {
        const p = circuit.at(START_S + 30 + 60 * hash2(Math.floor(this.stageTime * 3), 3));
        this.effects.firework(p.x - 45 + 90 * Math.random(), p.y + 42 + 20 * Math.random(), p.z);
      }
      if (this.stageTime > 3.6 && this.stageTime - dt <= 3.6) {
        this.hud.results(director);
        this.hud.show('results');
      }
      if (this.stageTime > 3.6 && Math.floor(this.stageTime) !== Math.floor(this.stageTime - dt)) this.hud.results(director);
    }

    const near = lapDistance(car.place.s + 110) < 170 ? 1 : 0.25;
    this.excitement = damp(this.excitement, near, 0.8, dt);
    this.effects.update(this.time);
    this.street.update(this.time, this.excitement, this.race.camera.position);
    this.landmarks.update(this.home, this.time);
    this.sky.update(this.time);
  }

  private syncMe(): void {
    this.me.s = this.car.place.s;
    this.me.lat = this.car.place.lat;
    this.me.speed = Math.max(0, this.car.forward);
  }

  private syncTarget(): void {
    const { car, target } = this;
    const at = circuit.at(car.place.s);
    target.x = car.x;
    target.y = car.y;
    target.z = car.z;
    target.heading = car.heading;
    target.slope = at.slope * Math.cos(car.heading - at.heading);
    target.speed = car.speed;
    target.s = car.place.s;
    target.gLong = car.gLong;
    target.gLat = car.gLat;
    target.rumble = car.onKerb ? saturate(car.speed / 25) : car.offLine ? 0.4 * saturate(car.speed / 25) : 0;
  }

  /** Strength of the tow from a car ahead, 0..1. */
  private slipstream(): number {
    let tow = 0;
    for (const r of this.rivals) {
      const gap = circuit.gap(this.me.s, r.s);
      if (gap < 4 || gap > 45 || Math.abs(r.lat - this.me.lat) > 1.7) continue;
      tow = Math.max(tow, 1 - gap / 45);
    }
    return this.car.speed > 35 ? tow : 0;
  }

  /** Car-to-car contact. Each car is three circles along its length. */
  private contacts(): void {
    const { car } = this;
    const reach = 1.9;
    for (const r of this.rivals) {
      const dx = r.x - car.x;
      const dz = r.z - car.z;
      if (dx * dx + dz * dz > 36) continue;
      let deepest = 0;
      let nx = 0;
      let nz = 0;
      for (const a of CIRCLES) {
        const ax = car.x - Math.sin(car.heading) * a;
        const az = car.z - Math.cos(car.heading) * a;
        for (const b of CIRCLES) {
          const ex = r.x - Math.sin(r.heading) * b - ax;
          const ez = r.z - Math.cos(r.heading) * b - az;
          const d = Math.hypot(ex, ez) || 1e-3;
          if (reach - d > deepest) {
            deepest = reach - d;
            nx = ex / d;
            nz = ez / d;
          }
        }
      }
      if (deepest <= 0) continue;
      car.x -= nx * deepest * 0.6;
      car.z -= nz * deepest * 0.6;
      const i = circuit.indexAt(r.s);
      const across = -nx * circuit.tz[i] + nz * circuit.tx[i];
      r.lat += across * deepest * 0.4;

      const sin = Math.sin(car.heading);
      const cos = Math.cos(car.heading);
      const vx = -sin * car.forward + cos * car.sideways;
      const vz = -cos * car.forward - sin * car.sideways;
      const rx = circuit.tx[i] * r.speed - circuit.tz[i] * r.lateral;
      const rz = circuit.tz[i] * r.speed + circuit.tx[i] * r.lateral;
      const closing = (vx - rx) * nx + (vz - rz) * nz;
      if (closing <= 0) continue;
      const impulse = closing * 0.62;
      const lever = (nx * cos - nz * sin) * Math.sign(-(nx * sin + nz * cos));
      car.push(-nx * impulse, -nz * impulse, clamp(-lever * impulse * 0.05, -0.5, 0.5));
      const along = nx * circuit.tx[i] + nz * circuit.tz[i];
      r.hit(across * impulse, -along * impulse);
      if (closing > 1.2) {
        this.effects.spray((car.x + r.x) / 2, car.y + 0.25, (car.z + r.z) / 2, vx, vz, Math.min(30, 6 + closing * 3));
        this.race.shake(clamp(closing * 0.05, 0.05, 0.6));
        this.audio.impact(closing * 0.7);
      }
    }
    car.place = circuit.project(car.x, car.z, car.place.index);
  }

  private wallEffects(): void {
    const { car } = this;
    const vx = -Math.sin(car.heading) * car.forward;
    const vz = -Math.cos(car.heading) * car.forward;
    for (const hit of car.impacts) {
      this.effects.spray(hit.x, car.y + 0.3, hit.z, vx, vz, Math.min(40, 3 + hit.force * 3), 2 + hit.force * 0.3);
      if (hit.force > 2) {
        this.effects.dust(hit.x, car.y, hit.z, vx, vz);
        this.race.shake(clamp(hit.force * 0.055, 0.05, 0.9));
        if (this.stage !== 'menu') this.audio.impact(hit.force);
      }
      if (this.stage !== 'menu') this.audio.scrape(0.35 + hit.force * 0.1);
    }
  }

  private tyreEffects(dt: number): void {
    const { car } = this;
    if (!this.director.running) return;
    const sin = Math.sin(car.heading);
    const cos = Math.cos(car.heading);
    const vx = -sin * car.forward + cos * car.sideways;
    const vz = -cos * car.forward - sin * car.sideways;
    const lock = car.brake > 0.85 && car.forward > 30 ? 0.22 : 0;
    const launch = car.throttle > 0.9 && car.forward < 14 && car.forward > 0.3 ? 0.55 : 0;
    for (const side of [-1, 1]) {
      for (const axle of [-1.75, 1.75]) {
        const slide = axle < 0 ? Math.max(car.frontSlide * 0.7, lock) : Math.max(car.rearSlide, launch, lock * 0.6);
        const x = car.x - sin * -axle + cos * side * 0.78;
        const z = car.z - cos * -axle - sin * side * 0.78;
        this.effects.mark(`${side}${axle}`, x, car.y, z, car.heading, axle < 0 ? 0.28 : 0.36, slide * 0.6);
        if (slide > 0.32 && Math.random() < slide * dt * 60) this.effects.tyreSmoke(x, car.y, z, vx, vz, slide);
        if (car.offLine && car.forward > 15 && Math.random() < dt * 14) this.effects.dust(x, car.y, z, vx, vz);
      }
    }
    // Titanium skids spark when the springs let the floor touch the road.
    const spark = (x: number, y: number, z: number, speed: number, ux: number, uz: number, springs: Suspension) => {
      if (speed <= 45 || springs.clearance > 0.001 || Math.random() >= dt * 60) return;
      this.effects.spray(x, y, z, ux * speed, uz * speed, 5, 2);
      if (springs === car.suspension && this.stage !== 'menu') this.audio.scrape(0.3);
    };
    spark(car.x + sin * 1.6, car.y, car.z + cos * 1.6, car.forward, -sin, -cos, car.suspension);
    for (const r of this.rivals) {
      if (Math.abs(circuit.gap(car.place.s, r.s)) > 160) continue;
      const s = Math.sin(r.heading);
      const c = Math.cos(r.heading);
      spark(r.x + s * 1.6, r.y, r.z + c * 1.6, r.speed, -s, -c, this.springs[r.index]);
    }
  }

  private recordGhost(): void {
    const { director, car } = this;
    const { ghost } = this.grid;
    if (director.mode !== 'trial' || this.stage !== 'drive' || director.player.progress < 0) return;
    const t = director.lapTime(director.player) * GHOST_RATE;
    while (this.recording.length / 3 <= t) this.recording.push(+car.x.toFixed(2), +car.z.toFixed(2), +car.heading.toFixed(4));
    const { path } = this.record;
    const i = Math.floor(t);
    const n = path.length / 3;
    ghost.visible = i + 1 < n;
    if (!ghost.visible) return;
    const f = t - i;
    const x = lerp(path[i * 3], path[i * 3 + 3], f);
    const z = lerp(path[i * 3 + 1], path[i * 3 + 4], f);
    const h = path[i * 3 + 2] + wrapAngle(path[i * 3 + 5] - path[i * 3 + 2]) * f;
    const at = circuit.locate(x, z, 40);
    const y = at ? circuit.at(at.s).y : 0;
    ghost.position.set(x, y + 0.02, z);
    // Clear when it overlaps your car, full strength from 7 m away.
    this.grid.ghostPaint.opacity = 0.2 * clamp((Math.hypot(x - car.x, z - car.z) - 2) / 5, 0, 1);
    ghost.rotation.set(at ? circuit.at(at.s).slope : 0, h, 0, 'YXZ');
  }

  private readonly lastSpeeds = TEAMS.map(() => 0);
  private readonly surge = TEAMS.map(() => 0);

  private syncModels(dt: number): void {
    const { car, pose } = this;
    const at = circuit.at(car.place.s);
    pose.x = car.x;
    pose.y = car.y;
    pose.z = car.z;
    pose.heading = car.heading;
    pose.slope = at.slope * Math.cos(car.heading - at.heading);
    pose.speed = car.forward;
    pose.steer = car.steerAngle;
    pose.brake = car.brake;
    pose.gLat = car.gLat;
    pose.drs = car.drsOpen;
    this.models[0].update(pose, car.suspension, dt);
    this.rivals.forEach((r, i) => {
      const p = circuit.at(r.s);
      pose.x = r.x;
      pose.y = r.y;
      pose.z = r.z;
      pose.heading = r.heading;
      pose.slope = p.slope;
      pose.speed = r.speed;
      pose.steer = r.steer + r.wobble;
      pose.brake = this.director.running ? r.braking : 1;
      pose.gLat = p.curvature * r.speed * r.speed;
      pose.drs = false;
      const springs = this.springs[i];
      const gLong = (r.speed - this.lastSpeeds[i]) / dt;
      this.lastSpeeds[i] = r.speed;
      this.surge[i] = damp(this.surge[i], clamp(gLong, -50, 25), 9, dt);
      springs.update(dt, { s: r.s, lat: r.lat, angle: wrapAngle(r.heading - p.heading) }, r.speed, this.surge[i], pose.gLat);
      this.models[i + 1].update(pose, springs, dt);
    });
  }

  // --- Output ---

  private updateHud(frame: number): void {
    if (this.stage === 'menu') return;
    const { car, director } = this;
    this.hud.frame(
      {
        speed: Math.abs(car.forward), gear: car.gear, rpm: car.rpm, throttle: car.throttle, brake: director.running ? car.brake : 0,
        battery: car.battery, ers: car.ersActive, drsOpen: car.drsOpen, drsAllowed: director.drsAllowed,
      },
      director,
      this.record.time,
    );
    this.towerTimer -= frame;
    if (this.towerTimer <= 0) {
      this.towerTimer = 0.2;
      this.hud.tower(director);
    }
    const against = Math.abs(wrapAngle(car.heading - circuit.heading[car.place.index])) > 2;
    this.wrongWay = against && this.stage === 'drive' ? this.wrongWay + frame : 0;
    if (this.wrongWay > 1.2) {
      this.wrongWay = -2;
      this.hud.toast('Wrong way', 'Press R to rejoin');
    }
  }

  /** How much is at stake: speed, a rival within reach, the last lap, the front of the field. */
  private heat(): number {
    const { car, director } = this;
    let near = 0;
    for (const r of this.rivals) near = Math.max(near, 1 - Math.hypot(r.x - car.x, r.z - car.z) / 45);
    const last = director.mode === 'race' && director.player.laps >= director.laps - 1 ? 0.25 : 0;
    const front = director.mode === 'race' && director.order.indexOf(director.player) < 3 ? 0.12 : 0;
    return Math.min(1, 0.4 * saturate(Math.abs(car.forward) / 75) + 0.4 * near + last + front + (car.ersActive ? 0.1 : 0));
  }

  private updateAudio(): void {
    if (this.stage === 'menu') return;
    const { car } = this;
    const { camera } = this.race;
    if (car.gear !== this.gear) {
      this.audio.shift(car.gear > this.gear);
      this.gear = car.gear;
    }
    this.side.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const passing: PassingCar[] = this.rivals
      .map((r, id) => {
        const d = this.scratch.set(r.x, r.y, r.z).sub(camera.position);
        const distance = Math.max(1, d.length());
        d.divideScalar(distance);
        const u = -Math.sin(r.heading) * r.speed + Math.sin(car.heading) * car.forward;
        const w = -Math.cos(r.heading) * r.speed + Math.cos(car.heading) * car.forward;
        return { id, distance, pan: d.dot(this.side), closing: -(u * d.x + w * d.z), speed: r.speed };
      })
      .sort((a, b) => a.distance - b.distance);
    this.audio.update(
      {
        rpm: car.rpm, throttle: car.throttle, speed: Math.abs(car.forward), slide: Math.max(car.frontSlide * 0.7, car.rearSlide),
        rumble: this.target.rumble, ers: car.ersActive, crowd: this.excitement, cockpit: this.race.view === 'cockpit', heat: this.heat(),
      },
      passing,
      this.frameTime,
    );
  }

  render(): void {
    const { camera } = this.race;
    this.lighting.update(this.scratch.copy(camera.position), this.side.set(0, 0, -1).applyQuaternion(camera.quaternion));
    // Once the city stands, photograph it for the reflections, one place per frame.
    if (this.ready && !this.probes.done) {
      this.probes.capture(this.scene, this.lighting, [this.grid.group, this.effects.group], this.car.place.s);
      this.lighting.update(this.scratch.copy(camera.position), this.side.set(0, 0, -1).applyQuaternion(camera.quaternion));
    }
    this.probes.update(this.car.place.s);
    this.grid.sync(camera);
    this.bodies.length = 0;
    for (const m of [...this.models].filter((m) => m.group.visible).sort((a, b) => a.group.position.distanceToSquared(camera.position) - b.group.position.distanceToSquared(camera.position))) {
      this.bodies.push(m.group.matrixWorld);
    }
    this.look.motion.dt = this.frameTime;
    this.post.render(this.scene, camera, this.look);
  }

  private resize(scale = this.renderer.getPixelRatio()): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(scale);
    this.renderer.setSize(w, h, false);
    this.post.setSize(w * scale, h * scale);
    this.race.camera.aspect = w / h;
    this.race.camera.updateProjectionMatrix();
  }
}
