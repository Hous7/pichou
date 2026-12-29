import * as THREE from 'three';
import { hash2 } from '../../core/math';
import type { LandmarkId } from '../landmarkSites';
import { STONE, StoneKit } from './StoneKit';

/** World-space ground sampler relative to a landmark, for parts that follow terrain. */
export type LocalGround = (x: number, z: number) => number;
type Builder = (kit: StoneKit, ground: LocalGround) => void;

/**
 * Two forts side by side: a long battlemented curtain wall with a square flag
 * tower at one end, and a lower arcaded fort beside it.
 */
const kasbah: Builder = (k) => {
  const main = STONE.ochre;
  const wall = (w: number, d: number, x: number, z: number, h: number) => {
    k.block(w, h, d, x, z, main);
    k.box(w + 0.8, 0.8, d + 0.8, x, h - 1.2, z, STONE.darkOchre);
  };
  // Great fort: 118 x 62 m.
  wall(118, 5, 22, 31, 21);
  wall(118, 5, 22, -31, 21);
  wall(5, 62, 80, 0, 21);
  wall(5, 62, -36, 0, 21);
  k.merlons(-34, 32.5, 80, 32.5, 21, main, 2.7, 2.4);
  k.merlons(-34, -32.5, 80, -32.5, 21, main, 2.7, 2.4);
  k.merlons(81.5, -30, 81.5, 30, 21, main, 2.7, 2.4);
  k.box(108, 0.6, 52, 22, 6, 0, STONE.weathered);
  // Flag tower.
  k.block(17, 33, 17, -37, 28, STONE.darkOchre);
  k.merlonRing(17, 17, -37, 28, 33, main, 2.4, 2);
  k.box(18, 0.9, 18, -37, 29, 28, main);
  for (const x of [-41, -37, -33]) k.niche(1.8, 3.6, x, 23, 36.6, 0);
  k.niche(1.8, 3.6, -45.6, 23, 28, -Math.PI / 2);
  // Corner bastions, chamfered like the photographs.
  for (const [x, z] of [[80, 31], [80, -31], [-37, -30]]) {
    k.tower(10.5, 24, 8, x, z, main);
    k.drum(11, 11, 1, 8, x, 21.5, z, STONE.darkOchre);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      k.box(2.6, 2, 2.6, x + Math.cos(a) * 8.6, 24, z + Math.sin(a) * 8.6, main, -a);
    }
  }
  // Buttresses break up the long wall.
  for (let i = 0; i < 5; i++) k.block(4, 16, 3, -10 + i * 19, 34.4, STONE.darkOchre);
  // Courtyard buildings.
  k.block(34, 16, 15, 42, -14, STONE.limestone);
  k.block(24, 13, 14, 0, 14, STONE.weathered);
  k.dome(5.5, 0, 13, 14, STONE.limestone);
  k.arcade({ length: 40, height: 11, depth: 2, arches: 7 }, 38, 6, 8, 0, STONE.limestone);

  // Small fort, lower and to the west, with its arcade facing the town.
  k.block(48, 14, 4, -72, -22, STONE.weathered);
  k.block(4, 14, 44, -95, -2, STONE.weathered);
  k.arcade({ length: 48, height: 13, depth: 4, arches: 8 }, -72, 0, 19, 0, main);
  k.merlons(-95, 20, -48, 20, 13, main, 3, 1.8);
  k.box(44, 0.6, 38, -72, 9, -2, STONE.weathered);
  k.tower(8, 18, 8, -95, 20, main);
  k.tower(8, 18, 8, -95, -23, main);
  k.block(16, 19, 12, -68, -6, STONE.ochre);
};

