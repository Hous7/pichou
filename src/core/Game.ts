import * as THREE from 'three';
import { steerToward } from '../aircraft/autopilot';
import { AircraftModel } from '../aircraft/AircraftModel';
import { FlightModel } from '../aircraft/FlightModel';
import type { GameModels } from '../aircraft/models';
import { FlightAudio } from '../audio/FlightAudio';
import { ChaseCamera, VIEWS } from '../camera/ChaseCamera';
import { Combat, type Level } from '../combat/Combat';
import type { MissionEvent } from '../combat/Mission';
import type { Raider } from '../combat/Raiders';
import { EffectsSystem } from '../effects/EffectsSystem';
import { FOG_DENSITY, installAtmosphericFog } from '../environment/atmosphere';
import { GoldenHourLighting } from '../environment/GoldenHourLighting';
import { Sky } from '../environment/Sky';
import { PostPipeline } from '../post/PostPipeline';
import type { Film } from '../ui/Film';
import type { Hud } from '../ui/Hud';
import type { Contact } from '../ui/Overlay';
import { mountTouchControls } from '../ui/TouchControls';
import { AvenueLife } from '../world/AvenueLife';
import { terrainHeight, townDensity } from '../world/heightfield';
import { LandmarkSystem } from '../world/landmarks/LandmarkSystem';
import { LANDMARK_SITES, type LandmarkId } from '../world/landmarkSites';
import { TerrainSystem } from '../world/TerrainSystem';
import { valleyCenter, valleyHeading } from '../world/valley';
import { AdaptiveResolution } from './AdaptiveResolution';
import { Input, type Action, type PilotInput } from './Input';
import { clamp, wrapAngle } from './math';

const START_CLEARANCE = 150;
const CRAFT_RADIUS = 2;
const ROOFTOP_HEIGHT = 6;
const RESPAWN_DELAY = 2.2;
const RESPAWN_SHIELD = 3;
const MAX_STEP = 1 / 30;
const MAX_PIXEL_RATIO = 1.75;
/** Seconds between the last shot of a mission and its result. */
const DEBRIEF_DELAY = 3.2;
/** Seconds of flying before the key list folds away. H brings it back. */
const HELP_TIME = 14;
/** The menu flight turns back after this many metres of valley. */
const DEMO_LENGTH = 5200;

type Mode = 'menu' | 'free' | 'mission' | 'debrief';

