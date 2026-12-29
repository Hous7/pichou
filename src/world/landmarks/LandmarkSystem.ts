import * as THREE from 'three';
import { NOISE_GLSL } from '../../environment/atmosphere';
import { terrainHeight } from '../heightfield';
import { LANDMARK_SITES, siteById, type LandmarkSite } from '../landmarkSites';
import { LANDMARK_BUILDERS } from './builders';
import { StoneKit, type Solid } from './StoneKit';

const VISIBLE_RANGE = 6500;

interface Landmark {
  site: LandmarkSite;
  ground: number;
  mesh: THREE.Mesh;
  solids: Solid[];
}

export interface NearestLandmark {
  site: LandmarkSite;
  distance: number;
}

/** Vertex-coloured stone with block courses drawn in world space. */
function stoneMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, envMapIntensity: 0.6, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStonePos;\nvarying vec3 vStoneNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vStonePos = (modelMatrix * vec4(position, 1.0)).xyz;
vStoneNormal = mat3(modelMatrix) * normal;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vStonePos;\nvarying vec3 vStoneNormal;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float reach = length(vViewPosition);
  // White plaster stays smooth. Only coloured stone gets courses.
  float stone = smoothstep(0.25, 0.42, 1.0 - diffuseColor.b / max(diffuseColor.r, 0.001));
  float side = abs(vStoneNormal.x) > abs(vStoneNormal.z) ? vStonePos.z : vStonePos.x;
  float row = floor(vStonePos.y / 0.95);
  vec2 cell = vec2(floor(side / 1.9 + 0.5 * mod(row, 2.0)), row);
  float tone = mix(1.0, 0.80 + 0.36 * kefHash(cell), stone * (1.0 - smoothstep(180.0, 650.0, reach)));
  float stain = 0.84 + 0.30 * kefFbm(vec2(side / 9.0, vStonePos.y / 14.0));
  diffuseColor.rgb *= tone * mix(1.0, stain, 0.35 + 0.65 * stone);
}`,
      );
  };
  return m;
}

export function flagTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const disc = (x: number, r: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, 64, r, 0, Math.PI * 2);
    ctx.fill();
  };
  ctx.fillStyle = '#d3122e';
  ctx.fillRect(0, 0, 192, 128);
  disc(96, 34, '#ffffff');
  disc(94, 25, '#d3122e');
  disc(101, 20, '#ffffff');
  ctx.fillStyle = '#d3122e';
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 5 : 13;
    const a = Math.PI + (i * Math.PI) / 5;
    ctx.lineTo(103 + Math.cos(a) * r, 64 + Math.sin(a) * r);
  }
  ctx.fill();
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Builds every landmark once, and answers "what is nearest" and "did I hit it". */
export class LandmarkSystem {
  readonly group = new THREE.Group();
  private readonly landmarks: Landmark[];
  private readonly flagTime = { value: 0 };

  constructor() {
    const material = stoneMaterial();
    this.landmarks = LANDMARK_SITES.map((site) => {
      const ground = terrainHeight(site.x, site.z);
      const c = Math.cos(site.rotation);
      const s = Math.sin(site.rotation);
      const kit = new StoneKit();
      LANDMARK_BUILDERS[site.id](
        kit,
        (x, z) => terrainHeight(site.x + x * c + z * s, site.z - x * s + z * c) - ground,
      );
      const mesh = kit.build(material);
      mesh.name = site.name;
      mesh.position.set(site.x, ground, site.z);
      mesh.rotation.y = site.rotation;
      this.group.add(mesh);
      return { site, ground, mesh, solids: kit.solids };
    });
    this.addKasbahDetails();
  }

  /** Flag on the tower and the radio mast behind the wall. */
  private addKasbahDetails(): void {
    const { mesh } = this.landmarks.find((l) => l.site === siteById('kasbah'))!;
    const steel = new THREE.MeshStandardMaterial({ color: 0x5a5a5e, metalness: 0.6, roughness: 0.5 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 17, 6), steel);
    pole.position.set(-37, 41.5, 28);
    const cloth = new THREE.MeshStandardMaterial({ map: flagTexture(), side: THREE.DoubleSide, roughness: 0.8 });
    cloth.onBeforeCompile = (shader) => {
      shader.uniforms.uFlagTime = this.flagTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uFlagTime;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\ntransformed.z += sin(uv.x * 7.0 - uFlagTime * 6.0) * 0.75 * uv.x;',
        );
    };
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 7, 16, 4), cloth);
    flag.position.set(-31.6, 46.2, 28);

    const mast = new THREE.Group();
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 40, 5), steel);
      leg.position.set(x * 0.9, 20, z * 0.9);
      leg.rotation.set(z * -0.018, 0, x * 0.018);
      mast.add(leg);
    }
    for (let i = 1; i < 10; i++) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 2.1), steel);
      brace.position.y = i * 4;
      mast.add(brace);
    }
    mast.position.set(24, 16, -14);
    mesh.add(pole, flag, mast);
    mesh.traverse((o) => (o.castShadow = true));
  }

  update(viewer: THREE.Vector3, time: number): void {
    this.flagTime.value = time;
    for (const { mesh, site } of this.landmarks) {
      mesh.visible = Math.hypot(viewer.x - site.x, viewer.z - site.z) < VISIBLE_RANGE;
    }
  }

  nearest(p: THREE.Vector3): NearestLandmark {
    let best = this.landmarks[0].site;
    let distance = Infinity;
    for (const { site } of this.landmarks) {
      const d = Math.hypot(p.x - site.x, p.z - site.z);
      if (d < distance) {
        distance = d;
        best = site;
      }
    }
    return { site: best, distance };
  }

  /** True when a sphere touches any solid masonry. */
  hits(p: THREE.Vector3, radius: number): boolean {
    for (const { site, ground, solids } of this.landmarks) {
      const dx = p.x - site.x;
      const dz = p.z - site.z;
      if (dx * dx + dz * dz > 700 * 700) continue;
      const c = Math.cos(site.rotation);
      const s = Math.sin(site.rotation);
      const x = dx * c - dz * s;
      const z = dx * s + dz * c;
      const y = p.y - ground;
      for (const b of solids) {
        if (y - radius < b.top && x > b.minX - radius && x < b.maxX + radius && z > b.minZ - radius && z < b.maxZ + radius) {
          return true;
        }
      }
    }
    return false;
  }
}
