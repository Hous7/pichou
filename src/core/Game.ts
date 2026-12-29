import * as THREE from 'three';
import { AircraftModel } from '../aircraft/AircraftModel';
import { FlightModel, type FlightInput } from '../aircraft/FlightModel';
import { ChaseCamera } from '../camera/ChaseCamera';
import { EffectsSystem } from '../effects/EffectsSystem';
import { Ordnance } from '../effects/Ordnance';
import { FOG_DENSITY, installAtmosphericFog } from '../environment/atmosphere';
import { GoldenHourLighting } from '../environment/GoldenHourLighting';
import { Sky } from '../environment/Sky';
import { PostPipeline } from '../post/PostPipeline';
import { Hud } from '../ui/Hud';
import { mountTouchControls } from '../ui/TouchControls';
import { AvenueLife } from '../world/AvenueLife';
import { terrainHeight, townDensity } from '../world/heightfield';
import { LandmarkSystem } from '../world/landmarks/LandmarkSystem';
import { LANDMARK_SITES, type LandmarkId } from '../world/landmarkSites';
import { TerrainSystem } from '../world/TerrainSystem';
import { valleyCenter, valleyHeading } from '../world/valley';
import { AdaptiveResolution } from './AdaptiveResolution';
import { Input, type Action } from './Input';
import { clamp, wrapAngle } from './math';

const START_CLEARANCE = 150;
const CRAFT_RADIUS = 1.8;
const ROOFTOP_HEIGHT = 6;
const RESPAWN_DELAY = 2.2;
const MAX_STEP = 1 / 30;
const MAX_PIXEL_RATIO = 1.75;

export class Game {
  readonly flight = new FlightModel();
  readonly terrain = new TerrainSystem();
  readonly landmarks = new LandmarkSystem();
  readonly chase = new ChaseCamera(terrainHeight);
  readonly post: PostPipeline;
  readonly input = new Input();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly sky = new Sky();
  private readonly lighting = new GoldenHourLighting();
  private readonly aircraft = new AircraftModel();
  private readonly avenue = new AvenueLife();
  private readonly effects: EffectsSystem;
  private readonly ordnance: Ordnance;
  private readonly hud: Hud;
  private readonly timer = new THREE.Timer();
  private readonly resolution: AdaptiveResolution;
  private readonly visited = new Set<LandmarkId>();
  private readonly look = { speed: 0, vanishingPoint: new THREE.Vector2(0.5, 0.5) };
  private readonly scratch = new THREE.Vector3();
  private time = 0;
  private ready = false;
  /** Seconds until respawn, or 0 while flying. */
  private down = 0;

