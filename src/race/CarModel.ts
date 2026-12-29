import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loft, orientOutward, ringLoft } from '../aircraft/loft';
import { clamp, damp } from '../core/math';
import { createGlowMaterial, glowMesh } from '../effects/glowMaterial';
import type { Team } from './Rivals';

const FRONT_AXLE = -1.75;
const REAR_AXLE = 1.75;
const TYRE_RADIUS = 0.36;
const FRONT_TRACK = 0.8;
const REAR_TRACK = 0.76;

export interface CarPose {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Road gradient along the car, radians. */
  slope: number;
  speed: number;
  steer: number;
  brake: number;
  gLong: number;
  gLat: number;
  drs: boolean;
  /** Shake from kerbs and rough ground, 0..1. */
  rumble: number;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Strips a geometry to position and normal so unlike parts can be merged. */
function plain(g: THREE.BufferGeometry, smooth = false): THREE.BufferGeometry {
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  const out = g.index ? g.toNonIndexed() : g;
  if (!smooth || !out.getAttribute('normal')) out.computeVertexNormals();
  return out;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) =>
  plain(new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z));

function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, flat = 1): THREE.BufferGeometry {
  const d = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r, r, d.length(), 8, 1).scale(1, 1, flat);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), d.clone().normalize()));
  const mid = a.clone().add(b).multiplyScalar(0.5);
  return plain(g.translate(mid.x, mid.y, mid.z), true);
}

interface FoilStation {
  x: number;
  y: number;
  /** Leading edge. */
  z: number;
  chord: number;
  /** Trailing edge up, radians. */
  angle: number;
}

/** Cambered wing element lofted across the car. */
function foil(stations: FoilStation[], thickness = 0.09): THREE.BufferGeometry {
  const N = 7;
  const sections = stations.map(({ x, y, z, chord, angle }) => {
    const pts: THREE.Vector3[] = [];
    const point = (t: number, side: number) => {
      const camber = -0.32 * t * (1 - t) * chord;
      const half = thickness * chord * 1.9 * Math.sqrt(t) * (1 - t) * side + 0.004 * side;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const along = t * chord;
      const up = camber + half;
      pts.push(v(x, y + along * s + up * c, z + along * c - up * s));
    };
    for (let i = 0; i <= N; i++) point(i / N, 1);
    for (let i = N; i >= 0; i--) point(i / N, -1);
    return pts;
  });
  return plain(orientOutward(loft(sections, { closed: true, caps: true })), true);
}

/** Flat panel cut from a side-view outline of [z, y] points. */
function sideplate(outline: [number, number][], x: number, thickness = 0.018): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  return plain(
    new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false })
      .translate(0, 0, -thickness / 2)
      .rotateY(-Math.PI / 2)
      .translate(x, 0, 0),
  );
}

function podSection(side: number, z: number, inner: number, outer: number, bottom: number, top: number, undercut: number) {
  const pts: THREE.Vector3[] = [];
  const cx = (inner + outer) / 2;
  const cy = (bottom + top) / 2;
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const px = Math.sign(c) * Math.abs(c) ** 0.6 * ((outer - inner) / 2);
    const py = Math.sign(s) * Math.abs(s) ** 0.6 * ((top - bottom) / 2);
    // The lower outside edge tucks in toward the floor.
    const tuck = px > 0 && py < 0 ? undercut * (-py / ((top - bottom) / 2)) : 0;
    pts.push(v(side * (cx + px - tuck), cy + py, z));
  }
  return pts;
}

/** Shared geometry, grouped by material. Built once for the whole grid. */
interface CarParts {
  paint: THREE.BufferGeometry;
  carbon: THREE.BufferGeometry;
  dark: THREE.BufferGeometry;
  helmet: THREE.BufferGeometry;
  visor: THREE.BufferGeometry;
  flap: THREE.BufferGeometry;
  tyre: { front: THREE.BufferGeometry; rear: THREE.BufferGeometry };
  band: { front: THREE.BufferGeometry; rear: THREE.BufferGeometry };
  rim: { front: THREE.BufferGeometry; rear: THREE.BufferGeometry };
  decals: THREE.BufferGeometry;
  light: THREE.BufferGeometry;
}

