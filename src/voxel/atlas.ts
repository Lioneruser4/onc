import * as THREE from 'three';
import { BLOCK_ID, BLOCKS, TILE, type BlockId } from './blocks';

export const ATLAS_GRID = 8;
export const TILE_PX = 16;
export const ATLAS_PX = ATLAS_GRID * TILE_PX;

function hash2d(x: number, y: number, seed: number): number {
  let n = x * 374761393 + y * 668265263 + seed * 1442695041;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function hexToRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function putPx(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a = 1,
): void {
  ctx.fillStyle = a < 1 ? `rgba(${clampByte(r)},${clampByte(g)},${clampByte(b)},${a})` : `rgb(${clampByte(r)},${clampByte(g)},${clampByte(b)})`;
  ctx.fillRect(ox + x, oy + y, 1, 1);
}

function tileOrigin(tileIndex: number): [number, number] {
  return [(tileIndex % ATLAS_GRID) * TILE_PX, Math.floor(tileIndex / ATLAS_GRID) * TILE_PX];
}

function fillNoisy(
  ctx: CanvasRenderingContext2D,
  tileIndex: number,
  baseHex: number,
  variance: number,
  seed: number,
): void {
  const [ox, oy] = tileOrigin(tileIndex);
  const [br, bg, bb] = hexToRgb(baseHex);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const n = (hash2d(x, y, seed) - 0.5) * 2 * variance;
      putPx(ctx, ox, oy, x, y, br + n, bg + n, bb + n);
    }
  }
}

function fillPlanks(
  ctx: CanvasRenderingContext2D,
  tileIndex: number,
  baseHex: number,
  darkHex: number,
  seed: number,
): void {
  const [ox, oy] = tileOrigin(tileIndex);
  const [br, bg, bb] = hexToRgb(baseHex);
  const [dr, dg, db] = hexToRgb(darkHex);
  for (let y = 0; y < 16; y++) {
    const row = Math.floor(y / 4);
    const seamY = y % 4 === 0;
    const jointX = row % 2 === 0 ? 7 : 13;
    for (let x = 0; x < 16; x++) {
      const seamX = x === jointX;
      if (seamY || seamX) {
        putPx(ctx, ox, oy, x, y, dr, dg, db);
      } else {
        const grain = (hash2d(x >> 1, y, seed) - 0.5) * 18;
        const rowShift = (hash2d(row, 3, seed + 17) - 0.5) * 14;
        const highlight = y % 4 === 1 ? 10 : 0;
        putPx(ctx, ox, oy, x, y, br + grain + rowShift + highlight, bg + grain + rowShift + highlight, bb + grain + rowShift + highlight);
      }
    }
  }
}

