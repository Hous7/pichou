import * as THREE from 'three';
import { buildChunkIndex, CHUNK_SIZE, LOD_SEGMENTS, type ChunkData, type ChunkRequest } from './chunkBuilder';
import { ChunkSource } from './ChunkSource';
import { PropFactory } from './props';
import { createTerrainMaterial } from './terrainMaterial';

export interface TerrainOptions {
  /** Detail bands from the inside out. Radii are in chunks. */
  bands: readonly { radius: number; lod: number }[];
  propRadius: number;
  createWorker?: () => Worker;
}

const FLIGHT_OPTIONS: TerrainOptions = {
  bands: [
    { radius: 1.7, lod: 0 },
    { radius: 4.2, lod: 1 },
    { radius: 10.5, lod: 2 },
  ],
  propRadius: 3.6,
};
/** Extra chunks kept past the outer band so turning around does not thrash. */
const UNLOAD_MARGIN = 1.5;
/** The loaded disc is pushed this many chunks ahead of the aircraft. */
const LEAD_CHUNKS = 2.2;

interface Chunk {
  cx: number;
  cz: number;
  lod: number;
  props: boolean;
  mesh?: THREE.Mesh;
  scatter: THREE.InstancedMesh[];
  /** Detail level currently being built, if any. */
  pending?: { lod: number; props: boolean };
}

const keyOf = (cx: number, cz: number): string => `${cx},${cz}`;

/** Streams chunked terrain around a point that leads the aircraft. */
export class TerrainSystem {
  readonly group = new THREE.Group();
  private readonly chunks = new Map<string, Chunk>();
  private readonly material = createTerrainMaterial();
  private readonly indices = LOD_SEGMENTS.map((n) => new THREE.BufferAttribute(buildChunkIndex(n), 1));
  private readonly props = new PropFactory();
  private readonly source: ChunkSource;
  private queue: ChunkRequest[] = [];
  private lastPlan = { x: Infinity, z: Infinity };

  constructor(private readonly options: TerrainOptions = FLIGHT_OPTIONS) {
    this.source = new ChunkSource((data) => this.receive(data), options.createWorker);
  }

  get loadedChunks(): number {
    let n = 0;
    for (const c of this.chunks.values()) if (c.mesh) n++;
    return n;
  }

  get pendingChunks(): number {
    return this.queue.length;
  }

  /** Fraction of chunks within `radius` metres that have a mesh. */
  readiness(position: THREE.Vector3, radius: number): number {
    const r = Math.ceil(radius / CHUNK_SIZE);
    const cx = Math.floor(position.x / CHUNK_SIZE);
    const cz = Math.floor(position.z / CHUNK_SIZE);
    let ready = 0;
    let total = 0;
    for (let i = -r; i <= r; i++) {
      for (let j = -r; j <= r; j++) {
        if (i * i + j * j > r * r) continue;
        total++;
        if (this.chunks.get(keyOf(cx + i, cz + j))?.mesh) ready++;
      }
    }
    return ready / total;
  }

  update(position: THREE.Vector3, forward: THREE.Vector3): void {
    const flat = Math.hypot(forward.x, forward.z) || 1;
    const x = position.x / CHUNK_SIZE + (forward.x / flat) * LEAD_CHUNKS;
    const z = position.z / CHUNK_SIZE + (forward.z / flat) * LEAD_CHUNKS;
    // Replan only after the focus has moved a fair part of a chunk.
    if (Math.hypot(x - this.lastPlan.x, z - this.lastPlan.z) > 0.25) {
      this.lastPlan = { x, z };
      this.plan(x, z, position.x / CHUNK_SIZE, position.z / CHUNK_SIZE);
    }
    this.source.pump(() => this.nextJob());
  }

  private plan(focusX: number, focusZ: number, craftX: number, craftZ: number): void {
    const { bands, propRadius } = this.options;
    const last = bands[bands.length - 1];
    const outer = last.radius;
    const jobs: { job: ChunkRequest; priority: number }[] = [];

    for (let cx = Math.floor(focusX - outer); cx <= focusX + outer; cx++) {
      for (let cz = Math.floor(focusZ - outer); cz <= focusZ + outer; cz++) {
        const ahead = Math.hypot(cx + 0.5 - focusX, cz + 0.5 - focusZ);
        if (ahead > outer) continue;
        // Detail follows whichever is closer: the aircraft or the point it is heading for.
        const near = Math.min(Math.hypot(cx + 0.5 - craftX, cz + 0.5 - craftZ), ahead + 0.6);
        const key = keyOf(cx, cz);
        let chunk = this.chunks.get(key);
        if (!chunk) {
          chunk = { cx, cz, lod: -1, props: false, scatter: [] };
          this.chunks.set(key, chunk);
        }
        const wanted = (bands.find((b) => near <= b.radius) ?? last).lod;
        const props = near <= propRadius;
        const have = chunk.pending ?? chunk;
        if (have.lod !== wanted || have.props !== props) {
          // Missing ground beats refining ground that is already there.
          jobs.push({ job: { cx, cz, lod: wanted, props }, priority: near + (chunk.mesh ? 6 : 0) });
        }
      }
    }

    for (const [key, c] of this.chunks) {
      if (Math.hypot(c.cx + 0.5 - focusX, c.cz + 0.5 - focusZ) > outer + UNLOAD_MARGIN) {
        this.release(c);
        this.chunks.delete(key);
      }
    }
    this.queue = jobs.sort((a, b) => b.priority - a.priority).map((j) => j.job);
  }

  private nextJob(): ChunkRequest | undefined {
    for (;;) {
      const job = this.queue.pop();
      if (!job) return undefined;
      const chunk = this.chunks.get(keyOf(job.cx, job.cz));
      if (!chunk) continue;
      chunk.pending = { lod: job.lod, props: job.props };
      return job;
    }
  }

  private receive(data: ChunkData): void {
    const chunk = this.chunks.get(keyOf(data.cx, data.cz));
    // Drop results for chunks that unloaded, or were asked for again at another LOD.
    if (!chunk?.pending || chunk.pending.lod !== data.lod || chunk.pending.props !== data.props) return;
    this.release(chunk);
    chunk.pending = undefined;
    chunk.lod = data.lod;
    chunk.props = data.props;

    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(this.indices[data.lod]);
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geometry.setAttribute('land', new THREE.BufferAttribute(data.land, 4));
    const half = CHUNK_SIZE / 2;
    const midY = (data.minY + data.maxY) / 2;
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(half, midY, half),
      Math.hypot(half, half, (data.maxY - data.minY) / 2),
    );

    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    chunk.mesh = mesh;
    chunk.scatter = data.props ? this.props.create(data) : [];
    for (const object of [mesh, ...chunk.scatter]) {
      object.position.set(data.cx * CHUNK_SIZE, 0, data.cz * CHUNK_SIZE);
      object.matrixAutoUpdate = false;
      object.updateMatrix();
      this.group.add(object);
    }
  }

  private release(chunk: Chunk): void {
    if (chunk.mesh) {
      this.group.remove(chunk.mesh);
      // The index is shared between chunks, so detach it before disposing.
      chunk.mesh.geometry.setIndex(null);
      chunk.mesh.geometry.dispose();
      chunk.mesh = undefined;
    }
    for (const s of chunk.scatter) {
      this.group.remove(s);
      s.dispose();
    }
    chunk.scatter = [];
  }

  dispose(): void {
    this.source.dispose();
    for (const c of this.chunks.values()) this.release(c);
    this.chunks.clear();
    this.material.dispose();
  }
}
