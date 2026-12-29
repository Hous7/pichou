import { buildChunk, chunkTransferables, type ChunkRequest } from '../world/chunkBuilder';
import { installGroundModifier, installKeepOut } from '../world/heightfield';
import { carveGround, nearCircuit } from './circuit';

installGroundModifier(carveGround);
installKeepOut(nearCircuit);

self.onmessage = (e: MessageEvent<ChunkRequest>) => {
  const data = buildChunk(e.data);
  self.postMessage(data, { transfer: chunkTransferables(data) });
};
