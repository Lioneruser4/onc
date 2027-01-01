import { BLOCK_ID, isLightBlock } from './blocks';
import { decodeChunkDeltas, parseChunkKey, type ChunkDeltaMap } from '../firebase/worldStore';

export const CHUNK_SIZE = 16;
export const CHUNK_HEIGHT = 80; // Deep underground + tall Minecraft mountains!
export const CHUNK_HALF_GRID = 8; // 16 x 16 chunks = 256 x 256 huge world
export const MIN_CHUNK = -CHUNK_HALF_GRID;
export const MAX_CHUNK = CHUNK_HALF_GRID - 1;
export const WORLD_MIN_X = MIN_CHUNK * CHUNK_SIZE;
export const WORLD_MAX_X = (MAX_CHUNK + 1) * CHUNK_SIZE - 1;
export const WORLD_MIN_Z = MIN_CHUNK * CHUNK_SIZE;
export const WORLD_MAX_Z = (MAX_CHUNK + 1) * CHUNK_SIZE - 1;
export const GROUND_Y = 22; // Deep 22-block underground beneath meadows!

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

// Deterministic fast hash & smooth 2D value noise (zero Firebase storage for entire terrain!)
function hash2(x: number, z: number, seed = 1337): number {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number): number {
  let value = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < 3; i++) {
    value += smoothNoise(x * freq, z * freq, 409 + i * 97) * amp;
    norm += amp;
    amp *= 0.48;
    freq *= 2.05;
  }
  return value / norm;
}

// Deterministic terrain height with flat starter meadow near (0,0) and tall dramatic mountains further out
export function getTerrainHeight(wx: number, wz: number): number {
  const distFromSpawn = Math.hypot(wx, wz);
  // Keep a friendly gently-flat meadow around spawn for starter houses
  const spawnBlend = Math.min(1, Math.max(0, (distFromSpawn - 14) / 22));

  const rolling = (fbm(wx * 0.028, wz * 0.028) - 0.45) * 14;
  // Dramatic mountain ridges
  const mNoise = smoothNoise(wx * 0.015, wz * 0.015, 919);
  const ridge = Math.max(0, mNoise - 0.56) * 2.25;
  const mountain = ridge * ridge * 26;

  const h = GROUND_Y + (rolling + mountain) * spawnBlend;
  return Math.max(12, Math.min(CHUNK_HEIGHT - 16, Math.round(h)));
}

// Deterministic tree placement on flat grass spots away from spawn
function getTreeHeightAt(wx: number, wz: number): number {
  if (Math.hypot(wx, wz) < 12) return 0;
  // Grid-spaced candidate spots so trees never crowd together
  if ((((wx % 7) + 7) % 7) !== 3 || (((wz % 7) + 7) % 7) !== 3) return 0;
  const r = hash2(wx, wz, 771);
  if (r < 0.62) return 0;
  const h = getTerrainHeight(wx, wz);
  // Avoid rocky mountain peaks above y=34
  if (h > 34) return 0;
  return 4 + Math.floor(hash2(wx, wz, 887) * 3); // height 4..6
}

export function baseTerrainBlock(wx: number, wy: number, wz: number): number {
  if (wy === 0) return BLOCK_ID.BEDROCK;
  const h = getTerrainHeight(wx, wz);
  if (wy < h - 4) return BLOCK_ID.STONE;
  if (wy < h) return h >= 37 ? BLOCK_ID.STONE : BLOCK_ID.DIRT;
  if (wy === h) return h >= 38 ? BLOCK_ID.STONE : BLOCK_ID.GRASS;
  return BLOCK_ID.AIR;
}

export class VoxelWorldData {
  // Sparse chunk delta maps: only blocks altered by players are persisted in Firebase!
  readonly deltas = new Map<string, Map<number, number>>();
  readonly chunks = new Map<string, Uint8Array>();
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
      const baseWX = cx * CHUNK_SIZE;
      const baseWZ = cz * CHUNK_SIZE;

