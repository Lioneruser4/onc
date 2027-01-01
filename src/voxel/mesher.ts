import * as THREE from 'three';
import { BLOCK_ID, BLOCKS, TILE, isOpaqueBlock } from './blocks';
import { tileUVs } from './atlas';
import { CHUNK_HEIGHT, CHUNK_SIZE, VoxelWorldData } from './worldData';

interface GeoBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

function createBuffers(): GeoBuffers {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

function finalizeGeometry(buf: GeoBuffers): THREE.BufferGeometry | null {
  if (buf.indices.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.colors, 3));
  geo.setIndex(buf.indices);
  geo.computeBoundingSphere();
  return geo;
}

interface FaceDef {
  dir: [number, number, number];
  corners: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]];
  shade: number;
  // Local tangent axes for vertex AO neighbor sampling
  aoAxes: [[number, number, number], [number, number, number]];
  // Corner signs along aoAxes
  aoSigns: [[number, number], [number, number], [number, number], [number, number]];
}

// Verified CCW winding when viewed from outside each face (right-hand rule)
const FACES: FaceDef[] = [
  {
    // +Y Top
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    shade: 1.0,
    aoAxes: [
      [1, 0, 0],
      [0, 0, 1],
    ],
    aoSigns: [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ],
  },
  {
    // -Y Bottom
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    shade: 0.54,
    aoAxes: [
      [1, 0, 0],
      [0, 0, 1],
    ],
    aoSigns: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
  },
  {
    // +Z South
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    shade: 0.86,
    aoAxes: [
      [1, 0, 0],
      [0, 1, 0],
    ],
    aoSigns: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
  },
  {
    // -Z North
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    shade: 0.86,
    aoAxes: [
      [1, 0, 0],
      [0, 1, 0],
    ],
    aoSigns: [
      [1, -1],
      [-1, -1],
      [-1, 1],
      [1, 1],
    ],
  },
  {
    // +X East
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    shade: 0.74,
    aoAxes: [
      [0, 1, 0],
      [0, 0, 1],
    ],
    aoSigns: [
      [-1, 1],
      [-1, -1],
      [1, -1],
      [1, 1],
    ],
  },
  {
    // -X West
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    shade: 0.74,
    aoAxes: [
      [0, 1, 0],
      [0, 0, 1],
    ],
    aoSigns: [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [1, -1],
    ],
  },
];

const AO_CURVE = [0.46, 0.68, 0.84, 1.0];

function vertexAO(side1: boolean, side2: boolean, corner: boolean): number {
  if (side1 && side2) return AO_CURVE[0];
  const occluders = (side1 ? 1 : 0) + (side2 ? 1 : 0) + (corner ? 1 : 0);
  return AO_CURVE[3 - occluders];
}

