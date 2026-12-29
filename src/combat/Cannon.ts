import * as THREE from 'three';
import { GLOW_PARS_FRAGMENT, glowUniforms, markGlowing } from '../effects/glow';
import { segmentDistance } from './targeting';

const CAPACITY = 160;
const LENGTH = 11;

export type Side = 'player' | 'raider';

interface Shot {
  active: boolean;
  side: Side;
  life: number;
  position: THREE.Vector3;
  previous: THREE.Vector3;
  velocity: THREE.Vector3;
}

export interface CannonTargets {
  /** Return true when the shot hit something on the other side. */
  hit: (side: Side, from: THREE.Vector3, to: THREE.Vector3, near: typeof segmentDistance) => boolean;
  ground: (x: number, z: number) => number;
  spark: (at: THREE.Vector3) => void;
}

/** Every tracer in the air, drawn as one instanced mesh. */
export class Cannon {
  readonly mesh: THREE.InstancedMesh;
  private readonly shots: Shot[] = Array.from({ length: CAPACITY }, () => ({
    active: false, side: 'player', life: 0, position: new THREE.Vector3(), previous: new THREE.Vector3(), velocity: new THREE.Vector3(),
  }));
  private cursor = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly aim = new THREE.Vector3();
  private readonly colors = { player: new THREE.Color(6, 3.4, 1.1), raider: new THREE.Color(7, 0.7, 0.35) };

  constructor(private readonly world: CannonTargets) {
    const geometry = new THREE.CylinderGeometry(0.09, 0.14, LENGTH, 6, 1, true).rotateX(Math.PI / 2);
    this.mesh = new THREE.InstancedMesh(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: 'varying vec3 vColor;\nvoid main() {\n  vColor = instanceColor;\n  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);\n}',
        fragmentShader: `varying vec3 vColor;\n${GLOW_PARS_FRAGMENT}\nvoid main() {\n  glowDepthTest();\n  gl_FragColor = vec4(vColor, 1.0);\n}`,
        uniforms: { ...glowUniforms },
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
      CAPACITY,
    );
    this.mesh.setColorAt(0, this.colors.player);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    markGlowing(this.mesh);
  }

  fire(side: Side, from: THREE.Vector3, velocity: THREE.Vector3): void {
    const s = this.shots[this.cursor];
    this.cursor = (this.cursor + 1) % CAPACITY;
    s.active = true;
    s.side = side;
    s.life = side === 'player' ? 1.5 : 2.4;
    s.position.copy(from);
    s.previous.copy(from);
    s.velocity.copy(velocity);
  }

  clear(): void {
    for (const s of this.shots) s.active = false;
    this.mesh.count = 0;
  }

  update(dt: number): void {
    let n = 0;
    for (const s of this.shots) {
      if (!s.active) continue;
      s.life -= dt;
      s.previous.copy(s.position);
      s.position.addScaledVector(s.velocity, dt);
      const grounded = s.position.y < this.world.ground(s.position.x, s.position.z);
      if (grounded) this.world.spark(s.position);
      if (s.life <= 0 || grounded || this.world.hit(s.side, s.previous, s.position, segmentDistance)) {
        s.active = false;
        continue;
      }
      this.dummy.position.copy(s.position);
      this.dummy.lookAt(this.aim.copy(s.position).add(s.velocity));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(n, this.dummy.matrix);
      this.mesh.setColorAt(n, this.colors[s.side]);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}