function buildTyre(width: number) {
  const w = width / 2;
  const R = TYRE_RADIUS;
  const profile = [
    [0.235, -w * 0.9], [0.3, -w], [R - 0.022, -w * 0.94], [R, -w * 0.72], [R, 0],
    [R, w * 0.72], [R - 0.022, w * 0.94], [0.3, w], [0.235, w * 0.9],
  ].map(([r, x]) => new THREE.Vector2(r, x));
  const tyre = plain(new THREE.LatheGeometry(profile, 40).rotateZ(-Math.PI / 2), true);
  const ring = (side: number) => {
    const g = new THREE.RingGeometry(0.283, 0.302, 40, 1, 0.3, Math.PI * 0.8).toNonIndexed();
    const h = new THREE.RingGeometry(0.283, 0.302, 40, 1, 0.3 + Math.PI, Math.PI * 0.8).toNonIndexed();
    return [g, h].map((k) => plain(k.rotateY((side * Math.PI) / 2).translate(side * (w + 0.002), 0, 0)));
  };
  const band = mergeGeometries([...ring(1), ...ring(-1)]);
  const rims: THREE.BufferGeometry[] = [];
  for (const side of [1, -1]) {
    const cover = [[0.02, w * 0.72], [0.12, w * 0.76], [0.2, w * 0.86], [0.24, w * 0.9]].map(
      ([r, x]) => new THREE.Vector2(r, x),
    );
    rims.push(plain(new THREE.LatheGeometry(cover, 32).rotateZ(-Math.PI / 2).scale(side, 1, 1), true));
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      rims.push(box(0.012, 0.15, 0.03, side * w * 0.84, Math.cos(a) * 0.14, Math.sin(a) * 0.14, a));
    }
    rims.push(plain(new THREE.CylinderGeometry(0.03, 0.035, 0.05, 6).rotateZ(Math.PI / 2).translate(side * w * 0.8, 0, 0)));
  }
  return { tyre, band, rim: mergeGeometries(rims) };
}

