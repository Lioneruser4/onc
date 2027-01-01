import { BLOCK_ID, isLightBlock } from './blocks';
import { decodeChunkDeltas, parseChunkKey, type ChunkDeltaMap } from '../firebase/worldStore';

export const CHUNK_SIZE = 16;
export const CHUNK_HEIGHT = 48;
export const CHUNK_HALF_GRID = 8; // 16 x 16 chunks = 256 x 256 huge flat building world
export const MIN_CHUNK = -CHUNK_HALF_GRID;
export const MAX_CHUNK = CHUNK_HALF_GRID - 1;
export const WORLD_MIN_X = MIN_CHUNK * CHUNK_SIZE;
export const WORLD_MAX_X = (MAX_CHUNK + 1) * CHUNK_SIZE - 1;
export const WORLD_MIN_Z = MIN_CHUNK * CHUNK_SIZE;
export const WORLD_MAX_Z = (MAX_CHUNK + 1) * CHUNK_SIZE - 1;
export const GROUND_Y = 6;

export interface LightSourcePos {
  x: number;
  y: number;
  z: number;
  blockId: number;
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx}_${cz}`;
}

export function localIndex(lx: number, y: number, lz: number): number {
  return (y * CHUNK_SIZE + lz) * CHUNK_SIZE + lx;
}

export function indexToLocal(idx: number): [number, number, number] {
  const lx = idx % CHUNK_SIZE;
  const rem = (idx - lx) / CHUNK_SIZE;
  const lz = rem % CHUNK_SIZE;
  const y = (rem - lz) / CHUNK_SIZE;
  return [lx, y, lz];
}

export function worldToChunk(wx: number, wz: number): [number, number] {
  return [Math.floor(wx / CHUNK_SIZE), Math.floor(wz / CHUNK_SIZE)];
}

export function baseTerrainBlock(_wx: number, wy: number, _wz: number): number {
  if (wy === 0) return BLOCK_ID.BEDROCK;
  if (wy < GROUND_Y - 2) return BLOCK_ID.STONE;
  if (wy < GROUND_Y) return BLOCK_ID.DIRT;
  if (wy === GROUND_Y) return BLOCK_ID.GRASS;
  return BLOCK_ID.AIR;
}

export class VoxelWorldData {
  // Sparse chunk delta maps: only blocks altered by the player are kept & persisted
  readonly deltas = new Map<string, Map<number, number>>();
  // Live flat chunk voxel arrays for instant O(1) meshing & collision
  readonly chunks = new Map<string, Uint8Array>();
  // Cached light sources per chunk for ultra-fast nearest-light pooling
  readonly chunkLights = new Map<string, LightSourcePos[]>();

  isInsideWorld(wx: number, wy: number, wz: number): boolean {
    return (
      wy >= 0 &&
      wy < CHUNK_HEIGHT &&
      wx >= WORLD_MIN_X &&
      wx <= WORLD_MAX_X &&
      wz >= WORLD_MIN_Z &&
      wz <= WORLD_MAX_Z
    );
  }

  getChunkArray(cx: number, cz: number): Uint8Array | null {
    if (cx < MIN_CHUNK || cx > MAX_CHUNK || cz < MIN_CHUNK || cz > MAX_CHUNK) return null;
    const key = chunkKey(cx, cz);
    let arr = this.chunks.get(key);
    if (!arr) {
      arr = new Uint8Array(CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE);
      // Fast flat terrain fill (bedrock + stone + dirt + grass)
      const layerSize = CHUNK_SIZE * CHUNK_SIZE;
      arr.fill(BLOCK_ID.BEDROCK, 0, layerSize);
      arr.fill(BLOCK_ID.STONE, layerSize, (GROUND_Y - 2) * layerSize);
      arr.fill(BLOCK_ID.DIRT, (GROUND_Y - 2) * layerSize, GROUND_Y * layerSize);
      arr.fill(BLOCK_ID.GRASS, GROUND_Y * layerSize, (GROUND_Y + 1) * layerSize);

      // Apply any sparse deltas for this chunk
      const deltaMap = this.deltas.get(key);
      if (deltaMap) {
        const lights: LightSourcePos[] = [];
        deltaMap.forEach((blockId, idx) => {
          if (idx >= 0 && idx < arr!.length) {
            arr![idx] = blockId;
            if (isLightBlock(blockId)) {
              const [lx, y, lz] = indexToLocal(idx);
              lights.push({ x: cx * CHUNK_SIZE + lx + 0.5, y: y + 0.5, z: cz * CHUNK_SIZE + lz + 0.5, blockId });
            }
          }
        });
        if (lights.length > 0) this.chunkLights.set(key, lights);
      }

      this.chunks.set(key, arr);
    }
    return arr;
  }

  getBlock(wx: number, wy: number, wz: number): number {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return BLOCK_ID.AIR;
    if (wx < WORLD_MIN_X || wx > WORLD_MAX_X || wz < WORLD_MIN_Z || wz > WORLD_MAX_Z) return BLOCK_ID.AIR;
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const arr = this.chunks.get(chunkKey(cx, cz));
    if (!arr) {
      return baseTerrainBlock(wx, wy, wz);
    }
    const lx = wx - cx * CHUNK_SIZE;
    const lz = wz - cz * CHUNK_SIZE;
    return arr[localIndex(lx, wy, lz)];
  }

  setBlock(wx: number, wy: number, wz: number, blockId: number): string[] {
    if (!this.isInsideWorld(wx, wy, wz)) return [];
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const key = chunkKey(cx, cz);
    const arr = this.getChunkArray(cx, cz);
    if (!arr) return [];

    const lx = wx - cx * CHUNK_SIZE;
    const lz = wz - cz * CHUNK_SIZE;
    const idx = localIndex(lx, wy, lz);
    const prev = arr[idx];
    if (prev === blockId) return [];

    arr[idx] = blockId;

    // Track delta relative to base terrain
    const base = baseTerrainBlock(wx, wy, wz);
    let deltaMap = this.deltas.get(key);
    if (blockId === base) {
      if (deltaMap) {
        deltaMap.delete(idx);
        if (deltaMap.size === 0) this.deltas.delete(key);
      }
    } else {
      if (!deltaMap) {
        deltaMap = new Map<number, number>();
        this.deltas.set(key, deltaMap);
      }
      deltaMap.set(idx, blockId);
    }

    // Update cached light sources for this chunk
    if (isLightBlock(prev) || isLightBlock(blockId)) {
      this.rebuildChunkLights(key, cx, cz);
    }

    // Return dirty chunk keys (modified chunk + edge neighbor if on chunk border)
    const dirty: string[] = [key];
    if (lx === 0 && cx > MIN_CHUNK) dirty.push(chunkKey(cx - 1, cz));
    if (lx === CHUNK_SIZE - 1 && cx < MAX_CHUNK) dirty.push(chunkKey(cx + 1, cz));
    if (lz === 0 && cz > MIN_CHUNK) dirty.push(chunkKey(cx, cz - 1));
    if (lz === CHUNK_SIZE - 1 && cz < MAX_CHUNK) dirty.push(chunkKey(cx, cz + 1));
    return dirty;
  }

  private rebuildChunkLights(key: string, cx: number, cz: number): void {
    const deltaMap = this.deltas.get(key);
    if (!deltaMap) {
      this.chunkLights.delete(key);
      return;
    }
    const lights: LightSourcePos[] = [];
    deltaMap.forEach((blockId, idx) => {
      if (isLightBlock(blockId)) {
        const [lx, y, lz] = indexToLocal(idx);
        lights.push({ x: cx * CHUNK_SIZE + lx + 0.5, y: y + 0.5, z: cz * CHUNK_SIZE + lz + 0.5, blockId });
      }
    });
    if (lights.length > 0) this.chunkLights.set(key, lights);
    else this.chunkLights.delete(key);
  }

  applySerializedDeltas(map: ChunkDeltaMap): string[] {
    this.deltas.clear();
    this.chunks.clear();
    this.chunkLights.clear();

    const touched: string[] = [];
    for (const [key, encoded] of Object.entries(map)) {
      const coords = parseChunkKey(key);
      if (!coords) continue;
      if (coords.cx < MIN_CHUNK || coords.cx > MAX_CHUNK || coords.cz < MIN_CHUNK || coords.cz > MAX_CHUNK) continue;
      const decoded = decodeChunkDeltas(encoded);
      if (decoded.size > 0) {
        this.deltas.set(key, decoded);
        touched.push(key);
      }
    }
    return touched;
  }

  exportSerializedDeltas(): ChunkDeltaMap {
    const out: ChunkDeltaMap = {};
    this.deltas.forEach((entries, key) => {
      if (entries.size === 0) return;
      const parts: string[] = [];
      entries.forEach((blockId, idx) => {
        parts.push(`${idx}:${blockId}`);
      });
      out[key] = parts.join(',');
    });
    return out;
  }

  getTotalDeltaStats(): { chunkCount: number; blockCount: number } {
    let blockCount = 0;
    this.deltas.forEach((entries) => {
      blockCount += entries.size;
    });
    return { chunkCount: this.deltas.size, blockCount };
  }

  clearAll(): void {
    this.deltas.clear();
    this.chunks.clear();
    this.chunkLights.clear();
  }
}
