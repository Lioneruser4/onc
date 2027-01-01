import { BLOCK_ID, isLightBlock } from './blocks';
import { decodeChunkDeltas, parseChunkKey, type ChunkDeltaMap } from '../firebase/worldStore';

export const CHUNK_SIZE = 16;
export const CHUNK_HEIGHT = 96; // Bigger underground + tall dramatic Minecraft mountains!
export const CHUNK_HALF_GRID = 96; // 192 x 192 chunks = HUGE 3072 x 3072 world! (only nearby chunks are built)
export const MIN_CHUNK = -CHUNK_HALF_GRID;
export const MAX_CHUNK = CHUNK_HALF_GRID - 1;
export const WORLD_MIN_X = MIN_CHUNK * CHUNK_SIZE;
export const WORLD_MAX_X = (MAX_CHUNK + 1) * CHUNK_SIZE - 1;
export const WORLD_MIN_Z = MIN_CHUNK * CHUNK_SIZE;
export const WORLD_MAX_Z = (MAX_CHUNK + 1) * CHUNK_SIZE - 1;
export const GROUND_Y = 22;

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

// Fast deterministic hash & smooth 2D noise (0 Firebase bytes for entire terrain!)
function hash2(x: number, z: number, seed = 1337): number {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function hash3(x: number, y: number, z: number, seed = 2027): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(seed, 1442695041);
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

// Flat friendly spawn meadow + TALL dramatic Minecraft mountains for mining!
export function getTerrainHeight(wx: number, wz: number): number {
  const distFromSpawn = Math.hypot(wx, wz);
  const spawnBlend = Math.min(1, Math.max(0, (distFromSpawn - 14) / 22));

  const rolling = (fbm(wx * 0.025, wz * 0.025) - 0.44) * 18;
  // Much taller mountain peaks (up to y ~ 74!)
  const mNoise = smoothNoise(wx * 0.014, wz * 0.014, 919);
  const ridge = Math.max(0, mNoise - 0.48) * 2.4;
  const mountain = ridge * ridge * 38;

  const h = GROUND_Y + (rolling + mountain) * spawnBlend;
  return Math.max(12, Math.min(CHUNK_HEIGHT - 16, Math.round(h)));
}

function getTreeHeightAt(wx: number, wz: number): number {
  if (Math.hypot(wx, wz) < 12) return 0;
  if ((((wx % 7) + 7) % 7) !== 3 || (((wz % 7) + 7) % 7) !== 3) return 0;
  const r = hash2(wx, wz, 771);
  if (r < 0.62) return 0;
  const h = getTerrainHeight(wx, wz);
  if (h > 36) return 0;
  return 4 + Math.floor(hash2(wx, wz, 887) * 3);
}

// Deterministic random silver/gold ore veins underground & inside cliffs
function pickStoneOrOre(wx: number, wy: number, wz: number, h: number): number {
  if (wy <= 1) return BLOCK_ID.STONE;
  const underground = wy <= h - 5;
  const exposedMountain = h >= 34 && wy >= 20;
  if (!underground && !exposedMountain) return BLOCK_ID.STONE;

  // Vein clusters: same hash for a 2x2x2 cell so ores appear in small random pockets
  const cellR = hash3(Math.floor(wx / 2), Math.floor(wy / 2), Math.floor(wz / 2), 613);
  const r = hash3(wx, wy, wz, 613);
  // Gold: random deep underground pockets (and rare high cliffs)
  if (cellR > 0.90 && r > 0.32 && (wy <= 14 || (h >= 44 && wy >= 30))) return BLOCK_ID.ORE_GOLD;
  // Silver: random underground pockets at any depth below the surface
  if (cellR > 0.78 && cellR <= 0.90 && r > 0.4) return BLOCK_ID.ORE_SILVER;
  if (underground && r > 0.985) return BLOCK_ID.ORE_SILVER;
  return BLOCK_ID.STONE;
}

export function baseTerrainBlock(wx: number, wy: number, wz: number): number {
  if (wy === 0) return BLOCK_ID.BEDROCK;
  const h = getTerrainHeight(wx, wz);
  if (wy < h - 4) return pickStoneOrOre(wx, wy, wz, h);
  if (wy < h) return h >= 38 ? pickStoneOrOre(wx, wy, wz, h) : BLOCK_ID.DIRT;
  if (wy === h) return h >= 39 ? pickStoneOrOre(wx, wy, wz, h) : BLOCK_ID.GRASS;
  return BLOCK_ID.AIR;
}

export class VoxelWorldData {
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

      // 1. Deep underground + rolling hills + TALL ore-rich mountains
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const wz = baseWZ + lz;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const wx = baseWX + lx;
          const h = getTerrainHeight(wx, wz);
          const colOffset = lz * CHUNK_SIZE + lx;
          arr[colOffset] = BLOCK_ID.BEDROCK;
          const stoneTop = h >= 38 ? h : h - 4;
          for (let y = 1; y <= h; y++) {
            const idx = y * CHUNK_SIZE * CHUNK_SIZE + colOffset;
            if (y <= stoneTop) arr[idx] = pickStoneOrOre(wx, y, wz, h);
            else if (y < h) arr[idx] = BLOCK_ID.DIRT;
            else arr[idx] = h >= 39 ? pickStoneOrOre(wx, y, wz, h) : BLOCK_ID.GRASS;
          }
        }
      }

      // 2. Oak trees + juicy hanging fruits (+20 HP)
      for (let dz = -2; dz <= CHUNK_SIZE + 1; dz++) {
        const twz = baseWZ + dz;
        for (let dx = -2; dx <= CHUNK_SIZE + 1; dx++) {
          const twx = baseWX + dx;
          const treeH = getTreeHeightAt(twx, twz);
          if (treeH <= 0) continue;
          const groundY = getTerrainHeight(twx, twz);
          if (groundY >= 39) continue;

          if (dx >= 0 && dx < CHUNK_SIZE && dz >= 0 && dz < CHUNK_SIZE) {
            for (let ty = 1; ty <= treeH; ty++) {
              const y = groundY + ty;
              if (y >= CHUNK_HEIGHT - 1) continue;
              arr[localIndex(dx, y, dz)] = BLOCK_ID.OAK_LOG;
            }
          }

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
                if (radius === 2 && Math.abs(ox) === 2 && Math.abs(oz) === 2 && (Math.abs(ly) !== 2 || hash2(twx + ox, twz + oz, y) > 0.4)) {
                  continue;
                }
                const idx = localIndex(lx, y, lz);
                if (arr[idx] === BLOCK_ID.AIR) arr[idx] = BLOCK_ID.LEAVES;

                if (ly === -2 && (Math.abs(ox) >= 1 || Math.abs(oz) >= 1) && y - 1 >= 1) {
                  const fruitRoll = hash2(twx + ox * 3, twz + oz * 5, y + 99);
                  // Apples are rare: only a few trees carry fruit
                  if (fruitRoll > 0.94) {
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