function buildParts(): CarParts {
  const paint: THREE.BufferGeometry[] = [];
  const carbon: THREE.BufferGeometry[] = [];
  const dark: THREE.BufferGeometry[] = [];
  const smooth = (g: THREE.BufferGeometry) => plain(orientOutward(g), true);

  // Nose, survival cell and engine cover.
  paint.push(
    smooth(
      ringLoft(
        [
          { z: -2.8, rx: 0.07, ry: 0.022, y: 0.2, power: 2.4 },
          { z: -2.7, rx: 0.115, ry: 0.045, y: 0.215, power: 2.6 },
          { z: -2.3, rx: 0.14, ry: 0.075, y: 0.275, power: 2.8 },
          { z: -1.8, rx: 0.175, ry: 0.115, y: 0.36, power: 3 },
          { z: -1.2, rx: 0.225, ry: 0.165, y: 0.42, power: 3.2 },
          { z: -0.75, rx: 0.275, ry: 0.205, y: 0.435, power: 3.2 },
          { z: -0.3, rx: 0.325, ry: 0.225, y: 0.43, power: 3.2 },
          { z: 0.25, rx: 0.35, ry: 0.235, y: 0.43, power: 3 },
          { z: 0.8, rx: 0.32, ry: 0.27, y: 0.43, power: 2.6 },
          { z: 1.4, rx: 0.23, ry: 0.25, y: 0.42, power: 2.3 },
          { z: 2.0, rx: 0.13, ry: 0.16, y: 0.38, power: 2.2 },
          { z: 2.35, rx: 0.075, ry: 0.09, y: 0.35, power: 2 },
        ],
        28,
      ),
    ),
  );
  // Airbox behind the driver, sloping down to the gearbox.
  paint.push(
    smooth(
      ringLoft(
        [
          { z: 0.3, rx: 0.12, ry: 0.115, y: 0.86, power: 2.6 },
          { z: 0.42, rx: 0.145, ry: 0.14, y: 0.845, power: 2.6 },
          { z: 0.7, rx: 0.165, ry: 0.21, y: 0.76, power: 2.4 },
          { z: 1.2, rx: 0.13, ry: 0.23, y: 0.645, power: 2.2 },
          { z: 1.75, rx: 0.075, ry: 0.19, y: 0.53, power: 2 },
          { z: 2.2, rx: 0.03, ry: 0.12, y: 0.44, power: 2 },
        ],
        22,
      ),
    ),
  );
  dark.push(plain(new THREE.CircleGeometry(0.095, 20).scale(1.05, 0.95, 1).rotateY(Math.PI).translate(0, 0.86, 0.296)));
  // Engine cover fin.
  paint.push(sideplate([[0.75, 0.93], [1.35, 0.86], [2.05, 0.8], [2.12, 0.5], [1.5, 0.6], [0.8, 0.8]], 0, 0.014));

  for (const side of [-1, 1]) {
    // Sidepods with an undercut and a downwash ramp.
    const pod = [
      podSection(side, -0.42, 0.33, 0.76, 0.34, 0.6, 0.05),
      podSection(side, -0.25, 0.28, 0.79, 0.25, 0.62, 0.12),
      podSection(side, 0.2, 0.22, 0.78, 0.15, 0.61, 0.2),
      podSection(side, 0.75, 0.16, 0.7, 0.1, 0.52, 0.2),
      podSection(side, 1.25, 0.1, 0.52, 0.08, 0.38, 0.14),
      podSection(side, 1.75, 0.04, 0.3, 0.08, 0.24, 0.05),
    ];
    paint.push(smooth(loft(pod, { closed: true, caps: true })));
    dark.push(
      smooth(
        loft([podSection(side, -0.424, 0.355, 0.735, 0.365, 0.578, 0.045), podSection(side, -0.4, 0.36, 0.73, 0.37, 0.57, 0.045)], {
          closed: true,
          caps: true,
        }),
      ),
    );
    // Cooling louvres.
    for (let i = 0; i < 5; i++) dark.push(box(0.16, 0.012, 0.035, side * 0.47, 0.612 - i * 0.024, 0.32 + i * 0.12, 0.2));

    // Front wing endplate and dive plane.
    paint.push(sideplate([[-2.95, 0.05], [-2.5, 0.05], [-2.24, 0.1], [-2.24, 0.36], [-2.42, 0.37], [-2.9, 0.13]], side * 0.935));
    carbon.push(box(0.1, 0.012, 0.42, side * 0.9, 0.05, -2.5));
    // Rear wing endplate, curling in at the foot.
    paint.push(sideplate([[2.12, 0.56], [2.72, 0.56], [2.75, 0.95], [2.62, 0.99], [2.16, 0.95]], side * 0.5));
    carbon.push(sideplate([[2.2, 0.2], [2.6, 0.26], [2.72, 0.56], [2.12, 0.56]], side * 0.47));
    // Floor edge and bargeboard fences.
    carbon.push(sideplate([[-0.95, 0.06], [-0.4, 0.06], [-0.45, 0.24], [-0.9, 0.2]], side * 0.62, 0.012));
    carbon.push(sideplate([[-0.98, 0.06], [-0.55, 0.06], [-0.6, 0.27], [-0.92, 0.24]], side * 0.48, 0.012));
    carbon.push(sideplate([[0.7, 0.05], [1.45, 0.05], [1.35, 0.1], [0.8, 0.1]], side * 0.77, 0.012));
    // Mirrors.
    paint.push(box(0.2, 0.07, 0.07, side * 0.6, 0.72, -0.4));
    dark.push(box(0.18, 0.055, 0.01, side * 0.6, 0.72, -0.36));
    carbon.push(rod(v(side * 0.32, 0.62, -0.42), v(side * 0.52, 0.7, -0.4), 0.01));

    // Suspension.
    const hub = (z: number, x: number, y: number) => v(side * x, y, z);
    for (const [inZ, inY, outY, dz] of [[-1.55, 0.44, 0.47, 0.02], [-2.05, 0.4, 0.47, -0.02], [-1.5, 0.28, 0.24, 0.04], [-2.05, 0.24, 0.24, -0.04]]) {
      carbon.push(rod(v(side * 0.15, inY, inZ), hub(FRONT_AXLE + dz, 0.68, outY), 0.022, 0.4));
    }
    carbon.push(rod(v(side * 0.16, 0.46, -1.72), hub(FRONT_AXLE, 0.66, 0.2), 0.018));
    for (const [inZ, inY, outY] of [[1.4, 0.42, 0.46], [2.0, 0.44, 0.46], [1.35, 0.2, 0.22], [2.05, 0.22, 0.22]]) {
      carbon.push(rod(v(side * 0.12, inY, inZ), hub(REAR_AXLE, 0.62, outY), 0.024, 0.4));
    }
    carbon.push(rod(v(0, 0.36, REAR_AXLE), hub(REAR_AXLE, 0.62, 0.36), 0.035));
    // Brake ducts.
    carbon.push(box(0.07, 0.34, 0.34, side * 0.645, 0.36, FRONT_AXLE), box(0.07, 0.36, 0.36, side * 0.56, 0.36, REAR_AXLE));
  }

  // Front wing: main plane and three flaps sweeping down to the nose.
  const element = (y: number, z: number, chord: number, angle: number, rise: number, inner = 0) => {
    for (const side of [-1, 1]) {
      const at = [inner, 0.22, 0.5, 0.75, 0.93];
      paint.push(
        foil(
          at.map((x, i) => {
            const t = i / (at.length - 1);
            return { x: side * x, y: y + rise * t * t, z: z + 0.16 * t * t, chord: chord * (1 - 0.18 * t), angle: angle * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, t + 0.15))) };
          }),
        ),
      );
    }
  };
  element(0.085, -2.96, 0.3, 0.05, 0.0);
  element(0.125, -2.76, 0.19, 0.24, 0.025, 0.1);
  element(0.175, -2.64, 0.17, 0.42, 0.035, 0.13);
  element(0.235, -2.55, 0.15, 0.58, 0.035, 0.15);
  // Rear wing main plane, beam wing and swan-neck mount.
  const span = [-0.49, -0.25, 0, 0.25, 0.49];
  paint.push(foil(span.map((x) => ({ x, y: 0.8 + 0.03 * (x / 0.49) ** 2, z: 2.2, chord: 0.3, angle: 0.16 }))));
  carbon.push(foil(span.map((x) => ({ x: x * 0.94, y: 0.34, z: 2.22, chord: 0.24, angle: 0.36 }))));
  carbon.push(foil(span.map((x) => ({ x: x * 0.94, y: 0.44, z: 2.32, chord: 0.2, angle: 0.5 }))));
  carbon.push(sideplate([[2.05, 0.4], [2.2, 0.4], [2.38, 0.86], [2.2, 0.92], [2.14, 0.86]], 0, 0.02));

  // Floor, plank and diffuser.
  const floor = new THREE.Shape(
    [[-0.3, -1.0], [-0.66, -0.75], [-0.79, -0.1], [-0.79, 1.3], [-0.54, 1.5], [-0.54, 2.05], [0.54, 2.05], [0.54, 1.5], [0.79, 1.3], [0.79, -0.1], [0.66, -0.75], [0.3, -1.0]].map(
      ([x, z]) => new THREE.Vector2(x, -z),
    ),
  );
  carbon.push(plain(new THREE.ExtrudeGeometry(floor, { depth: 0.03, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, 0.045, 0)));
  carbon.push(box(1.04, 0.02, 0.55, 0, 0.14, 2.2, -0.35));
  for (const x of [-0.5, -0.3, -0.1, 0.1, 0.3, 0.5]) carbon.push(sideplate([[1.95, 0.06], [2.46, 0.22], [2.46, 0.27], [1.95, 0.1]], x, 0.012));
  carbon.push(rod(v(0, 0.48, 2.1), v(0, 0.5, 2.42), 0.055));

  // Cockpit, driver and halo.
  dark.push(plain(new THREE.CylinderGeometry(0.24, 0.2, 0.1, 20).scale(1, 1, 1.95).translate(0, 0.632, -0.22)));
  paint.push(plain(new THREE.TorusGeometry(0.26, 0.035, 8, 26, Math.PI * 1.25).rotateX(-Math.PI / 2).rotateY(-Math.PI * 0.125 + Math.PI).scale(1, 1.3, 1.35).translate(0, 0.665, -0.02), true));
  paint.push(box(0.42, 0.03, 0.03, 0, 0.665, -0.62));
  const arc = new THREE.CatmullRomCurve3([v(-0.29, 0.72, 0.33), v(-0.31, 0.86, 0.0), v(-0.24, 0.9, -0.42), v(0, 0.905, -0.62), v(0.24, 0.9, -0.42), v(0.31, 0.86, 0.0), v(0.29, 0.72, 0.33)]);
  carbon.push(plain(new THREE.TubeGeometry(arc, 36, 0.026, 8), true));
  carbon.push(plain(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([v(0, 0.895, -0.61), v(0, 0.76, -0.72), v(0, 0.62, -0.86)]), 10, 0.02, 6), true));
  dark.push(plain(new THREE.CapsuleGeometry(0.17, 0.2, 4, 12).scale(1.25, 1, 0.8).translate(0, 0.56, -0.02), true));
  // Roof camera.
  carbon.push(box(0.22, 0.03, 0.09, 0, 1.0, 0.5), box(0.04, 0.05, 0.06, 0, 0.98, 0.5));

  const helmet = plain(new THREE.SphereGeometry(0.142, 26, 18).scale(0.95, 1.02, 1.12).translate(0, 0.79, -0.06), true);
  const visor = plain(new THREE.SphereGeometry(0.146, 24, 8, Math.PI * 1.1, Math.PI * 0.8, 1.22, 0.52).scale(0.95, 1.02, 1.12).translate(0, 0.79, -0.06), true);

  const flap = foil(span.map((x) => ({ x, y: 0, z: 0, chord: 0.19, angle: 0 })));

  // Numbers on the nose and fin, lettering on the rear wing.
  const decal = (w: number, h: number, cell: number, place: (g: THREE.BufferGeometry) => THREE.BufferGeometry) => {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), (uv.getY(i) + cell) / 2);
    return place(g.toNonIndexed());
  };
  const decals = mergeGeometries([
    decal(0.28, 0.14, 1, (g) => g.rotateX(-Math.PI / 2 + 0.17).rotateY(Math.PI).translate(0, 0.482, -1.78)),
    decal(0.5, 0.25, 1, (g) => g.rotateY(Math.PI / 2).translate(0.514, 0.76, 2.42)),
    decal(0.5, 0.25, 1, (g) => g.rotateY(-Math.PI / 2).translate(-0.514, 0.76, 2.42)),
    decal(0.62, 0.31, 0, (g) => g.rotateY(Math.PI / 2).rotateZ(0.05).translate(0.79, 0.44, 0.28)),
    decal(0.62, 0.31, 0, (g) => g.rotateY(-Math.PI / 2).rotateZ(-0.05).translate(-0.79, 0.44, 0.28)),
  ]);

  const front = buildTyre(0.32);
  const rear = buildTyre(0.42);
  return {
    paint: mergeGeometries(paint),
    carbon: mergeGeometries(carbon),
    dark: mergeGeometries(dark),
    helmet,
    visor,
    flap,
    tyre: { front: front.tyre, rear: rear.tyre },
    band: { front: front.band, rear: rear.band },
    rim: { front: front.rim, rear: rear.rim },
    decals,
    light: new THREE.BoxGeometry(0.1, 0.09, 0.02).translate(0, 0.33, 2.47),
  };
}

