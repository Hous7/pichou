import * as THREE from 'three';
import { smoothstep } from '../core/math';
import { NOISE_GLSL } from '../environment/atmosphere';
import { circuit, CORNERS, DRS_ZONE, START_S } from './circuit';

export const GRID_SLOTS = 10;
export const gridSlot = (i: number): { s: number; lat: number } => ({ s: START_S - 9 - i * 8, lat: i % 2 ? 2.7 : -2.7 });

const corner = (name: string) => CORNERS.find((c) => c.name === name)!.s;
/** Stretch paved with pale limestone setts, down through the medina. */
export const MEDINA = { from: corner('Medina descent') - 95, to: corner('Lower medina') + 150 };

/** Extra gap behind the wall line for foam blocks at tight corners. */
export function cushion(i: number, side: number): number {
  const outside = side * circuit.curvature[i] < 0;
  return outside ? 0.95 * smoothstep(1 / 60, 1 / 38, Math.abs(circuit.curvature[i])) : 0;
}

export const wallAt = (i: number, side: number): number =>
  (side < 0 ? circuit.wallLeft[i] : circuit.wallRight[i]) + cushion(i, side);

interface Column {
  lat: number;
  lift: number;
}

/** Sweeps a cross-section round the lap. `keep` drops stretches where it returns false. */
function sweep(
  profile: (i: number) => Column[],
  uv: (i: number, column: number, c: Column) => [number, number],
  keep: (i: number) => boolean = () => true,
  extra?: { name: string; size: number; value: (i: number, column: number) => number[] },
): THREE.BufferGeometry {
  const n = circuit.count;
  const cols = profile(0).length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const data: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= n; r++) {
    const i = r % n;
    profile(i).forEach((c, k) => {
      positions.push(circuit.x[i] - circuit.tz[i] * c.lat, circuit.y[i] + c.lift, circuit.z[i] + circuit.tx[i] * c.lat);
      const [u, v] = uv(r, k, c);
      uvs.push(u, v);
      if (extra) data.push(...extra.value(i, k));
    });
    if (r === n || !keep(i)) continue;
    for (let k = 0; k < cols - 1; k++) {
      const a = r * cols + k;
      const b = a + cols;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (extra) g.setAttribute(extra.name, new THREE.Float32BufferAttribute(data, extra.size));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

const metres = (i: number) => (i / circuit.count) * circuit.length;

function roadMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, envMapIntensity: 0.9 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 lane;\nvarying vec4 vLane;\nvarying vec2 vRoad;\nvarying vec3 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLane = lane;\nvRoad = uv;\nvGround = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vLane;\nvarying vec2 vRoad;\nvarying vec3 vGround;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float lat = vRoad.x;
float s = vRoad.y;
float halfWidth = vLane.x;
float reach = length(vViewPosition);
float closeUp = smoothstep(70.0, 12.0, reach);
float broad = kefFbm(vGround.xz / 9.0);
float grain = kefNoise(vGround.xz * 26.0);
float stones = kefNoise(vGround.xz * 70.0);

// Asphalt laid in lanes, with patches and sealed cracks.
vec3 road = vec3(0.135, 0.128, 0.126) * (0.82 + 0.40 * broad);
road *= 1.0 + closeUp * (0.12 * (grain - 0.5) + 0.13 * (stones - 0.5));
vec2 slab = floor(vec2((lat + 40.0) / 3.7, s / 23.0));
road *= 0.92 + 0.17 * kefHash(slab);
float crack = abs(kefNoise(vGround.xz / 2.3) - 0.5) + 0.9 * abs(kefNoise(vGround.xz / 7.0 + 40.0) - 0.5);
road = mix(road, vec3(0.028), smoothstep(0.035, 0.012, crack) * 0.75 * smoothstep(110.0, 40.0, reach));

// Limestone setts through the medina.
float sett = vLane.z;
if (sett > 0.01) {
  float row = floor(s / 0.34);
  float u = lat / 0.52 + 0.5 * mod(row, 2.0) + 0.16 * kefHash(vec2(row, 7.0));
  vec2 cell = vec2(floor(u), row);
  vec2 f = vec2(fract(u), fract(s / 0.34)) - 0.5;
  float joint = smoothstep(0.38, 0.49, max(abs(f.x), abs(f.y)));
  float flatten = smoothstep(28.0, 90.0, reach);
  vec3 stone = mix(vec3(0.30, 0.25, 0.19), vec3(0.47, 0.41, 0.32), kefHash(cell)) * (0.8 + 0.4 * broad);
  stone = mix(stone, vec3(0.15, 0.12, 0.09), joint * (1.0 - flatten) * 0.8);
  stone = mix(stone, vec3(0.345, 0.295, 0.225) * (0.8 + 0.4 * broad), flatten);
  road = mix(road, stone, sett);
}

// Rubber on the racing line. It thickens where cars brake and turn.
float offLine = lat - vLane.y;
float groove = exp(-offLine * offLine / 3.4);
float tyreMarks = exp(-pow(abs(offLine) - 0.78, 2.0) / 0.10);
float streaks = 0.65 + 0.7 * kefNoise(vec2(lat * 5.0, s * 0.05));
road *= 1.0 - (0.30 * groove + 0.24 * tyreMarks) * streaks * (0.55 + 0.45 * vLane.w);
// Dust collects near the walls.
float dust = smoothstep(halfWidth - 0.6, halfWidth + 1.6, abs(lat));
road = mix(road, vec3(0.27, 0.205, 0.14) * (0.7 + 0.5 * broad), dust * 0.55);

// Paint: edge lines, start line, grid boxes.
float w = fwidth(lat) * 0.7;
float paint = smoothstep(0.075 + w, 0.075 - w, abs(abs(lat) - halfWidth));
float fromStart = s - ${START_S.toFixed(2)};
if (abs(fromStart) < 0.9 && abs(lat) < halfWidth) {
  float square = mod(floor(lat / 0.45) + floor((fromStart + 0.9) / 0.45), 2.0);
  road = mix(vec3(0.03), vec3(0.72), square);
}
float behind = -fromStart - 9.0 + 3.1;
if (behind > -0.2 && behind < ${(GRID_SLOTS * 8).toFixed(1)}) {
  float slot = floor(behind / 8.0 + 0.02);
  float side = mod(slot, 2.0) < 0.5 ? -2.7 : 2.7;
  vec2 q = vec2(abs(lat - side), behind - slot * 8.0);
  float front = step(q.x, 1.25) * step(abs(q.y), 0.09);
  float legs = step(abs(q.x - 1.2), 0.07) * step(0.0, q.y) * step(q.y, 1.0);
  paint = max(paint, max(front, legs));
}
float worn = 0.72 + 0.28 * smoothstep(0.25, 0.6, kefNoise(vGround.xz * 3.1));
road = mix(road, vec3(0.70, 0.68, 0.63) * worn, clamp(paint, 0.0, 1.0));
diffuseColor.rgb = road;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.90, 0.62, groove * 0.8) - 0.10 * stones * closeUp;\nroughnessFactor = mix(roughnessFactor, 0.55, vLane.z * 0.7);',
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
  vec2 e = vec2(0.02, 0.0);
  vec2 q = vGround.xz;
  float h = kefNoise(q * 38.0);
  vec2 g = vec2(kefNoise((q + e.xy) * 38.0) - h, kefNoise((q + e.yx) * 38.0) - h);
  normal = normalize(normal - closeUp * 0.45 * (viewMatrix * vec4(g.x, 0.0, g.y, 0.0)).xyz);
}`,
      );
  };
  return m;
}

/** Invented trackside boards. */
const BOARDS: readonly [string, string, string][] = [
  ['LE KEF', '#d3122e', '#ffffff'],
  ['SICCA VENERIA', '#123f73', '#f6e7c4'],
  ['الكاف', '#f4ecdc', '#0d5c63'],
  ['KASBAH ESPRESSO', '#2a1712', '#f3b45b'],
  ['MELLEGUE', '#0f7f8c', '#ffffff'],
  ['OLIVE & SEL', '#5a6b25', '#f7f1d8'],
  ['JUGURTHA TYRES', '#111214', '#f5c518'],
  ['RAS EL AIN', '#f4ecdc', '#1d6fa5'],
  ['GRAND PRIX DU KEF', '#ff6a00', '#141414'],
  ['BORZGANE', '#7c1f3a', '#ffe3c2'],
];
const BOARD_LENGTH = 6;

function boardTexture(): THREE.CanvasTexture {
  const W = 4096;
  const cell = W / BOARDS.length;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = 64;
  const g = c.getContext('2d')!;
  BOARDS.forEach(([text, back, ink], i) => {
    g.fillStyle = back;
    g.fillRect(i * cell, 0, cell, 64);
    g.fillStyle = ink;
    g.font = "800 50px 'Saira Condensed', 'Arial Narrow', sans-serif";
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.save();
    g.translate((i + 0.5) * cell, 34);
    // The strip is stretched along the wall, so letters are drawn narrow.
    g.scale(0.64, 1);
    g.fillText(text, 0, 0, (cell - 36) / 0.64);
    g.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** White-washed concrete with a painted red and white foot, like the kerbs of the avenue. */
function wallMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.7, envMapIntensity: 0.8, side: THREE.DoubleSide, map: boardTexture() });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `
float s = vMapUv.x;
float h = vMapUv.y;
float run = s / ${BOARD_LENGTH.toFixed(1)};
// Boards come in groups with plain white wall between them.
float group = fract(run / 8.0);
float board = step(group, 0.62) * step(0.34, h) * step(h, 0.94);
vec2 at = vec2(run / ${BOARDS.length.toFixed(1)}, (h - 0.34) / 0.60);
vec3 ad = texture2D(map, at).rgb;
vec3 lime = vec3(0.80, 0.77, 0.70) * (0.94 + 0.06 * step(0.02, fract(s / 3.0)));
vec3 foot = mix(vec3(0.62, 0.035, 0.03), vec3(0.82, 0.80, 0.75), step(0.5, fract(s / 3.0)));
vec3 wall = mix(mix(foot, lime, step(0.24, h)), ad, board);
wall *= 1.0 - 0.30 * smoothstep(0.30, 0.0, h);
diffuseColor.rgb = wall;`,
    );
  };
  return m;
}

function fenceTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(255,255,255,1)';
  g.lineWidth = 5;
  for (let i = -1; i <= 2; i++) {
    g.beginPath();
    g.moveTo(i * 64, 0);
    g.lineTo(i * 64 + 128, 128);
    g.moveTo(i * 64 + 128, 0);
    g.lineTo(i * 64, 128);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Where a debris fence stands on top of the wall. */
export function fenced(i: number, side: number): boolean {
  const s = metres(i);
  const avenue = circuit.wrapS(s - (START_S - 150)) < 560;
  return avenue || side * circuit.curvature[i] < -1 / 70;
}

/** Road, kerbs, barriers, fences and pavements, swept from the circuit data. */
export function buildTrack(): THREE.Group {
  const group = new THREE.Group();
  const n = circuit.count;
  const add = (g: THREE.BufferGeometry, m: THREE.Material, cast = false) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    mesh.castShadow = cast;
    group.add(mesh);
    return mesh;
  };

  const wear = (i: number) => {
    const here = circuit.speed[i];
    const next = circuit.speed[circuit.wrap(i + 8)];
    return Math.min(1, Math.max(0, (here - next) * 0.12) + Math.abs(circuit.curvature[i]) * 25);
  };
  const paved = (i: number) => smoothstep(MEDINA.from, MEDINA.from + 5, metres(i)) * smoothstep(MEDINA.to, MEDINA.to - 5, metres(i));
  const road = sweep(
    (i) => {
      const l = wallAt(i, -1) + 0.3;
      const r = wallAt(i, 1) + 0.3;
      const h = circuit.halfWidth[i];
      return [-l, -h, -h / 2, 0, h / 2, h, r].map((lat) => ({ lat, lift: 0 }));
    },
    (i, _k, c) => [c.lat, metres(i)],
    undefined,
    { name: 'lane', size: 4, value: (i) => [circuit.halfWidth[i], circuit.line[i], paved(i), wear(i)] },
  );
  add(road, roadMaterial());

  // Kerbs on the inside of corners and where cars run wide on exit.
  const kerb = new THREE.MeshStandardMaterial({ roughness: 0.55, side: THREE.DoubleSide });
  kerb.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vKerb;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKerb = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vKerb;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
diffuseColor.rgb = mix(vec3(0.60, 0.03, 0.028), vec3(0.80, 0.78, 0.73), step(0.5, fract(vKerb.y / 2.4)));
diffuseColor.rgb *= 0.72 + 0.4 * kefFbm(vec2(vKerb.x * 3.0, vKerb.y * 0.8));`,
      );
  };
  for (const side of [-1, 1]) {
    const strength = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const k = circuit.lineCurvature[i];
      const lat = circuit.line[i] * side;
      if (lat > circuit.halfWidth[i] - 2.4 && Math.abs(k) + Math.abs(circuit.curvature[i]) > 0.006) {
        for (let d = -7; d <= 7; d++) strength[circuit.wrap(i + d)] = Math.max(strength[circuit.wrap(i + d)], 1 - Math.abs(d) / 8);
      }
    }
    add(
      sweep(
        (i) => {
          const h = circuit.halfWidth[i] + 0.06;
          const up = 0.055 * strength[i];
          return [
            { lat: side * h, lift: 0.004 },
            { lat: side * (h + 0.3), lift: 0.004 + up },
            { lat: side * (h + 0.85), lift: 0.004 + up * 1.15 },
            { lat: side * (h + 1.05), lift: 0.004 },
          ].sort((a, b) => a.lat - b.lat);
        },
        (i, _k, c) => [c.lat, metres(i)],
        (i) => strength[i] > 0.02,
      ),
      kerb,
    );
  }

  const wall = wallMaterial();
  const mesh = new THREE.MeshStandardMaterial({
    color: 0x9aa0a6, map: fenceTexture(), alphaTest: 0.35, transparent: false, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5,
  });
  const paving = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  paving.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPave;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPave = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vPave;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec2 q = vPave / vec2(0.24, 0.42);
  q.x += 0.5 * mod(floor(q.y), 2.0);
  float fine = smoothstep(60.0, 20.0, length(vViewPosition));
  vec2 f = abs(fract(q) - 0.5);
  vec3 brick = mix(vec3(0.36, 0.17, 0.11), vec3(0.47, 0.27, 0.18), kefHash(floor(q)));
  brick = mix(vec3(0.41, 0.22, 0.145), brick, fine);
  brick *= 1.0 - 0.45 * fine * smoothstep(0.40, 0.48, max(f.x, f.y));
  diffuseColor.rgb = brick * (0.7 + 0.6 * kefFbm(vPave * 0.35));
}`,
      );
  };
  const skirt = new THREE.MeshStandardMaterial({ color: 0x9a7e5e, roughness: 0.95 });

  for (const side of [-1, 1]) {
    // Text reads left to right from the road on both sides.
    const flip = -side;
    const barrier = sweep(
      (i) => {
        const w = wallAt(i, side);
        return [
          { lat: side * w, lift: 0 },
          { lat: side * (w + 0.06), lift: 0.24 },
          { lat: side * (w + 0.1), lift: 1.0 },
          { lat: side * (w + 0.32), lift: 1.0 },
          { lat: side * (w + 0.42), lift: 0 },
        ];
      },
      (i, k) => [flip * metres(i), [0, 0.24, 1, 0.97, 0.3][k]],
    );
    add(barrier, wall, true);

    add(
      sweep(
        (i) => {
          const w = side * (wallAt(i, side) + 0.21);
          return [{ lat: w, lift: 1 }, { lat: w, lift: 3.1 }, { lat: w - side * 0.55, lift: 3.7 }];
        },
        (i, k) => [metres(i) * 5, k * 10],
        (i) => fenced(i, side),
      ),
      mesh,
    );

    // Pavement, then a bank that meets the hillside.
    const pavement = sweep(
      (i) => {
        const w = wallAt(i, side) + 0.35;
        return [{ lat: side * w, lift: 0.14 }, { lat: side * (w + 4.2), lift: 0.17 }].sort((a, b) => a.lat - b.lat);
      },
      (i, _k, c) => [c.lat, metres(i)],
    );
    add(pavement, paving);
    const bank = sweep(
      (i) => {
        const w = wallAt(i, side) + 4.5;
        return [{ lat: side * w, lift: 0.17 }, { lat: side * (w + 3.2), lift: -0.9 }].sort((a, b) => a.lat - b.lat);
      },
      (i, _k, c) => [c.lat, metres(i)],
    );
    add(bank, skirt);
  }
  return group;
}

/** True inside the stretch where the wing may open. Used for the trackside marker. */
export const DRS_BOARD_S = DRS_ZONE.start;