/** Zaouia of Sidi Bou Makhlouf: gored white domes and the tiled octagonal minaret. */
const bouMakhlouf: Builder = (k) => {
  const w = STONE.white;
  const drum = (r: number, h: number, x: number, y: number, z: number, windows: number) => {
    k.drum(r, r, h, 24, x, y, z, w);
    k.drum(r * 1.05, r * 1.05, 0.5, 24, x, y + h - 0.2, z, w);
    for (let i = 0; i < windows; i++) {
      const a = (i / windows) * Math.PI * 2;
      k.niche(r * 0.2, h * 0.68, x + Math.sin(a) * (r + 0.06), y + h * 0.12, z + Math.cos(a) * (r + 0.06), a);
    }
  };
  k.block(46, 7, 36, 0, 0, w);
  k.merlonRing(46, 36, 0, 0, 7, w, 2.2, 1.3);
  k.block(26, 10, 26, -8, -2, w);
  for (let i = 0; i < 5; i++) k.niche(2, 4.6, -17.5 + i * 4.8, 4.4, 11.06, 0);
  // Great dome.
  drum(10, 4.4, -8, 10, -2, 14);
  k.dome(10, -8, 14.6, -2, w, 24, 1.05).finial(-8, 24.9, -2, 1.3);
  // Second dome on a square base, and a plain third one.
  k.block(15, 10.5, 15, 13, 7, w);
  k.dome(6.9, 13, 10.5, 7, w, 20, 1.02).finial(13, 17.4, 7, 1);
  k.dome(5.6, 10, 7, -10, w, 0, 0.85).finial(10, 11.6, -10, 0.8);

  // Minaret.
  const x = 28;
  const z = -8;
  const r = 4.4;
  k.tower(r, 19, 8, x, z, w);
  k.drum(r * 1.05, r * 1.05, 10, 8, x, 18, z, STONE.glaze);
  k.drum(r * 1.1, r * 1.1, 0.6, 8, x, 17.8, z, STONE.limestone);
  k.drum(r * 1.1, r * 1.1, 0.6, 8, x, 27.6, z, STONE.limestone);
  const face = r * 1.05 * Math.cos(Math.PI / 8) + 0.06;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 4;
    const s = Math.sin(a);
    const c = Math.cos(a);
    k.niche(2.5, 4, x + s * face, 18.4, z + c * face, a, STONE.limestone);
    k.niche(1.9, 3.3, x + s * (face + 0.05), 18.4, z + c * (face + 0.05), a, STONE.glaze);
    for (const o of [-0.62, 0.62]) {
      k.niche(0.85, 2.6, x + s * face + c * o, 23.7, z + c * face - s * o, a, STONE.shade);
    }
  }
  k.drum(r, r, 4, 8, x, 28.2, z, w);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    k.box(0.9, 1.3, 0.7, x + Math.sin(a) * r * 0.93, 32.2, z + Math.cos(a) * r * 0.93, w, a);
  }
  k.drum(2.1, 2.1, 6.5, 8, x, 32, z, w);
  k.drum(2.4, 2.4, 0.7, 8, x, 38.2, z, w);
  k.drum(2.1, 0.12, 3.6, 8, x, 38.9, z, w).finial(x, 42.4, z, 0.9);

  // The square white minaret with yellow quoins that stands lower in the town.
  k.block(8, 27, 8, -34, 22, w);
  for (const [a, b] of [[-4, -4], [-4, 4], [4, -4], [4, 4]]) k.box(1.3, 27.4, 1.3, -34 + a, 0, 22 + b, STONE.gold);
  k.box(9.6, 1, 9.6, -34, 26.6, 22, STONE.gold);
  k.merlonRing(9.4, 9.4, -34, 22, 27.6, STONE.gold, 1.9, 1.3);
  for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2;
    k.niche(1.6, 3.4, -34 + Math.sin(a) * 4.07 - Math.cos(a), 19, 22 + Math.cos(a) * 4.07 + Math.sin(a), a);
    k.niche(1.6, 3.4, -34 + Math.sin(a) * 4.07 + Math.cos(a), 19, 22 + Math.cos(a) * 4.07 - Math.sin(a), a);
  }
  k.drum(2.5, 2.4, 6, 8, -34, 27.6, 22, w);
  k.drum(3, 3, 0.8, 12, -34, 33.6, 22, STONE.gold);
  k.dome(2.4, -34, 34.4, 22, w, 12, 1.35).finial(-34, 37.6, 22, 0.8);
};