let parts: CarParts | undefined;

/** Clearcoat paint whose colour split is drawn in the shader, so the edges stay crisp. */
function liveryMaterial(team: Team, style: number): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.38,
    metalness: 0.12,
    // A full gloss coat mirrors the blue sky and bleaches the orange.
    clearcoat: 0.45,
    clearcoatRoughness: 0.08,
    specularIntensity: 0.35,
    side: THREE.DoubleSide,
  });
  const uniforms = {
    uMain: { value: new THREE.Color(team.main) },
    uAccent: { value: new THREE.Color(team.accent) },
    uTrim: { value: new THREE.Color(team.trim) },
    uStyle: { value: style },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBody = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;\nuniform vec3 uMain, uAccent, uTrim;\nuniform float uStyle;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  vec3 p = vBody;
  // Signed distance to the dark area: it rises toward the tail like a flame.
  float sweep = p.y - (0.20 + 0.30 * smoothstep(-0.3, 1.9, p.z) + 0.05 * sin(p.z * 3.0 + uStyle * 2.0));
  float spine = 0.055 + 0.02 * uStyle - abs(p.x);
  float d = uStyle < 0.5 ? sweep : mix(sweep, max(-spine, p.y - 0.62 - 0.1 * p.z), step(1.5, uStyle));
  if (p.z < -2.2 && p.y < 0.4) d = 0.72 - abs(p.x) + 0.06 * uStyle;        // front wing tips
  if (p.z > 2.12) d = 0.47 - abs(p.x);                                      // rear wing
  float w = fwidth(d) + 0.0015;
  vec3 paint = mix(uAccent, uMain, smoothstep(-w, w, d));
  float line = smoothstep(0.013 + w, 0.013, abs(d - 0.013));
  paint = mix(paint, uTrim, line);
  diffuseColor.rgb = paint;
}`,
      );
  };
  m.customProgramCacheKey = () => 'livery';
  return m;
}

function decalTexture(team: Team): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  const ink = `#${new THREE.Color(team.trim).getHexString()}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  g.strokeStyle = 'rgba(10,10,12,.92)';
  g.lineWidth = 22;
  g.lineJoin = 'round';
  g.font = "italic 800 230px 'Saira Condensed', 'Arial Narrow', sans-serif";
  g.strokeText(String(team.number), 256, 132);
  g.fillText(String(team.number), 256, 132);
  g.fillStyle = ink;
  g.font = "italic 800 120px 'Saira Condensed', 'Arial Narrow', sans-serif";
  g.fillText(team.name === 'Papaya' ? 'LE KEF' : team.name.split(' ')[0].toUpperCase(), 256, 384, 480);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const carbonMaterial = new THREE.MeshStandardMaterial({ color: 0x17181b, roughness: 0.42, metalness: 0.35, side: THREE.DoubleSide });
