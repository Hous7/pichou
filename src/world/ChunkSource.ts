import { buildChunk, type ChunkData, type ChunkRequest } from './chunkBuilder';

/**
 * Runs chunk jobs on a small worker pool. If workers cannot start (strict CSP,
 * old browser) it builds one chunk per pump on the main thread instead.
 */
export class ChunkSource {
  private idle: Worker[] = [];
  private busy = 0;
  private readonly active = new Map<Worker, ChunkRequest>();
  private readonly retries: ChunkRequest[] = [];
  private fallback = false;

  constructor(
    private readonly onReady: (data: ChunkData) => void,
    private readonly createWorker: () => Worker = () =>
      new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' }),
  ) {
    const count = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));
    try {
      for (let i = 0; i < count; i++) this.idle.push(this.spawn());
    } catch {
      this.fallback = true;
    }
  }

  private spawn(): Worker {
    const worker = this.createWorker();
    worker.onmessage = (e: MessageEvent<ChunkData>) => {
      this.active.delete(worker);
      this.busy--;
      this.idle.push(worker);
      this.onReady(e.data);
    };
    worker.onerror = () => {
      this.fallback = true;
      const lost = this.active.get(worker);
      if (lost) {
        this.retries.push(lost);
        this.active.delete(worker);
        this.busy--;
      }
      this.idle = this.idle.filter((w) => w !== worker);
      worker.terminate();
    };
    return worker;
  }

  /** Feeds free workers from `next`, which returns jobs in priority order. */
  pump(next: () => ChunkRequest | undefined): void {
    const take = () => this.retries.pop() ?? next();
    while (this.idle.length) {
      const job = take();
      if (!job) return;
      const worker = this.idle.pop()!;
      this.active.set(worker, job);
      this.busy++;
      worker.postMessage(job);
    }
    if (this.fallback && this.busy === 0) {
      const job = take();
      if (job) this.onReady(buildChunk(job));
    }
  }

  dispose(): void {
    for (const w of [...this.idle, ...this.active.keys()]) w.terminate();
  }
}