      // 1. Fill deep underground + rolling hills + tall mountains
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const wz = baseWZ + lz;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const wx = baseWX + lx;
          const h = getTerrainHeight(wx, wz);
          const colOffset = lz * CHUNK_SIZE + lx;
          arr[colOffset] = BLOCK_ID.BEDROCK;
          const stoneTop = h >= 37 ? h : h - 4;
          for (let y = 1; y <= h; y++) {
            const idx = y * CHUNK_SIZE * CHUNK_SIZE + colOffset;
            if (y <= stoneTop) arr[idx] = BLOCK_ID.STONE;
            else if (y < h) arr[idx] = BLOCK_ID.DIRT;
            else arr[idx] = h >= 38 ? BLOCK_ID.STONE : BLOCK_ID.GRASS;
          }
        }
      }

      // 2. Place natural Minecraft oak trees (including canopies crossing nearby chunk borders)
      for (let dz = -2; dz <= CHUNK_SIZE + 1; dz++) {
        const twz = baseWZ + dz;
        for (let dx = -2; dx <= CHUNK_SIZE + 1; dx++) {
          const twx = baseWX + dx;
          const treeH = getTreeHeightAt(twx, twz);
          if (treeH <= 0) continue;
          const groundY = getTerrainHeight(twx, twz);
          if (groundY >= 38) continue;

          // Trunk
          if (dx >= 0 && dx < CHUNK_SIZE && dz >= 0 && dz < CHUNK_SIZE) {
            for (let ty = 1; ty <= treeH; ty++) {
              const y = groundY + ty;
              if (y >= CHUNK_HEIGHT - 1) continue;
              arr[localIndex(dx, y, dz)] = BLOCK_ID.OAK_LOG;
            }
          }

          // Layered blocky canopy
          const topY = groundY + treeH;
          for (let ly = -2; ly <= 1; ly++) {
            const radius = ly <= -1 ? 2 : 1;
            const y = topY + ly;
            if (y < 1 || y >= CHUNK_HEIGHT) continue;
            for (let oz = -radius; oz <= radius; oz++) {
              const lz = dz + oz;
              if (lz < 0 || lz >= CHUNK_SIZE) continue;
              for (let ox = -radius; ox <= radius; ox++) {
                const lx = dx + ox;
                if (lx < 0 || lx >= CHUNK_SIZE) continue;
                // Trim outer corners slightly for authentic Minecraft tree shape
                if (radius === 2 && Math.abs(ox) === 2 && Math.abs(oz) === 2 && (Math.abs(ly) !== 2 || hash2(twx + ox, twz + oz, y) > 0.4)) {
                  continue;
                }
                const idx = localIndex(lx, y, lz);
                if (arr[idx] === BLOCK_ID.AIR) arr[idx] = BLOCK_ID.LEAVES;

                // Spawn abundant random hanging fruits underneath outer canopy layer
                if (ly === -2 && (Math.abs(ox) >= 1 || Math.abs(oz) >= 1) && y - 1 >= 1) {
                  const fruitRoll = hash2(twx + ox * 3, twz + oz * 5, y + 99);
                  if (fruitRoll > 0.62) {
                    const belowIdx = localIndex(lx, y - 1, lz);
                    if (arr[belowIdx] === BLOCK_ID.AIR) arr[belowIdx] = BLOCK_ID.FRUIT;
                  }
                }
              }
            }
          }
        }
      }

      // 3. Apply sparse player deltas on top of natural terrain & trees
      const deltaMap = this.deltas.get(key);
      if (deltaMap) {
        const lights: LightSourcePos[] = [];
        deltaMap.forEach((blockId, idx) => {
          if (idx >= 0 && idx < arr!.length) {
            arr![idx] = blockId;
            if (isLightBlock(blockId)) {
              const [lx, y, lz] = indexToLocal(idx);
              lights.push({ x: baseWX + lx + 0.5, y: y + 0.5, z: baseWZ + lz + 0.5, blockId });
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
    if (!arr) return baseTerrainBlock(wx, wy, wz);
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

    const base = baseTerrainBlock(wx, wy, wz);
    let deltaMap = this.deltas.get(key);
    if (blockId === base && base !== BLOCK_ID.AIR) {
      if (deltaMap) {
        deltaMap.delete(idx);
        if (deltaMap.size === 0) this.deltas.delete(key);
      }
    } else if (blockId === BLOCK_ID.AIR && base === BLOCK_ID.AIR) {
      // Check if we broke a deterministic tree leaf/log/fruit so it stays broken cleanly
      if (prev === BLOCK_ID.OAK_LOG || prev === BLOCK_ID.LEAVES || prev === BLOCK_ID.FRUIT) {
        if (!deltaMap) {
          deltaMap = new Map<number, number>();
          this.deltas.set(key, deltaMap);
        }
        deltaMap.set(idx, BLOCK_ID.AIR);
      } else if (deltaMap) {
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

    if (isLightBlock(prev) || isLightBlock(blockId)) {
      this.rebuildChunkLights(key, cx, cz);
    }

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