/** Private windows and file URLs refuse storage. The game then forgets, and carries on. */
const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`kef.flight.${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(`kef.flight.${key}`, value);
    } catch {
      // Nothing to do.
    }
  },
};

export class Game {
  readonly flight = new FlightModel();
  readonly terrain = new TerrainSystem();
  readonly landmarks = new LandmarkSystem();
  readonly chase = new ChaseCamera(terrainHeight);
  readonly post: PostPipeline;
  readonly input = new Input();
  readonly combat: Combat;
  readonly audio = new FlightAudio();
  mode: Mode = 'menu';
  paused = false;
  readonly aircraft: AircraftModel;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly sky = new Sky();
  private readonly lighting = new GoldenHourLighting();
  private readonly avenue = new AvenueLife();
  private readonly effects: EffectsSystem;
  private readonly timer = new THREE.Timer();
  private readonly resolution: AdaptiveResolution;
  private readonly visited = new Set<LandmarkId>();
  private readonly look = { speed: 0, vanishingPoint: new THREE.Vector2(0.5, 0.5) };
  private readonly scratch = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly heard = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly passed = new Set<Raider>();
  readonly city: THREE.Vector3;
  private readonly contacts = new Map<Raider, Contact>();
  private level: Level = store.get('level') === 'veteran' ? 'veteran' : 'cadet';
  private time = 0;
  private helpTime = HELP_TIME;
  private ready = false;
  /** Seconds until respawn, or 0 while flying. */
  private down = 0;
  /** Seconds until the result card, once a mission ends. */
  private ending = 0;

  constructor(canvas: HTMLCanvasElement, private readonly hud: Hud, private readonly film: Film, models: GameModels) {
    installAtmosphericFog();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.post = new PostPipeline(this.renderer);

    this.scene.fog = new THREE.FogExp2(0xffffff, FOG_DENSITY);
    this.scene.environment = Sky.createEnvironment(this.renderer);
    this.scene.environmentIntensity = 0.8;

    this.aircraft = new AircraftModel(models.jet);
    this.effects = new EffectsSystem(this.aircraft.group);
    const kasbah = LANDMARK_SITES.find((s) => s.id === 'kasbah')!;
    this.city = new THREE.Vector3(kasbah.x, terrainHeight(kasbah.x, kasbah.z) + 12, kasbah.z);
    this.combat = new Combat(
      {
        flight: this.flight,
        effects: this.effects,
        ground: terrainHeight,
        blocked: (p) => p.y < terrainHeight(p.x, p.z) || this.landmarks.hits(p, 0.5),
        city: this.city,
        models,
      },
      {
        mission: (e) => this.onMission(e),
        kill: (r, points) => {
          this.contacts.delete(r);
          if (points) this.hud.toast(r.ace ? 'Leader down' : 'Raider down', `+${points}`);
        },
        hurt: () => {
          this.hud.hurt();
          this.chase.shake(0.55, this.chase.camera.position);
        },
        destroyed: () => this.crash(),
        explode: (at, scale) => this.explode(at, scale),
        sound: (name) => this.audio[name](),
      },
    );
    this.scene.add(
      this.sky.group,
      this.lighting.group,
      this.terrain.group,
      this.landmarks.group,
      this.avenue.group,
      this.aircraft.group,
      this.effects.group,
      this.combat.group,
    );

    hud.visited(0, LANDMARK_SITES.length);
    hud.setLevel(this.level);
    hud.onFight = () => this.begin('mission');
    hud.onFree = () => this.begin('free');
    hud.onFilm = () => this.watchFilm(false);
    hud.onMusic = () => this.toggleMusic();
    hud.music(this.audio.stage.musicOn);
    hud.onResume = () => this.pause(false);
    hud.onRestart = () => this.begin(this.mode === 'free' ? 'free' : 'mission');
    hud.onQuit = () => this.menu();
    hud.onLevel = (level) => {
      this.level = level;
      store.set('level', level);
    };
    mountTouchControls(document.querySelector('#hud [data-ref=cockpit]')!, this.input);
    this.input.onAction((a) => this.act(a));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause(true);
    });

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.chase.shakeEnabled = false;
      this.post.blurEnabled = false;
    }

    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    this.resolution = new AdaptiveResolution(ratio, (scale) => this.resize(scale));
    this.resize(ratio);
    window.addEventListener('resize', () => this.resize());
    this.timer.connect(document);
    // The menu has music, which browsers allow after the first touch or key.
    for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, () => this.audio.start(), { once: true });
    this.menu();
  }

  private get flying(): boolean {
    return this.mode === 'free' || this.mode === 'mission';
  }

  start(): void {
    this.renderer.setAnimationLoop((now) => {
      this.timer.update(now);
      const frame = this.timer.getDelta();
      // The film covers the whole page. Skip drawing, but keep building terrain.
      this.audio.curtain(this.film.playing);
      if (this.film.playing) {
        this.terrain.update(this.flight.position, this.flight.forward);
        return;
      }
      if (this.ready) this.resolution.update(frame);
      this.step(frame);
      this.render();
    });
  }

  menu(): void {
    this.mode = 'menu';
    this.paused = false;
    this.combat.stop();
    this.contacts.clear();
    this.effects.clear();
    this.chase.view = 'orbit';
    this.spawn();
    this.audio.setScene('menu');
    this.hud.best(Number(store.get('best') ?? 0));
    this.hud.show('menu', false);
  }

  begin(mode: 'free' | 'mission'): void {
    this.audio.start();
    this.mode = mode;
    this.paused = false;
    this.ending = 0;
    this.combat.stop();
    this.contacts.clear();
    this.effects.clear();
    this.chase.view = VIEWS.find((v) => v === store.get('view')) ?? 'chase';
    this.spawn();
    this.hud.show('none', true, mode === 'mission');
    this.audio.setScene(mode === 'mission' ? 'brief' : 'free');
    if (mode === 'mission') this.combat.start(this.level);
    else this.hud.toast('Free flight', 'Seven landmarks wait along the valley');
  }

  watchFilm(silent: boolean): void {
    this.audio.curtain(true);
    this.film.play(silent, () => this.timer.reset());
  }

  private pause(on: boolean): void {
    if (!this.flying || !this.ready || on === this.paused) return;
    this.paused = on;
    if (on) this.audio.silence();
    this.hud.show(on ? 'pause' : 'none', true, this.mode === 'mission');
  }

  /** Advances the simulation, splitting long frames so physics stays stable. */
  step(frameTime: number, input: PilotInput = this.input.read()): void {
    this.terrain.update(this.flight.position, this.flight.forward);
    if (!this.ready) {
      const progress = this.terrain.readiness(this.flight.position, 2400);
      this.hud.loading(0.15 + 0.85 * progress);
      if (progress < 1) {
        this.syncView(0);
        return;
      }
      this.ready = true;
    }
    if (this.paused) return;
    let left = Math.min(frameTime, 0.1);
    while (left > 1e-5) {
      const dt = Math.min(left, MAX_STEP);
      left -= dt;
      this.simulate(dt, this.flying ? input : this.demoInput());
    }
    const { flight } = this;
    this.audio.update(
      {
        speed: flight.speedFactor,
        boosting: flight.boosting,
        bank: flight.roll,
        threat: Boolean(this.combat.ordnance.threat(flight.position)),
        lock: this.combat.lock.progress,
        flying: this.flying && this.down === 0,
        cockpit: this.chase.view === 'nose',
        danger: this.danger(),
      },
      frameTime,
    );
    if (!this.flying) return;
    this.updateHud();
    if (this.helpTime > 0) {
      this.helpTime -= frameTime;
      if (this.helpTime <= 0) this.hud.hideHelp();
    }
  }

  /** How tense the moment is, for the score. */
  private danger(): number {
    const { combat, flight } = this;
    if (this.mode === 'free') return flight.speedFactor;
    if (!combat.mission.running) return 0;
    let near = 0;
    for (const r of combat.raiders) {
      const d = r.position.distanceTo(flight.position);
      near = Math.max(near, 1 - d / 1800);
      // Raiders that come within 140 m are heard going by, once each.
      const c = this.contacts.get(r);
      if (c && d < 140 && !this.passed.has(r)) {
        this.passed.add(r);
        this.audio.pass(this.panOf(r.position), d);
      } else if (d > 420) this.passed.delete(r);
    }
    const threat = combat.ordnance.threat(flight.position) ? 0.3 : 0;
    return Math.min(1, 0.12 + 0.55 * near + threat + 0.07 * combat.mission.wave + 0.35 * (1 - combat.mission.hull / 100) + 0.35 * (1 - combat.mission.city / 100));
  }

  /** Where a sound sits for the camera, from -1 left to 1 right. */
  private panOf(at: THREE.Vector3): number {
    const { camera } = this.chase;
    return this.heard.copy(at).sub(camera.position).normalize().dot(this.right.set(1, 0, 0).applyQuaternion(camera.quaternion));
  }

  /** Follows the valley behind the menu and the result card. */
  private demoInput(): PilotInput {
    const p = this.flight.position;
    if (this.mode === 'menu' && p.z < -DEMO_LENGTH) this.spawn();
    const z = p.z - 420;
    const x = valleyCenter(z);
    return { ...steerToward(this.flight, this.scratch.set(x, terrainHeight(x, z) + 170, z), terrainHeight, 110), gun: false };
  }

  private simulate(dt: number, input: PilotInput): void {
    this.time += dt;
    if (this.down > 0) {
      this.down -= dt;
      if (this.down <= 0) {
        this.spawn();
        this.combat.shield = RESPAWN_SHIELD;
      }
    } else {
      this.flight.update(input, dt);
      this.effects.updateAircraft(this.flight, dt);
      if (this.collided()) {
        this.combat.mission.hull = 0;
        this.crash();
      }
    }
    this.combat.player.alive = this.down <= 0 && this.flying;
    this.combat.shoot(dt, input.gun && this.down <= 0);
    this.combat.update(dt);
    this.effects.update(this.time, dt);
    this.syncView(dt);
    if (this.ending > 0) {
      this.ending -= dt;
      if (this.ending <= 0) this.debrief();
    }
  }

  private syncView(dt: number): void {
    const { flight } = this;
    this.aircraft.update(flight, dt, this.time);
    this.chase.update(flight, flight.speedFactor, dt);
    this.lighting.update(flight.position, flight.forward);
    this.landmarks.update(flight.position, this.time);
    this.avenue.update(flight.position, this.time);
    this.sky.update(this.time);
  }

  render(): void {
    const { camera } = this.chase;
    this.look.speed = this.chase.view === 'orbit' ? 0 : this.flight.speedFactor;
    const p = this.scratch.copy(this.flight.position).addScaledVector(this.flight.forward, 900).project(camera);
    this.look.vanishingPoint.set(clamp(p.x * 0.5 + 0.5, 0.25, 0.75), clamp(p.y * 0.5 + 0.5, 0.25, 0.75));
    this.post.render(this.scene, camera, this.look);
  }

  private act(action: Action): void {
    if (this.film.playing) return;
    if (action === 'help') {
      this.helpTime = 0;
      this.hud.toggleHelp();
    }
    if (action === 'mute') {
      this.audio.setMuted(!this.audio.muted);
      this.hud.toast(this.audio.muted ? 'Sound off' : 'Sound on');
    }
    if (action === 'music') this.toggleMusic();
    if (action === 'post') {
      const on = !this.post.gradeEnabled;
      this.post.bloomEnabled = this.post.blurEnabled = this.post.gradeEnabled = on;
      this.hud.toast(on ? 'Post effects on' : 'Post effects off');
    }
    if (action === 'invert') {
      this.input.inverted = !this.input.inverted;
      this.hud.toast(this.input.inverted ? 'Pitch inverted' : 'Pitch normal');
    }
    if (!this.ready || !this.flying) return;
    if (action === 'pause') this.pause(!this.paused);
    if (this.paused) return;
    if (action === 'reset') {
      // During a mission a reset would undo damage, so it belongs to free flight.
      if (this.mode === 'free') this.begin('free');
      return;
    }
    if (action === 'camera') {
      const next = VIEWS[(VIEWS.indexOf(this.chase.view) + 1) % VIEWS.length];
      this.chase.view = next;
      store.set('view', next);
    }
    if (this.down > 0) return;
    if (action === 'missile') this.combat.launch();
    if (action === 'flares') this.combat.dropFlares();
    if (action === 'burst') {
      const at = this.scratch.copy(this.flight.position).addScaledVector(this.flight.forward, 150);
      at.y = Math.max(at.y, terrainHeight(at.x, at.z) + 4);
      this.explode(at.clone(), 1.2);
    }
  }

  private toggleMusic(): void {
    const { stage } = this.audio;
    stage.setMusic(!stage.musicOn);
    this.hud.music(stage.musicOn);
    this.hud.toast(stage.musicOn ? 'Music on' : 'Music off');
  }

  private explode(at: THREE.Vector3, scale: number): void {
    this.effects.explode(at, scale);
    this.chase.shake(0.8 * scale, at);
    if (this.flying) this.audio.explosion(at.distanceTo(this.chase.camera.position), scale, this.panOf(at));
  }

  private collided(): boolean {
    const p = this.flight.position;
    // Rooftops in the old city act as raised ground.
    const roofs = townDensity(p.x, p.z) > 0.5 ? ROOFTOP_HEIGHT : 0;
    return p.y - CRAFT_RADIUS < terrainHeight(p.x, p.z) + roofs || this.landmarks.hits(p, CRAFT_RADIUS);
  }

  private crash(): void {
    if (this.down > 0) return;
    this.explode(this.flight.position, 1.6);
    this.aircraft.group.visible = false;
    this.down = RESPAWN_DELAY;
    this.combat.player.alive = false;
    this.combat.lock.clear();
    this.audio.cue('down');
    this.combat.mission.loseAircraft();
    const { mission } = this.combat;
    if (!this.ending) this.hud.toast('Aircraft lost', mission.running ? `${mission.aircraft} left` : 'Returning to the valley');
  }

  private spawn(): void {
    this.down = 0;
    const x = valleyCenter(0);
    this.flight.reset(new THREE.Vector3(x, terrainHeight(x, 0) + START_CLEARANCE, 0), valleyHeading(0));
    this.aircraft.group.visible = true;
    this.effects.breakTrails();
    this.chase.snap(this.flight);
  }

  private onMission(e: MissionEvent): void {
    if (e.type === 'brief') {
      this.audio.setScene('brief');
      if (e.wave === 1) this.audio.cue('start');
    }
    if (e.type === 'wave') {
      this.audio.setScene('fight');
      this.audio.cue('wave');
    }
    if (e.type === 'cleared') this.audio.cue('clear');
    if (e.type === 'brief') this.hud.toast(`Wave ${e.wave} of 5`, e.text);
    if (e.type === 'cleared') this.hud.toast(`Wave ${e.wave} cleared`, `+${e.bonus}`);
    if (e.type === 'won' || e.type === 'lost') {
      this.audio.cue(e.type === 'won' ? 'win' : 'lose');
      this.audio.setScene('end');
      this.hud.toast(e.reason);
      this.ending = DEBRIEF_DELAY;
    }
  }

  private debrief(): void {
    const { mission } = this.combat;
    const best = Number(store.get('best') ?? 0);
    const record = mission.score > best;
    if (record) store.set('best', String(mission.score));
    this.mode = 'debrief';
    this.chase.view = 'orbit';
    this.hud.debrief(mission, record);
    this.hud.show('debrief', false);
  }

  private contact(r: Raider): Contact {
    let c = this.contacts.get(r);
    if (!c) this.contacts.set(r, (c = { position: r.position, distance: 0, health: 1, kind: r.ace ? 'ace' : r.role }));
    c.distance = r.position.distanceTo(this.flight.position);
    c.health = clamp(r.health / (r.ace ? 260 : 100), 0, 1);
    return c;
  }

  private updateHud(): void {
    const { combat, flight } = this;
    const { position: p, heading, speed, boosting } = flight;
    const fighting = this.mode === 'mission';
    const nearest = this.landmarks.nearest(p);
    const alive = this.down <= 0;
    const threat = alive ? combat.ordnance.threat(p) : undefined;
    this.hud.update({
      speed: alive ? speed : 0,
      y: p.y,
      clearance: p.y - terrainHeight(p.x, p.z),
      boosting,
      nearest,
      bearing: wrapAngle(Math.atan2(nearest.site.x - p.x, -(nearest.site.z - p.z)) + heading),
      mission: fighting ? combat.mission : undefined,
      enemies: combat.enemies,
      missiles: combat.missiles,
      flares: combat.flares,
      heat: Math.min(1, combat.heat),
      jammed: combat.jammed,
      threat: Boolean(threat),
    });
    const { target } = combat.lock;
    const contacts = combat.raiders.filter((r) => r.alive).map((r) => this.contact(r));
    if (alive) {
      this.hud.overlay.draw({
        camera: this.chase.camera,
        position: p,
        heading,
        aim: this.aim.copy(p).addScaledVector(flight.forward, 700),
        contacts,
        target: target?.alive ? this.contacts.get(target) : undefined,
        lead: target && target.position.distanceTo(p) < 1100 ? combat.lead : undefined,
        lock: combat.lock.progress,
        threat: threat?.position,
        city: this.city,
        time: this.time,
      });
    } else this.hud.overlay.clear();

    if (!fighting && nearest.distance < nearest.site.visitRadius && !this.visited.has(nearest.site.id)) {
      this.visited.add(nearest.site.id);
      this.hud.visited(this.visited.size, LANDMARK_SITES.length);
      this.hud.announce(nearest.site);
    }
  }

  private resize(scale = this.renderer.getPixelRatio()): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(scale);
    this.renderer.setSize(w, h, false);
    this.post.setSize(w * scale, h * scale);
    this.hud.overlay.resize(w, h);
    this.chase.camera.aspect = w / h;
    this.chase.camera.updateProjectionMatrix();
  }
}