const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.75, side: THREE.DoubleSide });
const tyreMaterial = new THREE.MeshStandardMaterial({ color: 0x121213, roughness: 0.82, side: THREE.DoubleSide });
const bandMaterial = new THREE.MeshStandardMaterial({ color: 0xf5c518, roughness: 0.6, side: THREE.DoubleSide });
const visorMaterial = new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.08, metalness: 0.85, side: THREE.DoubleSide });

/** Open-wheel racing car, about 5.6 m long. The whole grid shares geometry and differs by livery. */
export class CarModel {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly wheels: { steer: THREE.Group; spin: THREE.Group; front: boolean }[] = [];
  private readonly flap = new THREE.Group();
  private readonly tail = createGlowMaterial(0xff1808, 0);
  private readonly helmet = new THREE.Group();
  private readonly discs = createGlowMaterial(0xff5a14, 0);
  private roll = 0;
  private pitch = 0;
  private heave = 0;
  private open = 0;
  private heat = 0;
  private time = Math.random() * 9;

  constructor(team: Team, style = 0, ghost = false) {
    parts ??= buildParts();
    const paint = liveryMaterial(team, style);
    const rim = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.35, metalness: 0.7, side: THREE.DoubleSide });
    const helmetPaint = new THREE.MeshPhysicalMaterial({ color: team.helmet, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05 });
    const decals = new THREE.MeshStandardMaterial({
      map: decalTexture(team), transparent: true, roughness: 0.4, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false,
    });
    const add = (parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = mesh.receiveShadow = !ghost && m !== decals;
      parent.add(mesh);
      return mesh;
    };
    add(this.body, parts.paint, paint);
    add(this.body, parts.carbon, carbonMaterial);
    add(this.body, parts.dark, darkMaterial);
    add(this.body, parts.decals, decals);
    add(this.helmet, parts.helmet, helmetPaint);
    add(this.helmet, parts.visor, visorMaterial);
    add(this.flap, parts.flap, paint);
    this.flap.position.set(0, 0.885, 2.46);
    this.flap.rotation.x = -0.62;
    this.body.add(this.helmet, this.flap, glowMesh(parts.light, this.tail));

    for (const [x, z, front] of [
      [-FRONT_TRACK, FRONT_AXLE, true], [FRONT_TRACK, FRONT_AXLE, true],
      [-REAR_TRACK, REAR_AXLE, false], [REAR_TRACK, REAR_AXLE, false],
    ] as const) {
      const steer = new THREE.Group();
      const spin = new THREE.Group();
      steer.position.set(x, TYRE_RADIUS, z);
      const axle = front ? 'front' : 'rear';
      add(spin, parts.tyre[axle], tyreMaterial);
      add(spin, parts.band[axle], bandMaterial);
      add(spin, parts.rim[axle], rim);
      const disc = glowMesh(new THREE.TorusGeometry(0.2, 0.012, 5, 28).rotateY(Math.PI / 2).translate(-Math.sign(x) * 0.13, 0, 0), this.discs);
      spin.add(disc);
      steer.add(spin);
      this.group.add(steer);
      this.wheels.push({ steer, spin, front });
    }
    this.group.add(this.body);
    if (ghost) this.makeGhost();
  }

  private makeGhost(): void {
    const m = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.2, depthWrite: false });
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.material = m;
    });
  }

  /** Hides the driver's head for the cockpit camera. */
  set headVisible(on: boolean) {
    this.helmet.visible = on;
  }

  update(pose: CarPose, dt: number): void {
    this.time += dt;
    this.group.position.set(pose.x, pose.y, pose.z);
    this.group.rotation.set(pose.slope, pose.heading, 0, 'YXZ');

    const pace = clamp(pose.speed / 90, 0, 1);
    this.pitch = damp(this.pitch, clamp(pose.gLong * 0.0007, -0.028, 0.012), 9, dt);
    this.roll = damp(this.roll, clamp(pose.gLat * 0.0007, -0.03, 0.03), 9, dt);
    // Downforce squats the car. Kerbs and bumps shake it.
    const shake = (0.0025 * pace + 0.009 * pose.rumble) * Math.sin(this.time * 71) + 0.002 * pace * Math.sin(this.time * 43);
    this.heave = damp(this.heave, -0.018 * pace, 5, dt);
    this.body.position.y = this.heave + shake;
    this.body.rotation.set(this.pitch, 0, this.roll);
    this.helmet.rotation.set(0, 0, clamp(pose.gLat * 0.004, -0.16, 0.16));
    this.helmet.position.x = clamp(-pose.gLat * 0.0012, -0.04, 0.04);

    this.open = damp(this.open, pose.drs ? 1 : 0, 16, dt);
    this.flap.rotation.x = -0.62 + 0.6 * this.open;
    const spin = (pose.speed * dt) / TYRE_RADIUS;
    for (const w of this.wheels) {
      w.spin.rotation.x -= spin;
      if (w.front) w.steer.rotation.y = -pose.steer;
    }
    this.tail.uniforms.uIntensity.value = pose.brake > 0.1 ? 7 : 0.4 + 1.6 * Math.max(0, Math.sin(this.time * 22));
    this.heat = damp(this.heat, pose.brake * Math.min(1, pose.speed / 25), pose.brake > 0.2 ? 2.4 : 1, dt);
    this.discs.uniforms.uIntensity.value = this.heat * 5;
  }
}
