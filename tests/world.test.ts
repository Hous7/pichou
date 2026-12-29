import { describe, expect, it } from 'vitest';
import { buildChunk, buildChunkIndex, CHUNK_SIZE, LOD_SEGMENTS } from '../src/world/chunkBuilder';
import { terrainHeight } from '../src/world/heightfield';
import { LANDMARK_SITES, siteById } from '../src/world/landmarkSites';
import { valleyCenter } from '../src/world/valley';

describe('height field', () => {
  it('puts the valley floor below its flanks along the route', () => {
    for (let z = 0; z > -7000; z -= 350) {
      const c = valleyCenter(z);
      const flank = (terrainHeight(c - 1700, z) + terrainHeight(c + 1700, z)) / 2;
      expect(flank).toBeGreaterThan(terrainHeight(c, z) + 60);
    }
  });

  it("gives Jugurtha's Table a flat top and steep cliffs", () => {
    const { x, z } = siteById('jugurtha');
    const top = Array.from({ length: 24 }, (_, i) => terrainHeight(x + Math.cos(i) * 230, z + Math.sin(i) * 230));
    expect(Math.max(...top) - Math.min(...top)).toBeLessThan(8);
    for (let a = 0; a < 6; a++) {
      let steepest = 0;
      for (let r = 300; r < 650; r += 5) {
        const at = (d: number) => terrainHeight(x + Math.cos(a) * d, z + Math.sin(a) * d);
        steepest = Math.max(steepest, Math.abs(at(r) - at(r + 5)) / 5);
      }
      expect(steepest).toBeGreaterThan(1.7);
    }
  });

  it('levels the ground under every built landmark', () => {
    for (const s of LANDMARK_SITES.filter((l) => l.pad > 0)) {
      const c = terrainHeight(s.x, s.z);
      for (let i = 0; i < 8; i++) {
        const h = terrainHeight(s.x + Math.cos(i) * s.pad * 0.8, s.z + Math.sin(i) * s.pad * 0.8);
        expect(Math.abs(h - c)).toBeLessThan(1.5);
      }
    }
  });
});

describe('chunks', () => {
  it('share identical heights and normals along a border', () => {
    const lod = 1;
    const n = LOD_SEGMENTS[lod];
    const a = buildChunk({ cx: 0, cz: -2, lod, props: false });
    const b = buildChunk({ cx: 1, cz: -2, lod, props: false });
    for (let j = 0; j <= n; j++) {
      const right = (j * (n + 1) + n) * 3;
      const left = j * (n + 1) * 3;
      expect(a.positions[right + 1]).toBeCloseTo(b.positions[left + 1], 3);
      expect(a.normals[right + 1]).toBeCloseTo(b.normals[left + 1], 3);
    }
  });

  it('index only vertices that exist', () => {
    const { positions } = buildChunk({ cx: 3, cz: 3, lod: 2, props: false });
    expect(Math.max(...buildChunkIndex(LOD_SEGMENTS[2]))).toBe(positions.length / 3 - 1);
  });

  it('fill the old city with houses and the farmland with olives', () => {
    const k = siteById('kasbah');
    let houses = 0;
    let trees = 0;
    for (let i = -1; i <= 1; i++) {
      const c = buildChunk({
        cx: Math.floor(k.x / CHUNK_SIZE) + i,
        cz: Math.floor(k.z / CHUNK_SIZE),
        lod: 2,
        props: true,
      });
      houses += c.houses.length / 8;
      trees += c.trees.length / 5;
    }
    expect(houses).toBeGreaterThan(400);
    expect(trees).toBeGreaterThan(50);
  });

  it('contain both sunlit and shaded ground', () => {
    const c = buildChunk({ cx: -3, cz: -4, lod: 2, props: false });
    const sun = c.land.filter((_, i) => i % 4 === 3);
    expect(Math.max(...sun)).toBeGreaterThan(0.95);
    expect(Math.min(...sun)).toBeLessThan(0.05);
  });
});