function drawAtlas(canvas: HTMLCanvasElement): void {
  canvas.width = ATLAS_PX;
  canvas.height = ATLAS_PX;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, ATLAS_PX, ATLAS_PX);

  // Grass Top
  fillNoisy(ctx, TILE.GRASS_TOP, 0x5ea83c, 22, 1);

  // Grass Side
  {
    const [ox, oy] = tileOrigin(TILE.GRASS_SIDE);
    const [dr, dg, db] = hexToRgb(0x866043);
    const [gr, gg, gb] = hexToRgb(0x5ea83c);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const overhang = 3 + Math.floor(hash2d(x, 0, 5) * 3);
        const n = (hash2d(x, y, 2) - 0.5) * 24;
        if (y < overhang) {
          const edge = y === overhang - 1 ? -18 : 0;
          putPx(ctx, ox, oy, x, y, gr + n * 0.7 + edge, gg + n * 0.7 + edge, gb + n * 0.7 + edge);
        } else {
          putPx(ctx, ox, oy, x, y, dr + n, dg + n, db + n);
        }
      }
    }
  }

  // Dirt
  fillNoisy(ctx, TILE.DIRT, 0x866043, 24, 3);

  // Stone
  {
    const [ox, oy] = tileOrigin(TILE.STONE);
    const [sr, sg, sb] = hexToRgb(0x8c8f94);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = (hash2d(x, y, 7) - 0.5) * 26;
        const streak = (hash2d(x >> 2, y, 13) - 0.5) * 14;
        putPx(ctx, ox, oy, x, y, sr + n + streak, sg + n + streak, sb + n + streak);
      }
    }
  }

  // Cobblestone
  {
    const [ox, oy] = tileOrigin(TILE.COBBLESTONE);
    fillNoisy(ctx, TILE.COBBLESTONE, 0x5c5f63, 12, 11);
    const stones: Array<[number, number, number, number, number]> = [
      [1, 1, 6, 4, 0x939599],
      [8, 1, 7, 4, 0x818387],
      [1, 6, 4, 4, 0x7d7f84],
      [6, 6, 5, 4, 0x989a9e],
      [12, 6, 3, 4, 0x83858a],
      [1, 11, 7, 4, 0x8a8c90],
      [9, 11, 6, 4, 0x96989c],
    ];
    for (const [sx, sy, sw, sh, col] of stones) {
      const [cr, cg, cb] = hexToRgb(col);
      for (let y = sy; y < sy + sh; y++) {
        for (let x = sx; x < sx + sw; x++) {
          const n = (hash2d(x, y, 19) - 0.5) * 16;
          const rim = y === sy || x === sx ? 12 : y === sy + sh - 1 ? -14 : 0;
          putPx(ctx, ox, oy, x, y, cr + n + rim, cg + n + rim, cb + n + rim);
        }
      }
    }
  }

  // Planks
  fillPlanks(ctx, TILE.OAK_PLANKS, 0xb88f57, 0x7a5b32, 21);
  fillPlanks(ctx, TILE.SPRUCE_PLANKS, 0x7d5734, 0x4d331d, 22);
  fillPlanks(ctx, TILE.DARK_OAK_PLANKS, 0x4a311c, 0x2a1a0d, 23);

  // Oak Log Top & Side
  {
    const [ox, oy] = tileOrigin(TILE.OAK_LOG_TOP);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        const n = (hash2d(x, y, 31) - 0.5) * 14;
        if (d > 6.5) {
          putPx(ctx, ox, oy, x, y, 0x5d + n, 0x46 + n, 0x2c + n);
        } else {
          const ring = Math.round(d) % 2 === 0 ? 12 : -8;
          putPx(ctx, ox, oy, x, y, 0xb7 + ring + n, 0x91 + ring + n, 0x5d + ring + n);
        }
      }
    }
  }
  {
    const [ox, oy] = tileOrigin(TILE.OAK_LOG_SIDE);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const bark = (hash2d(x, y >> 1, 33) - 0.5) * 28;
        const groove = x % 3 === 0 ? -12 : 0;
        putPx(ctx, ox, oy, x, y, 0x6a + bark + groove, 0x50 + bark * 0.8 + groove, 0x32 + bark * 0.6 + groove);
      }
    }
  }

  // Bricks
  {
    const [ox, oy] = tileOrigin(TILE.BRICKS);
    fillNoisy(ctx, TILE.BRICKS, 0xcac3ba, 8, 41); // mortar
    for (let row = 0; row < 4; row++) {
      const y0 = row * 4;
      const offset = row % 2 === 0 ? 0 : 4;
      for (let y = y0; y < y0 + 3; y++) {
        for (let x = 0; x < 16; x++) {
          const bx = (x + offset) % 8;
          if (bx === 7) continue;
          const n = (hash2d(x, y, 42) - 0.5) * 24;
          const brickShift = (hash2d(Math.floor((x + offset) / 8), row, 43) - 0.5) * 18;
          putPx(ctx, ox, oy, x, y, 0xa2 + n + brickShift, 0x4b + n * 0.6 + brickShift * 0.5, 0x3c + n * 0.5);
        }
      }
    }
  }

  // Sandstone Top & Side
  fillNoisy(ctx, TILE.SANDSTONE_TOP, 0xd8c99d, 14, 51);
  {
    const [ox, oy] = tileOrigin(TILE.SANDSTONE_SIDE);
    for (let y = 0; y < 16; y++) {
      const band = y < 3 ? 8 : y === 3 || y === 11 ? -16 : y % 4 === 0 ? -8 : 0;
      for (let x = 0; x < 16; x++) {
        const n = (hash2d(x, y, 52) - 0.5) * 14;
        putPx(ctx, ox, oy, x, y, 0xd8 + band + n, 0xc8 + band + n, 0x9b + band + n);
      }
    }
  }

  // Concrete blocks
  fillNoisy(ctx, TILE.WHITE_CONCRETE, 0xe7eaed, 5, 61);
  fillNoisy(ctx, TILE.GRAY_CONCRETE, 0x5c646d, 7, 62);
  fillNoisy(ctx, TILE.BLACK_CONCRETE, 0x262a30, 6, 63);

  // Quartz (clean architectural border)
  {
    const [ox, oy] = tileOrigin(TILE.QUARTZ);
    fillNoisy(ctx, TILE.QUARTZ, 0xf2ede4, 5, 64);
    for (let i = 0; i < 16; i++) {
      putPx(ctx, ox, oy, i, 0, 224, 217, 206);
      putPx(ctx, ox, oy, i, 15, 212, 205, 194);
      putPx(ctx, ox, oy, 0, i, 224, 217, 206);
      putPx(ctx, ox, oy, 15, i, 212, 205, 194);
    }
  }

  // Terracotta
  fillNoisy(ctx, TILE.TERRACOTTA, 0xc37756, 12, 65);

  // Red Roof Tile (scalloped terracotta shingles)
  {
    const [ox, oy] = tileOrigin(TILE.RED_ROOF);
    for (let y = 0; y < 16; y++) {
      const row = Math.floor(y / 4);
      const offset = row % 2 === 0 ? 0 : 2;
      for (let x = 0; x < 16; x++) {
        const edgeY = y % 4 === 3;
        const edgeX = (x + offset) % 4 === 3;
        const n = (hash2d(x, y, 66) - 0.5) * 18;
        const shade = edgeY ? -28 : edgeX ? -16 : y % 4 === 0 ? 12 : 0;
        putPx(ctx, ox, oy, x, y, 0x9e + shade + n, 0x35 + shade * 0.5 + n * 0.5, 0x2c + shade * 0.5 + n * 0.4);
      }
    }
  }

  // Glass (transparent interior with crisp sky-white frame)
  {
    const [ox, oy] = tileOrigin(TILE.GLASS);
    ctx.clearRect(ox, oy, 16, 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const border = x === 0 || y === 0 || x === 15 || y === 15;
        const glint = (x + y === 6 || x + y === 7 || x + y === 22) && x > 1 && x < 14 && y > 1 && y < 14;
        if (border) {
          putPx(ctx, ox, oy, x, y, 200, 232, 245, 0.92);
        } else if (glint) {
          putPx(ctx, ox, oy, x, y, 240, 252, 255, 0.65);
        } else {
          putPx(ctx, ox, oy, x, y, 165, 220, 242, 0.16);
        }
      }
    }
  }

  // Leaves (semi-cutout foliage)
  {
    const [ox, oy] = tileOrigin(TILE.LEAVES);
    ctx.clearRect(ox, oy, 16, 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const r = hash2d(x, y, 71);
        if (r < 0.16) continue;
        const n = (hash2d(x, y, 72) - 0.5) * 32;
        putPx(ctx, ox, oy, x, y, 60 + n * 0.6, 128 + n, 44 + n * 0.5, 1);
      }
    }
  }

  // Wooden Door
  {
    const [ox, oy] = tileOrigin(TILE.WOOD_DOOR);
    fillPlanks(ctx, TILE.WOOD_DOOR, 0x996b38, 0x5c3c1b, 75);
    // Border frame
    for (let i = 0; i < 16; i++) {
      putPx(ctx, ox, oy, i, 0, 82, 52, 24);
      putPx(ctx, ox, oy, i, 15, 82, 52, 24);
      putPx(ctx, ox, oy, 0, i, 82, 52, 24);
      putPx(ctx, ox, oy, 15, i, 82, 52, 24);
    }
    // Upper window cutout
    for (let y = 2; y <= 6; y++) {
      for (let x = 3; x <= 12; x++) {
        if (x === 7 || x === 8 || y === 4) {
          putPx(ctx, ox, oy, x, y, 92, 60, 27);
        } else {
          putPx(ctx, ox, oy, x, y, 180, 224, 245, 0.35);
        }
      }
    }
    // Brass handle
    putPx(ctx, ox, oy, 12, 9, 232, 195, 76);
    putPx(ctx, ox, oy, 12, 10, 196, 158, 48);
  }

  // Bedrock
  fillNoisy(ctx, TILE.BEDROCK, 0x3b3d40, 38, 81);

  // Torch (stick + bright warm flame tip)
  {
    const [ox, oy] = tileOrigin(TILE.TORCH);
    ctx.clearRect(ox, oy, 16, 16);
    for (let y = 5; y < 16; y++) {
      putPx(ctx, ox, oy, 7, y, 122, 82, 42);
      putPx(ctx, ox, oy, 8, y, 96, 62, 30);
    }
    // Flame
    for (let y = 1; y <= 5; y++) {
      for (let x = 6; x <= 9; x++) {
        const core = (x === 7 || x === 8) && (y === 3 || y === 4);
        const edge = (x === 6 || x === 9) && y === 1;
        if (edge) continue;
        if (core) {
          putPx(ctx, ox, oy, x, y, 255, 250, 196);
        } else if (y === 1) {
          putPx(ctx, ox, oy, x, y, 255, 148, 38);
        } else {
          putPx(ctx, ox, oy, x, y, 255, 204, 68);
        }
      }
    }
  }

  // Lantern side (dark iron frame + glowing amber glass)
  {
    const [ox, oy] = tileOrigin(TILE.LANTERN);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const frame = x <= 1 || x >= 14 || y <= 1 || y >= 14 || y === 7;
        if (frame) {
          putPx(ctx, ox, oy, x, y, 42, 46, 54);
        } else {
          const glow = Math.abs(x - 7.5) < 3.5 && Math.abs(y - 8) < 4.5;
          if (glow) {
            putPx(ctx, ox, oy, x, y, 255, 240, 168);
          } else {
            putPx(ctx, ox, oy, x, y, 255, 184, 66);
          }
        }
      }
    }
  }

  // Lantern top/bottom
  fillNoisy(ctx, TILE.LANTERN_TOP, 0x2c3038, 12, 85);

  // Glowstone
  {
    const [ox, oy] = tileOrigin(TILE.GLOWSTONE);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const r = hash2d(x, y, 91);
        if (r > 0.72) {
          putPx(ctx, ox, oy, x, y, 255, 248, 198);
        } else if (r > 0.35) {
          putPx(ctx, ox, oy, x, y, 245, 204, 98);
        } else {
          putPx(ctx, ox, oy, x, y, 178, 126, 46);
        }
      }
    }
  }

  // Sea Lantern
  {
    const [ox, oy] = tileOrigin(TILE.SEA_LANTERN);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        const rim = x === 0 || y === 0 || x === 15 || y === 15;
        if (rim) {
          putPx(ctx, ox, oy, x, y, 92, 164, 178);
        } else if (d < 4.2) {
          putPx(ctx, ox, oy, x, y, 232, 253, 255);
        } else {
          const n = (hash2d(x, y, 93) - 0.5) * 20;
          putPx(ctx, ox, oy, x, y, 152 + n, 224 + n, 232 + n);
        }
      }
    }
  }

  // Warm Lamp
  {
    const [ox, oy] = tileOrigin(TILE.WARM_LAMP);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const frame = x === 0 || y === 0 || x === 15 || y === 15;
        const bar = x === 7 || x === 8 || y === 7 || y === 8;
        if (frame) {
          putPx(ctx, ox, oy, x, y, 96, 68, 42);
        } else if (bar) {
          putPx(ctx, ox, oy, x, y, 184, 134, 72);
        } else {
          const d = Math.hypot(x - 7.5, y - 7.5);
          const bright = d < 4.5 ? 255 : 244;
          putPx(ctx, ox, oy, x, y, bright, bright - 22, 176);
        }
      }
    }
  }

  // Bed Top (Minecraft red blanket + white folded sheet + pillow)
  {
    const [ox, oy] = tileOrigin(TILE.BED_TOP);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = (hash2d(x, y, 101) - 0.5) * 14;
        if (y < 4) {
          // Soft white pillow
          const rim = y === 0 || x === 0 || x === 15 ? -18 : 0;
          putPx(ctx, ox, oy, x, y, 240 + n * 0.4 + rim, 240 + n * 0.4 + rim, 244 + n * 0.4 + rim);
        } else if (y < 6) {
          // Folded sheet stripe
          putPx(ctx, ox, oy, x, y, 236 + n * 0.3, 228 + n * 0.3, 224 + n * 0.3);
        } else {
          // Rich crimson blanket
          const quilt = (x % 4 === 0 || y % 4 === 0) ? -12 : 0;
          putPx(ctx, ox, oy, x, y, 198 + n + quilt, 44 + n * 0.4 + quilt * 0.4, 44 + n * 0.4 + quilt * 0.4);
        }
      }
    }
  }

  // Bed Side (oak frame underneath + red blanket side)
  {
    const [ox, oy] = tileOrigin(TILE.BED_SIDE);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = (hash2d(x, y, 102) - 0.5) * 16;
        if (y < 9) {
          putPx(ctx, ox, oy, x, y, 186 + n, 42 + n * 0.4, 42 + n * 0.4);
        } else {
          putPx(ctx, ox, oy, x, y, 138 + n, 98 + n * 0.7, 56 + n * 0.5);
        }
      }
    }
  }

  // Bed Pillow
  fillNoisy(ctx, TILE.BED_PILLOW, 0xf2f4f8, 10, 103);

  // Fruit (juicy bright red/orange orchard apple)
  {
    const [ox, oy] = tileOrigin(TILE.FRUIT);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const d = Math.hypot(x - 7.5, y - 8);
        const n = (hash2d(x, y, 111) - 0.5) * 18;
        if (y <= 3 && x >= 6 && x <= 9) {
          putPx(ctx, ox, oy, x, y, 92, 168, 48); // tiny leaf
        } else if (x >= 4 && x <= 6 && y >= 5 && y <= 7) {
          putPx(ctx, ox, oy, x, y, 255, 198, 128); // glossy highlight
        } else if (d > 5.5) {
          putPx(ctx, ox, oy, x, y, 178 + n * 0.4, 28, 28);
        } else {
          putPx(ctx, ox, oy, x, y, 236 + n * 0.5, 62 + n * 0.3, 46);
        }
      }
    }
  }

  // Silver Ore (stone flecked with shimmering silver-white veins)
  {
    fillNoisy(ctx, TILE.ORE_SILVER, 0x8a8d91, 18, 121);
    const [ox, oy] = tileOrigin(TILE.ORE_SILVER);
    const specks = [[3,3],[4,3],[4,4],[9,2],[10,2],[10,3],[11,3],[2,10],[3,10],[3,11],[8,8],[9,8],[9,9],[12,11],[13,11],[12,12],[6,12],[7,12]];
    for (const [x, y] of specks) {
      const hi = (x + y) % 2 === 0 ? 18 : -10;
      putPx(ctx, ox, oy, x, y, 210 + hi, 224 + hi, 240 + hi);
    }
  }

  // Gold Ore (stone flecked with rich warm gold nuggets)
  {
    fillNoisy(ctx, TILE.ORE_GOLD, 0x85888d, 18, 122);
    const [ox, oy] = tileOrigin(TILE.ORE_GOLD);
    const specks = [[2,4],[3,4],[3,5],[4,5],[10,3],[11,3],[11,4],[12,4],[6,8],[7,8],[7,9],[8,9],[3,11],[4,11],[4,12],[11,11],[12,11],[12,12]];
    for (const [x, y] of specks) {
      const hi = (x + y) % 2 === 0 ? 15 : -12;
      putPx(ctx, ox, oy, x, y, 248 + hi * 0.3, 202 + hi, 38 + hi * 0.4);
    }
  }

  // Diamond Ore (stone flecked with bright cyan gems)
  {
    fillNoisy(ctx, TILE.DIAMOND_ORE, 0x82858a, 18, 123);
    const [ox, oy] = tileOrigin(TILE.DIAMOND_ORE);
    const gems = [[2,3],[3,3],[3,4],[4,4],[10,2],[11,2],[11,3],[12,3],[5,8],[6,8],[6,9],[7,9],[11,10],[12,10],[12,11],[3,12],[4,12],[8,13],[9,13]];
    for (const [x, y] of gems) {
      const hi = (x + y) % 2 === 0 ? 20 : -10;
      putPx(ctx, ox, oy, x, y, 56 + hi * 0.4, 189 + hi, 248);
    }
  }

  // Very hard obsidian-like stone
  {
    fillNoisy(ctx, TILE.HARD_STONE, 0x2e1b52, 16, 124);
    const [ox, oy] = tileOrigin(TILE.HARD_STONE);
    for (let i = 0; i < 16; i++) {
      const a = Math.floor(hash2d(i, 1, 124) * 16);
      const b = Math.floor(hash2d(i, 2, 124) * 16);
      putPx(ctx, ox, oy, a, i, 92, 60, 160);
      putPx(ctx, ox, oy, i, b, 20, 10, 38);
    }
  }

  // Chest Top / Side / Front
  {
    fillNoisy(ctx, TILE.CHEST_TOP, 0xa86f2d, 14, 131);
    const [ox, oy] = tileOrigin(TILE.CHEST_TOP);
    for (let i = 0; i < 16; i++) {
      putPx(ctx, ox, oy, i, 0, 52, 34, 16);
      putPx(ctx, ox, oy, i, 15, 52, 34, 16);
      putPx(ctx, ox, oy, 0, i, 52, 34, 16);
      putPx(ctx, ox, oy, 15, i, 52, 34, 16);
    }
  }
  {
    fillNoisy(ctx, TILE.CHEST_SIDE, 0x9b6426, 14, 132);
    const [ox, oy] = tileOrigin(TILE.CHEST_SIDE);
    for (let i = 0; i < 16; i++) {
      putPx(ctx, ox, oy, i, 0, 52, 34, 16);
      putPx(ctx, ox, oy, i, 5, 48, 30, 14);
      putPx(ctx, ox, oy, i, 15, 52, 34, 16);
      putPx(ctx, ox, oy, 0, i, 52, 34, 16);
      putPx(ctx, ox, oy, 15, i, 52, 34, 16);
    }
  }
  {
    fillNoisy(ctx, TILE.CHEST_FRONT, 0xb2752e, 14, 133);
    const [ox, oy] = tileOrigin(TILE.CHEST_FRONT);
    for (let i = 0; i < 16; i++) {
      putPx(ctx, ox, oy, i, 0, 52, 34, 16);
      putPx(ctx, ox, oy, i, 5, 48, 30, 14);
      putPx(ctx, ox, oy, i, 15, 52, 34, 16);
      putPx(ctx, ox, oy, 0, i, 52, 34, 16);
      putPx(ctx, ox, oy, 15, i, 52, 34, 16);
    }
    // Silver clasp latch
    for (let y = 4; y <= 7; y++) {
      for (let x = 6; x <= 9; x++) {
        putPx(ctx, ox, oy, x, y, 226, 232, 240);
      }
    }
    putPx(ctx, ox, oy, 7, 6, 40, 44, 52);
  }

  // Locked Iron-Reinforced Door
  {
    fillNoisy(ctx, TILE.LOCKED_DOOR, 0x475569, 14, 141);
    const [ox, oy] = tileOrigin(TILE.LOCKED_DOOR);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (x === 0 || x === 15 || y === 0 || y === 15 || y === 5 || y === 10) {
          putPx(ctx, ox, oy, x, y, 30, 41, 59);
        }
      }
    }
    // Golden padlock icon in center
    for (let y = 6; y <= 9; y++) {
      for (let x = 6; x <= 9; x++) putPx(ctx, ox, oy, x, y, 245, 198, 42);
    }
    putPx(ctx, ox, oy, 7, 7, 45, 32, 10);
    putPx(ctx, ox, oy, 8, 7, 45, 32, 10);
  }

  // Clan Flag cloth
  {
    fillNoisy(ctx, TILE.CLAN_FLAG, 0xdc2626, 16, 151);
    const [ox, oy] = tileOrigin(TILE.CLAN_FLAG);
    for (let i = 0; i < 16; i++) {
      putPx(ctx, ox, oy, i, 0, 250, 204, 21);
      putPx(ctx, ox, oy, i, 15, 250, 204, 21);
    }
  }

  // Sign Wood plank
  fillPlanks(ctx, TILE.SIGN_WOOD, 0xc79856, 0x8d6332, 161);

  // Tilled farmland soil with furrow rows
  {
    fillNoisy(ctx, TILE.FARMLAND, 0x6b4226, 14, 171);
    const [ox, oy] = tileOrigin(TILE.FARMLAND);
    for (let y = 1; y < 16; y += 4) {
      for (let x = 0; x < 16; x += 2) {
        putPx(ctx, ox, oy, (x + ((y >> 2) % 2)) % 16, y, 74, 46, 26);
      }
    }
  }

  // Minecraft-style crops with transparent background and 3 growth stages
  const drawCropTile = (tile: number, kind: 0 | 1 | 2, stage: 0 | 1 | 2) => {
    const [ox, oy] = tileOrigin(tile);
    const heights = stage === 0 ? 4 : stage === 1 ? 9 : 15;
    const cols: Array<[number, number, number]> =
      kind === 0
        ? [[106, 190, 58], [140, 210, 72], [217, 182, 67]]
        : kind === 1
          ? [[63, 163, 77], [84, 190, 96], [232, 120, 42]]
          : [[74, 158, 74], [96, 180, 92], [240, 224, 130]];
    for (let row = 0; row < 4; row++) {
      const bx = 2 + row * 4 + (row % 2);
      for (let h = 0; h < heights; h++) {
        const y = 15 - h;
        if (kind === 0) {
          const c = stage === 2 && h >= heights - 4 ? cols[2] : cols[h % 2 === 0 ? 0 : 1];
          putPx(ctx, ox, oy, bx, y, c[0], c[1], c[2]);
          if (stage === 2 && h >= heights - 4) {
            putPx(ctx, ox, oy, bx + 1, y, c[0], c[1], c[2]);
            putPx(ctx, ox, oy, bx - 1, y - 1, c[0], c[1], c[2], 0.9);
          }
        } else {
          const c = cols[h % 2 === 0 ? 0 : 1];
          putPx(ctx, ox, oy, bx, y, c[0], c[1], c[2]);
          if (h > 1 && h < heights - 1 && (h % 2 === 0 || stage === 2)) {
            putPx(ctx, ox, oy, bx + 1, y, c[0], c[1], c[2]);
            putPx(ctx, ox, oy, bx - 1, y - 1, c[0], c[1], c[2]);
          }
        }
      }
      if (stage === 2) {
        const fl = cols[2];
        if (kind === 1) {
          putPx(ctx, ox, oy, bx, 15, fl[0], fl[1], fl[2]);
          putPx(ctx, ox, oy, bx + 1, 15, fl[0], fl[1], fl[2]);
        } else if (kind === 2) {
          putPx(ctx, ox, oy, bx, 15 - heights + 1, fl[0], fl[1], fl[2]);
          putPx(ctx, ox, oy, bx + 1, 15 - heights + 2, fl[0], fl[1], fl[2]);
        }
      }
    }
  };
  drawCropTile(TILE.WHEAT_0, 0, 0);
  drawCropTile(TILE.WHEAT_1, 0, 1);
  drawCropTile(TILE.WHEAT_2, 0, 2);
  drawCropTile(TILE.CARROT_0, 1, 0);
  drawCropTile(TILE.CARROT_1, 1, 1);
  drawCropTile(TILE.CARROT_2, 1, 2);
  drawCropTile(TILE.POTATO_0, 2, 0);
  drawCropTile(TILE.POTATO_1, 2, 1);
  drawCropTile(TILE.POTATO_2, 2, 2);
}

