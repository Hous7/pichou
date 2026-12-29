import { Vector3, type InstancedBufferAttribute, type InstancedBufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { ParticlePool } from '../src/effects/ParticlePool';

const spawn = (pool: ParticlePool, count: number) => {
  for (let i = 0; i < count; i++) {
    pool.emit({
      position: new Vector3(),
      velocity: new Vector3(),
      life: 1,
      size: [1, 2],
      from: [1, 1, 1, 1],
      to: [0, 0, 0],
    });
  }
};

/** Slots the renderer would upload on its next draw. */
const queued = (pool: ParticlePool): Set<number> => {
  const a = (pool.mesh.geometry as InstancedBufferGeometry).getAttribute('aOrigin') as InstancedBufferAttribute;
  const slots = new Set<number>();
  for (const { start, count } of a.updateRanges) for (let i = start; i < start + count; i += 4) slots.add(i / 4);
  return slots;
};

describe('particle pool', () => {
  it('uploads every particle when several steps run before one draw', () => {
    const pool = new ParticlePool('smoke', 50);
    for (const t of [0.03, 0.06, 0.09]) {
      spawn(pool, 5);
      pool.update(t);
    }
    expect(queued(pool).size).toBe(15);
  });

  it('wraps around the ring without losing slots', () => {
    const pool = new ParticlePool('spark', 10);
    spawn(pool, 8);
    pool.update(0.1);
    spawn(pool, 5);
    pool.update(0.2);
    expect(queued(pool).size).toBe(10);
  });

  it('hides itself once every particle has died', () => {
    const pool = new ParticlePool('fire', 10);
    spawn(pool, 1);
    pool.update(0.5);
    expect(pool.mesh.visible).toBe(true);
    pool.update(1.5);
    expect(pool.mesh.visible).toBe(false);
  });
});