/** Dar El Kous: roofless nave, two colonnades, and the apse with its ribbed half dome. */
const basilica: Builder = (k) => {
  const s = STONE.limestone;
  k.box(64, 1.4, 36, 0, -0.6, 0, STONE.weathered);
  k.arcade({ length: 58, height: 13, depth: 2.2, arches: 7, opening: 0.42, ruin: 1 }, 0, 0.6, 16, 0, s);
  k.arcade({ length: 58, height: 13, depth: 2.2, arches: 7, opening: 0.42, ruin: 0.7 }, 0, 0.6, -16, 0, s);
  // Entrance front with a gable that has partly fallen.
  k.arcade({ length: 34, height: 15, depth: 2.6, arches: 3, opening: 0.5, ruin: 0.4 }, 29, 0.6, 0, Math.PI / 2, s);
  k.add(
    new THREE.CylinderGeometry(0.1, 9, 6, 4, 1).rotateY(Math.PI / 4).scale(0.18, 1, 1).translate(29, 18.4, 0),
    s,
  );
  for (let i = 0; i < 8; i++) {
    const x = -20 + i * 6;
    for (const z of [-7, 7]) {
      const broken = hash2(i, z, 3) > 0.62;
      k.column(x, z, broken ? 2 + 5 * hash2(i, z, 4) : 9, 0.8, STONE.weathered, 0.8, broken);
    }
  }
  k.box(26, 1.4, 1.8, -11, 12.9, 7, s);
  k.box(20, 1.4, 1.8, 3, 12.9, -7, s);
  // Apse.
  const apse = new THREE.CylinderGeometry(9.5, 9.5, 14, 18, 1, false, Math.PI, Math.PI);
  k.solids.push({ minX: -39, maxX: -28, minZ: -10, maxZ: 10, top: 23 });
  k.add(apse.translate(-29, 7, 0), s);
  k.add(
    new THREE.SphereGeometry(9.7, 18, 8, Math.PI * 1.5, Math.PI, 0, Math.PI / 2).translate(-29, 14, 0),
    STONE.weathered,
  );
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI / 2 + (i / 8) * Math.PI;
    k.box(0.9, 14.5, 0.9, -29 + Math.cos(a) * 9.7, 0, Math.sin(a) * 9.7, STONE.weathered, -a);
  }
  k.box(3, 16, 5, -28, 0, 12, s).box(3, 16, 5, -28, 0, -12, s);
};

/** Bath halls with a hexagonal peristyle and a spring-fed pool. */
const baths: Builder = (k) => {
  const s = STONE.weathered;
  k.box(58, 1.2, 46, 0, -0.5, 0, STONE.limestone);
  k.arcade({ length: 54, height: 15, depth: 3, arches: 5, ruin: 0.9 }, 0, 0.6, -20, 0, s);
  k.arcade({ length: 40, height: 12, depth: 3, arches: 4, ruin: 1 }, -26, 0.6, 0, Math.PI / 2, s);
  k.arcade({ length: 26, height: 9, depth: 2.6, arches: 3, ruin: 1 }, 26, 0.6, -7, Math.PI / 2, s);
  // One vault still stands.
  k.add(
    new THREE.CylinderGeometry(7, 7, 15, 16, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).translate(-15, 11, -12),
    STONE.darkOchre,
  );
  k.block(1.6, 11.5, 15, -22, -12, s).block(1.6, 11.5, 15, -8, -12, s);
  k.drum(9.4, 9.4, 1.2, 6, 9, 0.6, 7, STONE.limestone);
  k.drum(7.8, 7.8, 0.3, 6, 9, 1.6, 7, STONE.water);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    k.column(9 + Math.cos(a) * 11.5, 7 + Math.sin(a) * 11.5, i === 4 ? 3 : 7.5, 0.7, STONE.limestone, 0.7, i === 4);
  }
  for (let i = 0; i < 6; i++) k.column(-20 + i * 4.5, 19, 2 + 6 * hash2(i, 8), 0.65, STONE.limestone, 0.7, hash2(i, 8) < 0.7);
};