export interface AtlasBundle {
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  icons: Record<number, string>;
}

let cachedBundle: AtlasBundle | null = null;

function renderBlockIcon(atlasCanvas: HTMLCanvasElement, blockId: BlockId): string {
  const def = BLOCKS[blockId];
  const size = 48;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  if (def.shape === 'torch') {
    const [ox, oy] = tileOrigin(def.tileSide);
    ctx.drawImage(atlasCanvas, ox, oy, 16, 16, 4, 4, 40, 40);
    return c.toDataURL();
  }

  if (def.shape === 'lantern') {
    const [ox, oy] = tileOrigin(def.tileSide);
    // Standing mini lantern silhouette
    ctx.fillStyle = '#22262e';
    ctx.fillRect(19, 4, 10, 6);
    ctx.fillRect(15, 10, 18, 4);
    ctx.drawImage(atlasCanvas, ox, oy, 16, 16, 12, 13, 24, 28);
    ctx.fillStyle = '#1b1e24';
    ctx.fillRect(12, 39, 24, 4);
    return c.toDataURL();
  }

  if (def.shape === 'bed') {
    // Crisp iconic Minecraft red bed icon
    ctx.fillStyle = '#6f4e2a';
    ctx.fillRect(6, 26, 6, 14);
    ctx.fillRect(36, 26, 6, 14);
    ctx.fillStyle = '#9b6e3f';
    ctx.fillRect(6, 22, 36, 8);
    ctx.fillStyle = '#f2f4f8';
    ctx.fillRect(8, 12, 14, 12);
    ctx.fillStyle = '#cc3232';
    ctx.fillRect(20, 14, 22, 12);
    ctx.fillStyle = '#a52222';
    ctx.fillRect(20, 22, 22, 4);
    return c.toDataURL();
  }

  if (def.shape === 'fruit') {
    ctx.fillStyle = '#5da832';
    ctx.fillRect(22, 6, 8, 6);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(12, 12, 24, 26);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(14, 14, 14, 18);
    ctx.fillStyle = '#ffd6a5';
    ctx.fillRect(16, 16, 5, 5);
    return c.toDataURL();
  }

  if (def.shape === 'chest' || def.shape === 'bigchest') {
    const w = def.shape === 'bigchest' ? 42 : 36;
    const x0 = def.shape === 'bigchest' ? 3 : 6;
    ctx.fillStyle = '#3b2410';
    ctx.fillRect(x0, 10, w, 30);
    ctx.fillStyle = def.shape === 'bigchest' ? '#a06f30' : '#b47b34';
    ctx.fillRect(x0 + 3, 13, w - 6, 24);
    ctx.fillStyle = '#4a3118';
    ctx.fillRect(x0, 22, w, 3);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(20, 19, 8, 8);
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(23, 22, 2, 3);
    return c.toDataURL();
  }

  if (def.shape === 'door' || def.shape === 'door_open') {
    const steel = blockId === BLOCK_ID.LOCKED_DOOR || blockId === BLOCK_ID.LOCKED_DOOR_OPEN;
    ctx.fillStyle = steel ? '#1e293b' : '#4a3118';
    ctx.fillRect(12, 4, 24, 40);
    ctx.fillStyle = steel ? '#475569' : '#9c6c3b';
    ctx.fillRect(15, 7, 18, 34);
    ctx.fillStyle = steel ? '#facc15' : '#cbd5e1';
    ctx.fillRect(27, 22, 5, 6);
    return c.toDataURL();
  }

  if (def.shape === 'flag') {
    ctx.fillStyle = '#6b4d2e';
    ctx.fillRect(12, 6, 4, 38);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(16, 8, 22, 16);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(16, 8, 22, 2);
    ctx.fillRect(16, 22, 22, 2);
    return c.toDataURL();
  }

  if (def.shape === 'crop') {
    const [tx, ty] = tileOrigin(def.tileTop);
    ctx.drawImage(atlasCanvas, tx, ty, 16, 16, 4, 4, 40, 40);
    return c.toDataURL();
  }

  if (def.shape === 'sign') {
    ctx.fillStyle = '#6b4d2e';
    ctx.fillRect(21, 28, 6, 16);
    ctx.fillStyle = '#8b5e34';
    ctx.fillRect(6, 10, 36, 20);
    ctx.fillStyle = '#c99b5d';
    ctx.fillRect(8, 12, 32, 16);
    ctx.fillStyle = '#3b2410';
    ctx.fillRect(12, 16, 24, 2);
    ctx.fillRect(14, 21, 18, 2);
    return c.toDataURL();
  }

  // Crisp isometric Minecraft-like cube icon
  const [tx, ty] = tileOrigin(def.tileTop);
  const [sx, sy] = tileOrigin(def.tileSide);

  // Top face diamond
  ctx.save();
  ctx.transform(1, -0.5, 1, 0.5, 24, 12);
  ctx.drawImage(atlasCanvas, tx, ty, 16, 16, -12, -12, 24, 24);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(-12, -12, 24, 24);
  ctx.restore();

  // Left face
  ctx.save();
  ctx.transform(1, 0.5, 0, 1, 0, 12);
  ctx.drawImage(atlasCanvas, sx, sy, 16, 16, 0, 0, 24, 24);
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  ctx.fillRect(0, 0, 24, 24);
  ctx.restore();

  // Right face (slightly shaded)
  ctx.save();
  ctx.transform(1, -0.5, 0, 1, 24, 24);
  ctx.drawImage(atlasCanvas, sx, sy, 16, 16, 0, 0, 24, 24);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, 0, 24, 24);
  ctx.restore();

  return c.toDataURL();
}

export function getAtlasBundle(): AtlasBundle {
  if (cachedBundle) return cachedBundle;
  const canvas = document.createElement('canvas');
  drawAtlas(canvas);

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;

  const icons: Record<number, string> = {};
  for (const key of Object.keys(BLOCKS)) {
    const id = Number(key) as BlockId;
    icons[id] = renderBlockIcon(canvas, id);
  }

  cachedBundle = { canvas, texture, icons };
  return cachedBundle;
}

export function tileUVs(tileIndex: number): [number, number, number, number] {
  const col = tileIndex % ATLAS_GRID;
  const row = Math.floor(tileIndex / ATLAS_GRID);
  const step = 1 / ATLAS_GRID;
  const pad = 0.0012; // prevents bleeding at extreme angles
  const u0 = col * step + pad;
  const u1 = (col + 1) * step - pad;
  // Flip V because CanvasTexture flipY = true
  const v1 = 1 - row * step - pad;
  const v0 = 1 - (row + 1) * step + pad;
  return [u0, v0, u1, v1];
}