  constructor(canvas: HTMLCanvasElement, hudRoot: HTMLElement) {
    installAtmosphericFog();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.post = new PostPipeline(this.renderer);

    this.scene.fog = new THREE.FogExp2(0xffffff, FOG_DENSITY);
    this.scene.environment = Sky.createEnvironment(this.renderer);
    this.scene.environmentIntensity = 0.8;

    this.effects = new EffectsSystem(this.aircraft.group);
    this.ordnance = new Ordnance(
      this.effects,
      (p) => p.y < terrainHeight(p.x, p.z) || this.landmarks.hits(p, 0.5),
      (at) => this.explode(at, 1),
    );
    this.scene.add(
      this.sky.group,
      this.lighting.group,
      this.terrain.group,
      this.landmarks.group,
      this.avenue.group,
      this.aircraft.group,
      this.effects.group,
      this.ordnance.group,
    );

    this.hud = new Hud(hudRoot);
    this.hud.visited(0, LANDMARK_SITES.length);
    mountTouchControls(hudRoot, this.input);
    this.input.onAction((a) => this.act(a));

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.chase.shakeEnabled = false;
      this.post.blurEnabled = false;
    }

    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    this.resolution = new AdaptiveResolution(ratio, (scale) => this.resize(scale));
    this.resize(ratio);
    window.addEventListener('resize', () => this.resize());
    this.timer.connect(document);
    this.spawn();
  }

  start(): void {
    this.renderer.setAnimationLoop((now) => {
      this.timer.update(now);
      const frame = this.timer.getDelta();
      if (this.ready) this.resolution.update(frame);
      this.step(frame);
      this.render();
    });
  }

  /** Advances the simulation, splitting long frames so physics stays stable. */
  step(frameTime: number, input: FlightInput = this.input.read()): void {
    this.terrain.update(this.flight.position, this.flight.forward);
    if (!this.ready) {
      const progress = this.terrain.readiness(this.flight.position, 2400);
      this.hud.loading(progress);
      if (progress < 1) {
        this.syncView(0);
        return;
      }
      this.ready = true;
    }
    let left = Math.min(frameTime, 0.1);
    while (left > 1e-5) {
      const dt = Math.min(left, MAX_STEP);
      left -= dt;
      this.simulate(dt, input);
    }
    this.updateHud();
  }

  private simulate(dt: number, input: FlightInput): void {
    this.time += dt;
    if (this.down > 0) {
      this.down -= dt;
      if (this.down <= 0) this.spawn();
    } else {
      this.flight.update(input, dt);
      this.effects.updateAircraft(this.flight, dt);
      if (this.collided()) this.crash();
    }
    this.ordnance.update(dt);
    this.effects.update(this.time, dt);
    this.syncView(dt);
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
    this.look.speed = this.flight.speedFactor;
    const p = this.scratch.copy(this.flight.position).addScaledVector(this.flight.forward, 900).project(camera);
    this.look.vanishingPoint.set(clamp(p.x * 0.5 + 0.5, 0.25, 0.75), clamp(p.y * 0.5 + 0.5, 0.25, 0.75));
    this.post.render(this.scene, camera, this.look);
  }

  private act(action: Action): void {
    if (action === 'help') this.hud.toggleHelp();
    if (action === 'post') {
      const on = !this.post.gradeEnabled;
      this.post.bloomEnabled = this.post.blurEnabled = this.post.gradeEnabled = on;
      this.hud.toast(on ? 'Post effects on' : 'Post effects off');
    }
    if (action === 'invert') {
      this.input.inverted = !this.input.inverted;
      this.hud.toast(this.input.inverted ? 'Pitch inverted' : 'Pitch normal');
    }
    if (!this.ready) return;
    if (action === 'reset') {
      this.effects.clear();
      this.ordnance.reset();
      this.spawn();
    }
    if (this.down > 0) return;
    if (action === 'fire') this.ordnance.fireRocket(this.flight);
    if (action === 'fire' || action === 'flares') this.ordnance.dropFlares(this.flight);
    if (action === 'burst') {
      const at = this.scratch.copy(this.flight.position).addScaledVector(this.flight.forward, 150);
      at.y = Math.max(at.y, terrainHeight(at.x, at.z) + 4);
      this.explode(at.clone(), 1.2);
    }
  }

  private explode(at: THREE.Vector3, scale: number): void {
    this.effects.explode(at, scale);
    this.chase.shake(0.8 * scale, at);
  }

  private collided(): boolean {
    const p = this.flight.position;
    // Rooftops in the old city act as raised ground.
    const roofs = townDensity(p.x, p.z) > 0.5 ? ROOFTOP_HEIGHT : 0;
    return p.y - CRAFT_RADIUS < terrainHeight(p.x, p.z) + roofs || this.landmarks.hits(p, CRAFT_RADIUS);
  }

  private crash(): void {
    this.explode(this.flight.position, 1.6);
    this.aircraft.group.visible = false;
    this.down = RESPAWN_DELAY;
    this.hud.toast('Aircraft lost', 'Returning to the valley');
  }

  private spawn(): void {
    this.down = 0;
    const x = valleyCenter(0);
    this.flight.reset(new THREE.Vector3(x, terrainHeight(x, 0) + START_CLEARANCE, 0), valleyHeading(0));
    this.aircraft.group.visible = true;
    this.effects.breakTrails();
    this.chase.snap(this.flight);
  }

  private updateHud(): void {
    const { position: p, heading, speed, boosting } = this.flight;
    const nearest = this.landmarks.nearest(p);
    const dx = nearest.site.x - p.x;
    const dz = nearest.site.z - p.z;
    this.hud.update({
      speed: this.down > 0 ? 0 : speed,
      y: p.y,
      clearance: p.y - terrainHeight(p.x, p.z),
      boosting,
      nearest,
      bearing: wrapAngle(Math.atan2(dx, -dz) + heading),
    });
    if (nearest.distance < nearest.site.visitRadius && !this.visited.has(nearest.site.id)) {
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
    this.chase.camera.aspect = w / h;
    this.chase.camera.updateProjectionMatrix();
  }
}
