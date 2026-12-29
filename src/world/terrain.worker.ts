import { buildChunk, chunkTransferables, type ChunkRequest } from './chunkBuilder';

self.onmessage = (e: MessageEvent<ChunkRequest>) => {
  const data = buildChunk(e.data);
  self.postMessage(data, { transfer: chunkTransferables(data) });
};
