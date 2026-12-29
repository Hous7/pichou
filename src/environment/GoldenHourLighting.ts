import * as THREE from 'three';
import { SUN_DIRECTION } from './sun';

export interface ShadowCoverage {
  /** Half extents of the shadow box in light space, metres. */
  halfWidth: number;
  halfHeight: number;
  /** How far the box centre leads the viewer. */
  lead: number;
  distance: number;
  far: number;
  bias: number;
  normalBias: number;
  /** Strength of sky and ground bounce. */
  bounce: number;
}

const SHADOW_MAP = { width: 4096, height: 2048 };
/**
 * With the sun 13.5 degrees up, 1 m of ground along the light covers only
 * 0.23 m of the map's vertical axis, so a box this shallow still reaches more
 * than 2 km up and down the valley.
 */
const FLIGHT_COVERAGE: ShadowCoverage = {
  halfWidth: 1300,
  halfHeight: 520,
  lead: 650,
  distance: 4200,
  far: 7200,
  bias: -0.0006,
  normalBias: 1.1,
  bounce: 0.85,
};

/** Tight box for cars and streets. */
export const STREET_COVERAGE: ShadowCoverage = {
  halfWidth: 230,
  halfHeight: 90,
  lead: 110,
  distance: 900,
  far: 1500,
  bias: -0.00012,
  normalBias: 0.09,
  // Pale walls throw a lot of light back into a narrow street.
  bounce: 2.5,
};

/** Low amber sun, sky/ground bounce, and one texel-snapped shadow map that follows the aircraft. */
export class GoldenHourLighting {
  readonly group = new THREE.Group();
  readonly sun = new THREE.DirectionalLight(0xffae66, 5.2);
  private readonly bounce: THREE.HemisphereLight;
  private readonly direction = new THREE.Vector3().copy(SUN_DIRECTION);
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor(private readonly coverage: ShadowCoverage = FLIGHT_COVERAGE) {
    this.bounce = new THREE.HemisphereLight(0x8ea6dc, 0xb87a48, coverage.bounce);
    const { shadow } = this.sun;
    this.sun.castShadow = true;
    shadow.mapSize.set(SHADOW_MAP.width, SHADOW_MAP.height);
    shadow.camera.left = -coverage.halfWidth;
    shadow.camera.right = coverage.halfWidth;
    shadow.camera.top = coverage.halfHeight;
    shadow.camera.bottom = -coverage.halfHeight;
    shadow.camera.near = 10;
    shadow.camera.far = coverage.far;
    shadow.bias = coverage.bias;
    shadow.normalBias = coverage.normalBias;
    shadow.radius = 1.6;

    this.right.crossVectors(new THREE.Vector3(0, 1, 0), this.direction).normalize();
    this.up.crossVectors(this.direction, this.right).normalize();
    this.group.add(this.sun, this.sun.target, this.bounce);
  }

  update(focus: THREE.Vector3, forward: THREE.Vector3): void {
    const target = this.sun.target.position;
    target.copy(focus).addScaledVector(forward, this.coverage.lead);
    // From the air, aim lower so the valley floor stays inside the box.
    if (this.coverage === FLIGHT_COVERAGE) target.y = Math.min(focus.y, 330) * 0.6;

    // Snap to whole texels so shadow edges do not shimmer while flying.
    const tx = (2 * this.coverage.halfWidth) / SHADOW_MAP.width;
    const ty = (2 * this.coverage.halfHeight) / SHADOW_MAP.height;
    const r = target.dot(this.right);
    const u = target.dot(this.up);
    target.addScaledVector(this.right, Math.round(r / tx) * tx - r);
    target.addScaledVector(this.up, Math.round(u / ty) * ty - u);

    this.sun.position.copy(target).addScaledVector(this.direction, this.coverage.distance);
  }
}