function pushQuadBox(
  buf: GeoBuffers,
  ox: number,
  oy: number,
  oz: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  tileTop: number,
  tileSide: number,
  tileBottom: number,
  brighten: boolean,
): void {
  const boxFaces: Array<{
    n: [number, number, number];
    pts: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]];
    tile: number;
    shade: number;
  }> = [
    {
      n: [0, 1, 0],
      pts: [
        [minX, maxY, maxZ],
        [maxX, maxY, maxZ],
        [maxX, maxY, minZ],
        [minX, maxY, minZ],
      ],
      tile: tileTop,
      shade: brighten ? 1.0 : 1.0,
    },
    {
      n: [0, -1, 0],
      pts: [
        [minX, minY, minZ],
        [maxX, minY, minZ],
        [maxX, minY, maxZ],
        [minX, minY, maxZ],
      ],
      tile: tileBottom,
      shade: brighten ? 0.92 : 0.6,
    },
    {
      n: [0, 0, 1],
      pts: [
        [minX, minY, maxZ],
        [maxX, minY, maxZ],
        [maxX, maxY, maxZ],
        [minX, maxY, maxZ],
      ],
      tile: tileSide,
      shade: brighten ? 0.96 : 0.88,
    },
    {
      n: [0, 0, -1],
      pts: [
        [maxX, minY, minZ],
        [minX, minY, minZ],
        [minX, maxY, minZ],
        [maxX, maxY, minZ],
      ],
      tile: tileSide,
      shade: brighten ? 0.96 : 0.88,
    },
    {
      n: [1, 0, 0],
      pts: [
        [maxX, minY, maxZ],
        [maxX, minY, minZ],
        [maxX, maxY, minZ],
        [maxX, maxY, maxZ],
      ],
      tile: tileSide,
      shade: brighten ? 0.92 : 0.76,
    },
    {
      n: [-1, 0, 0],
      pts: [
        [minX, minY, minZ],
        [minX, minY, maxZ],
        [minX, maxY, maxZ],
        [minX, maxY, minZ],
      ],
      tile: tileSide,
      shade: brighten ? 0.92 : 0.76,
    },
  ];

  for (const f of boxFaces) {
    const base = buf.positions.length / 3;
    const [u0, v0, u1, v1] = tileUVs(f.tile);
    const uvCoords: [[number, number], [number, number], [number, number], [number, number]] = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    for (let i = 0; i < 4; i++) {
      buf.positions.push(ox + f.pts[i][0], oy + f.pts[i][1], oz + f.pts[i][2]);
      buf.normals.push(f.n[0], f.n[1], f.n[2]);
      buf.uvs.push(uvCoords[i][0], uvCoords[i][1]);
      buf.colors.push(f.shade, f.shade, f.shade);
    }
    buf.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

export interface ChunkMeshGeometries {
  opaque: THREE.BufferGeometry | null;
  transparent: THREE.BufferGeometry | null;
  emissive: THREE.BufferGeometry | null;
}

export function buildChunkGeometry(world: VoxelWorldData, cx: number, cz: number): ChunkMeshGeometries {
  const arr = world.getChunkArray(cx, cz);
  const opaqueBuf = createBuffers();
  const transBuf = createBuffers();
  const emissiveBuf = createBuffers();
  if (!arr) return { opaque: null, transparent: null, emissive: null };

  const worldBaseX = cx * CHUNK_SIZE;
  const worldBaseZ = cz * CHUNK_SIZE;

  const sampleBlock = (lx: number, y: number, lz: number): number => {
    if (y < 0 || y >= CHUNK_HEIGHT) return BLOCK_ID.AIR;
    if (lx >= 0 && lx < CHUNK_SIZE && lz >= 0 && lz < CHUNK_SIZE) {
      return arr[(y * CHUNK_SIZE + lz) * CHUNK_SIZE + lx];
    }
    return world.getBlock(worldBaseX + lx, y, worldBaseZ + lz);
  };

  for (let y = 0; y < CHUNK_HEIGHT; y++) {
    const yOff = y * CHUNK_SIZE * CHUNK_SIZE;
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const rowOff = yOff + lz * CHUNK_SIZE;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const id = arr[rowOff + lx];
        if (id === BLOCK_ID.AIR) continue;
        const def = BLOCKS[id];
        if (!def) continue;

        // Custom mini-shapes for light items (AUTO-STICK flush to neighboring solid blocks!)
        if (def.shape === 'torch') {
          const onEast = isOpaqueBlock(sampleBlock(lx + 1, y, lz));
          const onWest = isOpaqueBlock(sampleBlock(lx - 1, y, lz));
          const onSouth = isOpaqueBlock(sampleBlock(lx, y, lz + 1));
          const onNorth = isOpaqueBlock(sampleBlock(lx, y, lz - 1));
          const onFloor = isOpaqueBlock(sampleBlock(lx, y - 1, lz));
          let x0 = 0.42, x1 = 0.58, z0 = 0.42, z1 = 0.58, y0 = 0.0, y1 = 0.72;
          if (!onFloor) {
            y0 = 0.25; y1 = 0.85;
            if (onEast) { x0 = 0.78; x1 = 0.99; }
            else if (onWest) { x0 = 0.01; x1 = 0.22; }
            else if (onSouth) { z0 = 0.78; z1 = 0.99; }
            else if (onNorth) { z0 = 0.01; z1 = 0.22; }
          }
          pushQuadBox(emissiveBuf, lx, y, lz, x0, y0, z0, x1, y1, z1, def.tileTop, def.tileSide, def.tileBottom, true);
          continue;
        }

        if (def.shape === 'lantern') {
          const onCeil = isOpaqueBlock(sampleBlock(lx, y + 1, lz));
          const onEast = isOpaqueBlock(sampleBlock(lx + 1, y, lz));
          const onWest = isOpaqueBlock(sampleBlock(lx - 1, y, lz));
          const onSouth = isOpaqueBlock(sampleBlock(lx, y, lz + 1));
          const onNorth = isOpaqueBlock(sampleBlock(lx, y, lz - 1));
          let x0 = 0.28, x1 = 0.72, z0 = 0.28, z1 = 0.72, y0 = 0.0, y1 = 0.56;
          if (onCeil) {
            y0 = 0.26; y1 = 0.82;
            pushQuadBox(opaqueBuf, lx, y, lz, 0.46, 0.82, 0.46, 0.54, 1.0, 0.54, def.tileTop, def.tileTop, def.tileTop, false);
          } else if (onEast) {
            x0 = 0.56; x1 = 0.98; y0 = 0.2; y1 = 0.72;
          } else if (onWest) {
            x0 = 0.02; x1 = 0.44; y0 = 0.2; y1 = 0.72;
          } else if (onSouth) {
            z0 = 0.56; z1 = 0.98; y0 = 0.2; y1 = 0.72;
          } else if (onNorth) {
            z0 = 0.02; z1 = 0.44; y0 = 0.2; y1 = 0.72;
          }
          pushQuadBox(emissiveBuf, lx, y, lz, x0, y0, z0, x1, y1, z1, def.tileTop, def.tileSide, def.tileBottom, true);
          pushQuadBox(opaqueBuf, lx, y, lz, x0 + 0.05, y1, z0 + 0.05, x1 - 0.05, y1 + 0.08, z1 - 0.05, def.tileTop, def.tileTop, def.tileTop, false);
          continue;
        }

        if (def.shape === 'bed') {
          const leg = 0.16;
          pushQuadBox(opaqueBuf, lx, y, lz, 0.04, 0, 0.04, 0.04 + leg, 0.2, 0.04 + leg, 5, 5, 5, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.96 - leg, 0, 0.04, 0.96, 0.2, 0.04 + leg, 5, 5, 5, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.04, 0, 0.96 - leg, 0.04 + leg, 0.2, 0.96, 5, 5, 5, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.96 - leg, 0, 0.96 - leg, 0.96, 0.2, 0.96, 5, 5, 5, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.04, 0.18, 0.04, 0.96, 0.56, 0.96, def.tileTop, def.tileSide, def.tileBottom, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.12, 0.56, 0.08, 0.88, 0.68, 0.34, 31, 31, 31, false);
          continue;
        }

        if (def.shape === 'chest') {
          // Wooden chest shape: inset base + separate lid + silver clasp latch (not a full cube)
          pushQuadBox(opaqueBuf, lx, y, lz, 0.12, 0.0, 0.12, 0.88, 0.6, 0.88, def.tileTop, 37, def.tileBottom, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.08, 0.6, 0.08, 0.92, 0.84, 0.92, def.tileTop, 37, def.tileBottom, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.42, 0.46, 0.88, 0.58, 0.66, 0.95, 33, 33, 33, false);
          continue;
        }

        if (def.shape === 'bigchest') {
          // Big chest: wider base, tall lid and latch, fits the block shape
          pushQuadBox(opaqueBuf, lx, y, lz, 0.06, 0.0, 0.06, 0.94, 0.66, 0.94, def.tileTop, 37, def.tileBottom, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.03, 0.66, 0.03, 0.97, 0.97, 0.97, def.tileTop, 37, def.tileBottom, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.42, 0.5, 0.94, 0.58, 0.74, 1.0, 33, 33, 33, false);
          continue;
        }

        if (def.shape === 'door') {
          // Sleek flush door panel centered on Z (matches doorway nicely)
          pushQuadBox(opaqueBuf, lx, y, lz, 0.0, 0.0, 0.4, 1.0, 1.0, 0.6, def.tileTop, def.tileSide, def.tileBottom, false);
          continue;
        }

        if (def.shape === 'door_open') {
          // Open door panel turned perpendicular inside the doorway
          pushQuadBox(opaqueBuf, lx, y, lz, 0.42, 0.0, 0.04, 0.58, 1.0, 0.96, def.tileTop, def.tileSide, def.tileBottom, false);
          continue;
        }

        if (def.shape === 'flag') {
          // Tall wooden pole + bright waving clan cloth banner
          pushQuadBox(opaqueBuf, lx, y, lz, 0.46, 0.0, 0.46, 0.54, 1.85, 0.54, 9, 9, 9, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.54, 1.05, 0.47, 1.38, 1.75, 0.53, def.tileTop, def.tileSide, def.tileTop, false);
          continue;
        }

        if (def.shape === 'sign') {
          // Classic Minecraft standing wooden sign / tabela
          pushQuadBox(opaqueBuf, lx, y, lz, 0.45, 0.0, 0.45, 0.55, 0.52, 0.55, 9, 9, 9, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.05, 0.46, 0.44, 0.95, 0.96, 0.56, def.tileTop, def.tileSide, def.tileTop, false);
          continue;
        }

        if (def.shape === 'fruit') {
          pushQuadBox(opaqueBuf, lx, y, lz, 0.25, 0.22, 0.25, 0.75, 0.72, 0.75, def.tileTop, def.tileSide, def.tileBottom, false);
          pushQuadBox(opaqueBuf, lx, y, lz, 0.46, 0.72, 0.46, 0.54, 1.0, 0.54, 9, 9, 9, false);
          continue;
        }

        if (def.shape === 'crop') {
          // Crossed transparent planes; height depends on growth stage
          const t = def.tileTop;
          let h = 0.95;
          if (t === TILE.WHEAT_0 || t === TILE.CARROT_0 || t === TILE.POTATO_0) h = 0.38;
          else if (t === TILE.WHEAT_1 || t === TILE.CARROT_1 || t === TILE.POTATO_1) h = 0.68;
          const [u0, v0, u1, v1] = tileUVs(t);
          const addCropPlane = (ax: number, az: number, bx: number, bz: number) => {
            const base = transBuf.positions.length / 3;
            transBuf.positions.push(
              lx + ax, y, lz + az,
              lx + bx, y, lz + bz,
              lx + bx, y + h, lz + bz,
              lx + ax, y + h, lz + az,
            );
            for (let i = 0; i < 4; i++) transBuf.normals.push(0, 1, 0);
            transBuf.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
            for (let i = 0; i < 4; i++) transBuf.colors.push(0.95, 0.95, 0.95);
            transBuf.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
            // Back face so the crop is visible from both sides
            const b2 = transBuf.positions.length / 3;
            transBuf.positions.push(
              lx + bx, y, lz + bz,
              lx + ax, y, lz + az,
              lx + ax, y + h, lz + az,
              lx + bx, y + h, lz + bz,
            );
            for (let i = 0; i < 4; i++) transBuf.normals.push(0, 1, 0);
            transBuf.uvs.push(u1, v0, u0, v0, u0, v1, u1, v1);
            for (let i = 0; i < 4; i++) transBuf.colors.push(0.9, 0.9, 0.9);
            transBuf.indices.push(b2, b2 + 1, b2 + 2, b2, b2 + 2, b2 + 3);
          };
          addCropPlane(0.12, 0.12, 0.88, 0.88);
          addCropPlane(0.88, 0.12, 0.12, 0.88);
          continue;
        }

        const targetBuf = def.emissive ? emissiveBuf : def.transparent ? transBuf : opaqueBuf;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const nx = lx + face.dir[0];
          const ny = y + face.dir[1];
          const nz = lz + face.dir[2];
          const neighbor = sampleBlock(nx, ny, nz);

          // True hidden-face culling: skip interior faces between opaque blocks
          if (def.opaque) {
            if (isOpaqueBlock(neighbor)) continue;
          } else if (def.transparent) {
            // Skip duplicate faces between identical glass/leaves blocks
            if (neighbor === id || isOpaqueBlock(neighbor)) continue;
          } else if (neighbor === id) {
            continue;
          }

          const tile = f === 0 ? def.tileTop : f === 1 ? def.tileBottom : def.tileSide;
          const [u0, v0, u1, v1] = tileUVs(tile);
          const uvCoords: [[number, number], [number, number], [number, number], [number, number]] =
            f === 0 || f === 1
              ? [
                  [u0, v0],
                  [u1, v0],
                  [u1, v1],
                  [u0, v1],
                ]
              : [
                  [u0, v0],
                  [u1, v0],
                  [u1, v1],
                  [u0, v1],
                ];

          const base = targetBuf.positions.length / 3;
          const aoValues: [number, number, number, number] = [1, 1, 1, 1];

          for (let c = 0; c < 4; c++) {
            const corner = face.corners[c];
            targetBuf.positions.push(lx + corner[0], y + corner[1], lz + corner[2]);
            targetBuf.normals.push(face.dir[0], face.dir[1], face.dir[2]);
            targetBuf.uvs.push(uvCoords[c][0], uvCoords[c][1]);

            let shade = def.emissive ? 1.0 : face.shade;
            if (!def.emissive && !def.transparent) {
              const [ax, ay, az] = face.aoAxes[0];
              const [bx, by, bz] = face.aoAxes[1];
              const [sa, sb] = face.aoSigns[c];
              const s1 = isOpaqueBlock(sampleBlock(nx + ax * sa, ny + ay * sa, nz + az * sa));
              const s2 = isOpaqueBlock(sampleBlock(nx + bx * sb, ny + by * sb, nz + bz * sb));
              const cr = isOpaqueBlock(sampleBlock(nx + ax * sa + bx * sb, ny + ay * sa + by * sb, nz + az * sa + bz * sb));
              const ao = vertexAO(s1, s2, cr);
              aoValues[c] = ao;
              shade *= ao;
            }
            targetBuf.colors.push(shade, shade, shade);
          }

          // Flip quad diagonal when AO requires it for smooth corner shading
          if (aoValues[0] + aoValues[2] > aoValues[1] + aoValues[3]) {
            targetBuf.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
          } else {
            targetBuf.indices.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
          }
        }
      }
    }
  }

  return {
    opaque: finalizeGeometry(opaqueBuf),
    transparent: finalizeGeometry(transBuf),
    emissive: finalizeGeometry(emissiveBuf),
  };
}