/** Capitol temple, triumphal arch and a small theatre. */
const althiburos: Builder = (k) => {
  const s = STONE.limestone;
  for (let i = 0; i < 4; i++) k.box(30 - i * 1.6, 1.2, 40 - i * 1.6, -30, i * 1.1 - 0.4, -14, STONE.weathered);
  k.block(20, 17, 22, -30, -20, s);
  for (let i = 0; i < 6; i++) k.column(-39.5 + i * 3.8, 1, 11.5, 0.95, s, 4);
  for (const z of [-3, -7]) k.column(-39.5, z, 11.5, 0.95, s, 4).column(-20.5, z, 11.5, 0.95, s, 4);
  k.box(23, 2, 14, -30, 18.6, -4, s);
  const gable = new THREE.Shape([new THREE.Vector2(-12, 0), new THREE.Vector2(12, 0), new THREE.Vector2(0, 5.2)]);
  k.add(new THREE.ExtrudeGeometry(gable, { depth: 13, bevelEnabled: false }).translate(-30, 20.6, -11), s);
  // Arch of Hadrian.
  k.arcade({ length: 18, height: 14, depth: 5, arches: 1, opening: 0.42 }, 22, 0, -26, 0.4, STONE.ochre);
  k.box(20, 1.6, 6.4, 22, 14, -26, s, 0.4).box(16, 3.4, 5, 22, 15.6, -26, STONE.ochre, 0.4);
  // Theatre: concentric half rings that climb outward.
  for (let i = 0; i < 9; i++) {
    const inner = 9 + i * 2.1;
    const ring = new THREE.Shape();
    ring.absarc(0, 0, inner + 2.1, 0, Math.PI, false);
    ring.absarc(0, 0, inner, Math.PI, 0, true);
    k.add(
      new THREE.ExtrudeGeometry(ring, { depth: 4 + i * 1.15, bevelEnabled: false, curveSegments: 18 })
        .rotateX(-Math.PI / 2)
        .rotateY(2.4)
        .translate(34, -3, 26),
      i % 2 ? s : STONE.weathered,
    );
  }
  for (let i = 0; i < 9; i++) k.column(-52 + i * 7, 34, 2 + 7 * hash2(i, 12), 0.7, s, 0, hash2(i, 13) > 0.35);
};

/** Shepherd's marabout and dry-stone walls on the plateau. */
const dyr: Builder = (k, ground) => {
  k.block(13, 7, 13, 0, 0, STONE.white);
  k.dome(5.6, 0, 7, 0, STONE.white, 16).finial(0, 13, 0, 0.9);
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2;
    if (hash2(i, 5) < 0.18) continue;
    const x = Math.cos(a) * 58;
    const z = Math.sin(a) * 44;
    k.box(8, 2.4, 1.4, x, ground(x, z) - 0.6, z, STONE.weathered, -a + Math.PI / 2);
  }
};

/** Summit ruins and the rock-cut stair that is the only way up Jugurtha's Table. */
const jugurtha: Builder = (k, ground) => {
  k.block(12, 6.5, 12, 30, -20, STONE.white);
  k.dome(5.2, 30, 6.5, -20, STONE.white, 16).finial(30, 12, -20, 0.9);
  k.arcade({ length: 34, height: 9, depth: 2.4, arches: 4, ruin: 1 }, -30, 0, 10, 0.3, STONE.weathered);
  for (let i = 0; i < 14; i++) {
    const x = -90 + 160 * hash2(i, 41);
    const z = 30 + 110 * hash2(i, 42);
    k.box(9, 3 + 3 * hash2(i, 43), 1.6, x, ground(x, z) - 1, z, STONE.weathered, hash2(i, 44) * 3);
  }
  // Stair climbs the face the pilot approaches first (+Z), ending at a gate.
  let edge = 0;
  while (edge < 700 && ground(0, edge) > -12) edge += 4;
  const foot = edge + 105;
  const base = ground(0, foot);
  for (let i = 0; i < 48; i++) {
    const t = i / 47;
    const z = foot + (edge - 12 - foot) * t;
    const y = Math.max(ground(0, z), base + (0 - base) * t);
    k.box(8, 7, 4.4, 0, y - 6.2, z, STONE.weathered);
  }
  k.arcade({ length: 16, height: 13, depth: 4, arches: 1, opening: 0.45 }, 0, 0, edge - 16, 0, STONE.ochre);
};

export const LANDMARK_BUILDERS: Record<LandmarkId, Builder> = {
  basilica,
  kasbah,
  bouMakhlouf,
  baths,
  dyr,
  althiburos,
  jugurtha,
};
