import * as THREE from 'three';
import { SUN_DIRECTION } from './sun';

const SHADOW_MAP = { width: 4096, height: 2048 };
/**
 * Half extents of the shadow box in light space. With the sun 13.5 degrees up,
 * 1 m of ground along the light covers only 0.23 m of the map's vertical axis,
 * so a box this shallow still reaches more than 2 km up and down the valley.
 */
const HALF_WIDTH = 1300;
const HALF_HEIGHT = 520;
const LIGHT_DISTANCE = 4200;
const FAR = 7200;

/** Low amber sun, sky/ground bounce, and one texel-snapped shadow map that follows the aircraft. */
export class GoldenHourLighting {
  readonly group = new THREE.Group();
  readonly sun = new THREE.DirectionalLight(0xffae66, 5.2);
  private readonly bounce = new THREE.HemisphereLight(0x8ea6dc, 0xb87a48, 0.85);
  private readonly direction = new THREE.Vector3().copy(SUN_DIRECTION);
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor() {
    const { shadow } = this.sun;
    this.sun.castShadow = true;
    shadow.mapSize.set(SHADOW_MAP.width, SHADOW_MAP.height);
    shadow.camera.left = -HALF_WIDTH;
    shadow.camera.right = HALF_WIDTH;
    shadow.camera.top = HALF_HEIGHT;
    shadow.camera.bottom = -HALF_HEIGHT;
    shadow.camera.near = 10;
    shadow.camera.far = FAR;
    shadow.bias = -0.0006;
    shadow.normalBias = 1.1;
    shadow.radius = 1.6;

    this.right.crossVectors(new THREE.Vector3(0, 1, 0), this.direction).normalize();
    this.up.crossVectors(this.direction, this.right).normalize();
    this.group.add(this.sun, this.sun.target, this.bounce);
  }

  update(focus: THREE.Vector3, forward: THREE.Vector3): void {
    const target = this.sun.target.position;
    target.copy(focus).addScaledVector(forward, 650);
    target.y = Math.min(focus.y, 330) * 0.6;

    // Snap to whole texels so shadow edges do not shimmer while flying.
    const tx = (2 * HALF_WIDTH) / SHADOW_MAP.width;
    const ty = (2 * HALF_HEIGHT) / SHADOW_MAP.height;
    const r = target.dot(this.right);
    const u = target.dot(this.up);
    target.addScaledVector(this.right, Math.round(r / tx) * tx - r);
    target.addScaledVector(this.up, Math.round(u / ty) * ty - u);

    this.sun.position.copy(target).addScaledVector(this.direction, LIGHT_DISTANCE);
  }
}
