import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { BLOCK_ID, BLOCKS, isOpaqueBlock, isSolidBlock, type BlockId } from './blocks';
import { getAtlasBundle } from './atlas';
import { buildChunkGeometry } from './mesher';
import { MinecraftAvatar, parseAvatarColors, type AvatarColors } from './avatar';
import { buildToolMesh, disposeToolMesh, type ToolKind } from './tools';
import {
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  chunkKey,
  getTerrainHeight,
  GROUND_Y,
  MAX_CHUNK,
  MIN_CHUNK,
  VoxelWorldData,
  WORLD_MAX_X,
  WORLD_MAX_Z,
  WORLD_MIN_X,
  WORLD_MIN_Z,
  type LightSourcePos,
} from './worldData';
import type { ChunkDeltaMap } from '../firebase/worldStore';
import type { FlagRecord, SignRecord, ToolTier } from '../game/economy';
import { isTouchDevice } from '../game/telegram';
import { screenDeltaToGame } from '../game/screen';
import { sfx } from '../game/sound';

export type TimeOfDay = 'day' | 'dusk' | 'night';

export interface EngineStats {
  fps: number;
  visibleChunks: number;
  totalChunks: number;
  px: number;
  py: number;
  pz: number;
  thirdPerson: boolean;
  pointerLocked: boolean;
  blockCount: number;
  lookingAtBed: { x: number; y: number; z: number } | null;
  lookingAtChest: { x: number; y: number; z: number } | null;
  lookingAtSign: { x: number; y: number; z: number } | null;
  nearestFriend: { name: string; dist: number; x: number; y: number; z: number } | null;
}

export interface RemotePlayerPayload {
  socketId: string;
  playerId: string;
  name: string;
  clanName: string;
  skin?: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  moving: boolean;
  speaking: boolean;
  hasBed?: boolean;
  bedX?: number;
  bedY?: number;
  bedZ?: number;
}

export interface EngineCallbacks {
  onStats: (stats: EngineStats) => void;
  onBlockChanged: (wx: number, wy: number, wz: number, prevId: number, nextId: number, dirtyChunkKeys: string[]) => void;
  onPickBlock: (blockId: BlockId) => void;
  onPointerLockChange: (locked: boolean) => void;
  onPlayerMove?: (x: number, y: number, z: number, yaw: number, pitch: number, moving: boolean) => void;
  onSwing?: () => void;
  onAttackPlayer?: (targetSocketId: string, targetPlayerId: string, targetName: string) => void;
  onOpenChest?: (wx: number, wy: number, wz: number) => void;
  onEditSign?: (wx: number, wy: number, wz: number) => void;
  onOreMined?: (wx: number, wy: number, wz: number, ore: 'silver' | 'gold' | 'diamond') => void;
  onMineDenied?: (msg: string) => void;
  canPlaceBlock?: (blockId: number) => boolean;
  onPickupItem?: (itemId: string, qty: number) => void;
}

const PICKUP_COLORS: Record<string, number> = {
  silver: 0xcbd5e1,
  gold: 0xfacc15,
  diamond: 0x38bdf8,
  wheat: 0xd9b643,
  carrot: 0xe8782a,
  potato: 0xa78058,
  chest: 0xb47b34,
  big_chest: 0x9a6a2c,
  locked_door: 0x64748b,
  hard_stone: 0x4c1d95,
  sign: 0xc89a5c,
  clan_flag: 0xef4444,
};

interface ChunkRenderEntry {
  cx: number;
  cz: number;
  group: THREE.Group;
  opaqueMesh: THREE.Mesh | null;
  transparentMesh: THREE.Mesh | null;
  emissiveMesh: THREE.Mesh | null;
  centerX: number;
  centerZ: number;
  boundSphere: THREE.Sphere;
}

interface RemotePlayerEntry {
  avatar: MinecraftAvatar;
  playerId: string;
  name: string;
  clanName: string;
  skinKey: string;
  targetPos: THREE.Vector3;
  velocity: THREE.Vector3;
  lastMoveAt: number;
  targetYaw: number;
  targetPitch: number;
  moving: boolean;
  speaking: boolean;
}

interface RaycastHit {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  blockId: number;
}

const RENDER_DISTANCE = 15;
const MAX_POINT_LIGHTS = 8;

// Realistic sky palette (bright sunny day, warm sunset, deep starry night)
const SKY_DAY_TOP = new THREE.Color(0x2b7fe3);
const SKY_DAY_HORIZON = new THREE.Color(0xb9e2ff);
const SKY_DUSK_TOP = new THREE.Color(0x2a3568);
const SKY_DUSK_HORIZON = new THREE.Color(0xff8c4d);
const SKY_NIGHT_TOP = new THREE.Color(0x02040f);
const SKY_NIGHT_HORIZON = new THREE.Color(0x0b1636);
const WHITE_COLOR = new THREE.Color(0xffffff);
const DUSK_SUN_COLOR = new THREE.Color(0xff9b4a);
const DAY_HEMI = new THREE.Color(0xe4f3ff);
const NIGHT_HEMI = new THREE.Color(0x5e76b8);
const DAY_GROUND = new THREE.Color(0x6f8a4c);
const NIGHT_GROUND = new THREE.Color(0x1c2438);
const DAY_SUN_LIGHT = new THREE.Color(0xfff2d2);
const NIGHT_SUN_LIGHT = new THREE.Color(0x9cb4ff);
const DUSK_SUN_LIGHT = new THREE.Color(0xffb066);
const DAY_CLOUD = new THREE.Color(0xffffff);
const NIGHT_CLOUD = new THREE.Color(0x4a5a82);
const DUSK_CLOUD = new THREE.Color(0xffc49a);
const PLAYER_RADIUS = 0.3;
const PLAYER_HEIGHT = 1.72;
const EYE_OFFSET = 1.56;
const GRAVITY = 26;
const JUMP_VEL = 9.0;
const WALK_SPEED = 6.2;
const SPRINT_SPEED = 9.2;
const REACH_DISTANCE = 3.2;
const CHUNK_CULL_PAD = 14;
const MAX_VISIBLE_AVATARS = 20;

function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const param = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
    return param.includes('swiftshader') || param.includes('llvmpipe') || param.includes('software');
  } catch {
    return false;
  }
}

function makeCrackTexture(stage: number): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const lines = 5 + stage * 6;
  ctx.strokeStyle = 'rgba(10, 10, 12, 0.78)';
  ctx.lineWidth = 2;
  ctx.lineCap = 'square';
  for (let i = 0; i < lines; i++) {
    let x = 20 + rnd() * 24;
    let y = 20 + rnd() * 24;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const seg = 2 + Math.floor(rnd() * 3);
    for (let s = 0; s < seg; s++) {
      x += (rnd() - 0.5) * 28;
      y += (rnd() - 0.5) * 28;
      ctx.lineTo(Math.max(2, Math.min(size - 2, x)), Math.max(2, Math.min(size - 2, y)));
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class VoxelEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly world = new VoxelWorldData();

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly isSoftwareGl: boolean;

  private readonly opaqueMat: THREE.MeshLambertMaterial;
  private readonly transMat: THREE.MeshLambertMaterial;
  private readonly emissiveMat: THREE.MeshBasicMaterial;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly cloudGroup = new THREE.Group();
  private readonly cloudMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.72,
    fog: true,
  });
  private readonly skyGroup = new THREE.Group();
  private readonly skyTopColor = new THREE.Color();
  private readonly skyHorizonColor = new THREE.Color();
  private readonly skySunDir = new THREE.Vector3();
  private skyDome!: THREE.Mesh;
  private skyCanvas!: HTMLCanvasElement;
  private skyCtx!: CanvasRenderingContext2D;
  private skyTex!: THREE.CanvasTexture;
  private sunSprite!: THREE.Sprite;
  private moonSprite!: THREE.Sprite;
  private stars!: THREE.Points;
  private readonly maxPointLights = isTouchDevice() ? 4 : 8;
  private readonly lightPool: THREE.PointLight[] = [];

  private readonly chunkEntries = new Map<string, ChunkRenderEntry>();
  private readonly dirtyQueue: string[] = [];
  private readonly dirtySet = new Set<string>();
  private readonly targetBox: THREE.LineSegments;
  private readonly crackTextures: THREE.CanvasTexture[];
  private readonly crackMat: THREE.MeshBasicMaterial;
  private readonly crackMesh: THREE.Mesh;
  private crackKey = '';
  private crackPulse = 0;

  // Local Minecraft avatar (visible in third-person mode 'V') + first-person held block
  private localAvatar: MinecraftAvatar;
  private localName = 'Oyunçu';
  private localClan = '';
  private thirdPerson = false;
  private readonly handGroup = new THREE.Group();
  private heldToolMesh: THREE.Group;
  private activeToolKey = 'axe:0';
  private preferredToolKind: ToolKind = 'axe';
  private handSwing = 0;
  private handBob = 0;
  private lastSentMoving = false;
  private lastSentYaw = 0;
  private lastSentY = 0;

  // Remote multiplayer Minecraft avatars
  private readonly remotePlayers = new Map<string, RemotePlayerEntry>();
  private readonly remotePredict = new THREE.Vector3();
  private readonly signSprites = new Map<string, THREE.Sprite>();
  private readonly flagSprites = new Map<string, THREE.Sprite>();
  private readonly mineHits = new Map<string, number>();
  private pickaxeTier: ToolTier = 0;
  private ownerMode = false;
  private ownerOneHit = true;
  private ownerFly = false;
  private swordTier: ToolTier = 0;

  // Pre-allocated math helpers (zero GC inside animation loop)
  private readonly frustum = new THREE.Frustum();
  private readonly projScreenMatrix = new THREE.Matrix4();
  private readonly camForward = new THREE.Vector3();
  private readonly camPosTmp = new THREE.Vector3();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  // Lightweight particle burst pool for break/place feedback
  private readonly particlePool: Array<{
    mesh: THREE.Mesh;
    vx: number;
    vy: number;
    vz: number;
    life: number;
  }> = [];
  private readonly particleGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);

  // Dropped items that scatter, bounce and gather in a small pile on the ground
  private readonly pickupGroup = new THREE.Group();
  private readonly pickupGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly pickups: Array<{
    mesh: THREE.Mesh;
    itemId: string;
    qty: number;
    vx: number;
    vy: number;
    vz: number;
    settled: boolean;
    bounces: number;
    bob: number;
    bornAt: number;
    baseY: number;
    targetX: number;
    targetZ: number;
  }> = [];

  // Player state (grounded survival only — NO fly mode!)
  private pos = new THREE.Vector3(0.5, getTerrainHeight(0, 6) + 1.05, 6.5);
  private vel = new THREE.Vector3();
  private yaw = 0;
  private pitch = -0.14;
  private grounded = true;
  private movingNow = false;

  // Controls
  private selectedBlock: BlockId = BLOCK_ID.OAK_PLANKS;
  private renderDistance = RENDER_DISTANCE;
  private lookSensitivity = 1.0;
  private timeOfDay: TimeOfDay = 'day';
  private pointerLocked = false;
  private controlsSuspended = false;
  private readonly keys = new Set<string>();
  private mobileMove = { x: 0, z: 0 };
  private mobileJump = false;
  private currentTarget: RaycastHit | null = null;

  // Loop & stats
  private rafId: number | null = null;
  private disposed = false;
  private lastTime = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private statsTimer = 0;
  private lightUpdateTimer = 0;
  private moveBroadcastTimer = 0;
  private chunkStreamTimer = 0;
  private visibleChunkCount = 0;
  private totalBuiltChunks = 0;
  private resizeObserver: ResizeObserver;
  private activeTouchLookId: number | null = null;
  private readonly lookTouchIds = new Set<number>();
  private lastTouchX = 0;
  private lastTouchY = 0;
  private renderScale = 1;
  private lowFpsStreak = 0;
  private readonly nearbyLights: Array<{ src: LightSourcePos; distSq: number }> = [];
  private readonly onViewportResize = (): void => this.handleResize();

  constructor(container: HTMLElement, callbacks: EngineCallbacks, initialIdentity?: { playerId: string; name: string; clanName: string }) {
    this.container = container;
    this.callbacks = callbacks;
    if (initialIdentity) {
      this.localName = initialIdentity.name;
      this.localClan = initialIdentity.clanName;
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9ecdf5);
    // Distance haze: far terrain looks like soft smoke and never pops in
    this.scene.fog = new THREE.Fog(0x9ecdf5, 84, 232);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(72, w / h, 0.1, 180);
    this.camera.rotation.order = 'YXZ';
    this.setRenderDistance(RENDER_DISTANCE);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.isSoftwareGl = detectSoftwareWebGL(this.renderer);
    // Max FPS: render at native 1x on phones so big builds never lag
    this.applyPixelRatio(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    // Block browser pinch-zoom / gestures so multi-finger touches all reach the game
    this.renderer.domElement.style.setProperty('touch-action', 'none');
    this.renderer.domElement.style.setProperty('user-select', 'none');
    this.renderer.domElement.style.setProperty('-webkit-user-select', 'none');
    this.renderer.domElement.style.setProperty('-webkit-touch-callout', 'none');
    container.appendChild(this.renderer.domElement);

    // Subtle RoomEnvironment for balanced material lighting
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();

    // Shared materials from procedural pixel-art atlas
    const atlas = getAtlasBundle();
    this.opaqueMat = new THREE.MeshLambertMaterial({
      map: atlas.texture,
      vertexColors: true,
      side: THREE.FrontSide,
    });
    this.transMat = new THREE.MeshLambertMaterial({
      map: atlas.texture,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.08,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.emissiveMat = new THREE.MeshBasicMaterial({
      map: atlas.texture,
      vertexColors: true,
      side: THREE.FrontSide,
    });

    // Global sky & sun lights
    this.hemiLight = new THREE.HemisphereLight(0xd9efff, 0x5c7244, 0.9);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5e0, 1.4);
    this.sunLight.position.set(60, 95, 45);
    this.scene.add(this.sunLight);

    // Realistic sky dome with gradient, glowing sun, moon and stars
    this.buildSky();

    // Drifting blocky Minecraft clouds
    this.buildClouds();

    // Pooled dynamic point lights for player-placed torches, lanterns, glowstone, lamps
    for (let i = 0; i < this.maxPointLights; i++) {
      // Keep all pooled lights visible at zero intensity so the shader never recompiles
      const pl = new THREE.PointLight(0xffb85c, 0, 16, 1.6);
      pl.visible = true;
      this.scene.add(pl);
      this.lightPool.push(pl);
    }

    // Target block wireframe outline
    const boxGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.008, 1.008, 1.008));
    const boxMat = new THREE.LineBasicMaterial({ color: 0x0b0e12, transparent: true, opacity: 0.85 });
    this.targetBox = new THREE.LineSegments(boxGeo, boxMat);
    this.targetBox.visible = false;
    this.targetBox.renderOrder = 2;
    this.scene.add(this.targetBox);

    // Block breaking crack overlay (hand-made pixel cracks grow with each hit)
    this.crackTextures = [0, 1, 2, 3].map((stage) => makeCrackTexture(stage));
    this.crackMat = new THREE.MeshBasicMaterial({
      map: this.crackTextures[0],
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.crackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.004, 1.004, 1.004), this.crackMat);
    this.crackMesh.visible = false;
    this.crackMesh.renderOrder = 3;
    this.scene.add(this.crackMesh);

    // Local Minecraft avatar for third-person view ('V')
    this.localAvatar = new MinecraftAvatar(initialIdentity?.playerId || 'local', this.localName, this.localClan);
    this.localAvatar.root.visible = false;
    this.scene.add(this.localAvatar.root);

    // First-person tiered 3D Minecraft tool (Pickaxe / Sword / Axe from tools.ts)
    this.heldToolMesh = buildToolMesh('axe', 0);
    this.heldToolMesh.position.set(0.46, -0.34, -0.62);
    this.heldToolMesh.rotation.set(0.28, 0.42, -0.18);
    this.handGroup.add(this.heldToolMesh);
    this.camera.add(this.handGroup);
    this.scene.add(this.camera);

    // Pooled particle cubes for break/place feedback
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.particlePool.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0 });
    }
    this.scene.add(this.pickupGroup);

    this.refreshNearbyChunkQueue();
    this.flushDirtyQueue(6);
    this.applyTimeOfDay(this.timeOfDay);
    this.updateCameraTransform();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    window.addEventListener('resize', this.onViewportResize);
    window.addEventListener('orientationchange', this.onViewportResize);
    document.addEventListener('fullscreenchange', this.onViewportResize);
    window.visualViewport?.addEventListener('resize', this.onViewportResize);
    this.bindEvents();

    this.lastTime = performance.now();
    this.scheduleNextFrame();
  }

  private buildSky(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    this.skyCanvas = canvas;
    this.skyCtx = ctx;
    this.skyTex = tex;

    this.skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(460, 24, 16),
      new THREE.MeshBasicMaterial({
        map: tex,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
        depthTest: false,
        toneMapped: false,
      }),
    );
    this.skyDome.renderOrder = -100;
    this.skyDome.frustumCulled = false;
    this.skyGroup.add(this.skyDome);

    const makeRadial = (size: number, stops: Array<[number, string]>): THREE.CanvasTexture => {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g2 = c.getContext('2d')!;
      const grad = g2.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      for (const [pos, color] of stops) grad.addColorStop(pos, color);
      g2.fillStyle = grad;
      g2.fillRect(0, 0, size, size);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };

    const sunTex = makeRadial(128, [
      [0, 'rgba(255,255,248,1)'],
      [0.16, 'rgba(255,248,205,1)'],
      [0.24, 'rgba(255,232,160,0.75)'],
      [0.5, 'rgba(255,205,120,0.22)'],
      [1, 'rgba(255,190,90,0)'],
    ]);
    this.sunSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: sunTex,
        transparent: true,
        depthWrite: false,
        fog: false,
        toneMapped: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.sunSprite.scale.set(120, 120, 1);
    this.skyGroup.add(this.sunSprite);

    const moonTex = makeRadial(128, [
      [0, 'rgba(245,249,255,1)'],
      [0.3, 'rgba(226,236,255,1)'],
      [0.37, 'rgba(200,220,255,0.4)'],
      [0.7, 'rgba(160,190,255,0.12)'],
      [1, 'rgba(140,170,255,0)'],
    ]);
    this.moonSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: moonTex,
        transparent: true,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }),
    );
    this.moonSprite.scale.set(52, 52, 1);
    this.skyGroup.add(this.moonSprite);

    const starCount = 550;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const az = Math.random() * Math.PI * 2;
      const yy = 0.04 + Math.random() * 0.96;
      const rr = Math.sqrt(Math.max(0, 1 - yy * yy));
      positions[i * 3] = Math.cos(az) * rr * 440;
      positions[i * 3 + 1] = yy * 440;
      positions[i * 3 + 2] = Math.sin(az) * rr * 440;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        color: 0xffffff,
        size: 2.0,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }),
    );
    this.stars.frustumCulled = false;
    this.skyGroup.add(this.stars);

    this.skyGroup.position.copy(this.camera.position);
    this.scene.add(this.skyGroup);
  }

  private drawSkyGradient(): void {
    const ctx = this.skyCtx;
    const toCss = (color: THREE.Color): string => {
      const hex = color.getHexString();
      return hex.startsWith('#') ? hex : `#${hex}`;
    };
    const top = toCss(this.skyTopColor);
    const horizon = toCss(this.skyHorizonColor);
    const mid = toCss(this.skyTopColor.clone().lerp(this.skyHorizonColor, 0.6));
    const g = ctx.createLinearGradient(0, 0, 0, this.skyCanvas.height);
    g.addColorStop(0, top);
    g.addColorStop(0.5, mid);
    g.addColorStop(0.64, horizon);
    g.addColorStop(1, horizon);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.skyCanvas.width, this.skyCanvas.height);
    this.skyTex.needsUpdate = true;
  }

  private buildClouds(): void {
    // One instanced draw call for all clouds (many fewer draw calls on phones)
    const geo = new THREE.BoxGeometry(1, 2.4, 1);
    const clouds = new THREE.InstancedMesh(geo, this.cloudMat, 18);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < 18; i++) {
      const w = 14 + (i % 4) * 8;
      const d = 10 + ((i * 3) % 4) * 6;
      p.set(((i * 37) % 240) - 120, 66 + (i % 3) * 4, ((i * 53) % 240) - 120);
      s.set(w, 1, d);
      m.compose(p, q, s);
      clouds.setMatrixAt(i, m);
    }
    clouds.instanceMatrix.needsUpdate = true;
    clouds.frustumCulled = false;
    this.cloudGroup.add(clouds);
    this.scene.add(this.cloudGroup);
  }

  // Streaming: only build chunks around the player, never the whole giant map.
  // This keeps server/phone work tiny even on a 3072 x 3072 world.
  private refreshNearbyChunkQueue(): void {
    const pcx = Math.floor(this.pos.x / CHUNK_SIZE);
    const pcz = Math.floor(this.pos.z / CHUNK_SIZE);
    const radius = this.renderDistance + 1;
    const radiusSq = radius * radius;
    const dropRadiusSq = (radius + 1) * (radius + 1);

    // Drop queued chunks that are now too far away
    if (this.dirtyQueue.length > 0) {
      const keep: string[] = [];
      for (let i = 0; i < this.dirtyQueue.length; i++) {
        const k = this.dirtyQueue[i];
        const parts = k.split('_');
        const dx = Number(parts[0]) - pcx;
        const dz = Number(parts[1]) - pcz;
        if (dx * dx + dz * dz <= dropRadiusSq) keep.push(k);
        else this.dirtySet.delete(k);
      }
      this.dirtyQueue.length = 0;
      for (let i = 0; i < keep.length; i++) this.dirtyQueue.push(keep[i]);
    }

    // Queue all chunks inside the visible circle (nearest first)
    const entries: Array<{ key: string; distSq: number }> = [];
    for (let cz = pcz - radius; cz <= pcz + radius; cz++) {
      if (cz < MIN_CHUNK || cz > MAX_CHUNK) continue;
      for (let cx = pcx - radius; cx <= pcx + radius; cx++) {
        if (cx < MIN_CHUNK || cx > MAX_CHUNK) continue;
        const dx = cx - pcx;
        const dz = cz - pcz;
        const distSq = dx * dx + dz * dz;
        if (distSq > radiusSq) continue;
        const key = chunkKey(cx, cz);
        if (this.chunkEntries.has(key) || this.dirtySet.has(key)) continue;
        entries.push({ key, distSq });
      }
    }
    if (entries.length === 0) return;
    entries.sort((a, b) => a.distSq - b.distSq);
    for (let i = entries.length - 1; i >= 0; i--) {
      this.dirtyQueue.unshift(entries[i].key);
      this.dirtySet.add(entries[i].key);
    }

    // Free meshes of chunks far outside the view range
    const unloadRadius = radius + 2;
    const unloadRadiusSq = unloadRadius * unloadRadius;
    const toRemove: string[] = [];
    this.chunkEntries.forEach((entry, k) => {
      const dx = entry.cx - pcx;
      const dz = entry.cz - pcz;
      if (dx * dx + dz * dz > unloadRadiusSq) toRemove.push(k);
    });
    for (let i = 0; i < toRemove.length; i++) {
      const k = toRemove[i];
      const entry = this.chunkEntries.get(k);
      if (!entry) continue;
      this.scene.remove(entry.group);
      entry.opaqueMesh?.geometry.dispose();
      entry.transparentMesh?.geometry.dispose();
      entry.emissiveMesh?.geometry.dispose();
      this.chunkEntries.delete(k);
      this.totalBuiltChunks = Math.max(0, this.totalBuiltChunks - 1);
    }
  }

  private enqueueDirty(key: string): void {
    if (this.dirtySet.has(key)) return;
    this.dirtySet.add(key);
    this.dirtyQueue.push(key);
  }

  private enqueueDirtyImmediate(key: string): void {
    if (this.dirtySet.has(key)) {
      const idx = this.dirtyQueue.indexOf(key);
      if (idx > 0) {
        this.dirtyQueue.splice(idx, 1);
        this.dirtyQueue.unshift(key);
      }
      return;
    }
    this.dirtySet.add(key);
    this.dirtyQueue.unshift(key);
  }

  private rebuildChunkMesh(key: string): void {
    const parts = key.split('_');
    const cx = Number(parts[0]);
    const cz = Number(parts[1]);
    if (!Number.isInteger(cx) || !Number.isInteger(cz)) return;

    const geos = buildChunkGeometry(this.world, cx, cz);
    let entry = this.chunkEntries.get(key);
    if (!entry) {
      const group = new THREE.Group();
      group.position.set(cx * CHUNK_SIZE, 0, cz * CHUNK_SIZE);
      const centerX = cx * CHUNK_SIZE + CHUNK_SIZE * 0.5;
      const centerZ = cz * CHUNK_SIZE + CHUNK_SIZE * 0.5;
      entry = {
        cx,
        cz,
        group,
        opaqueMesh: null,
        transparentMesh: null,
        emissiveMesh: null,
        centerX,
        centerZ,
        boundSphere: new THREE.Sphere(new THREE.Vector3(centerX, 32, centerZ), 48),
      };
      this.chunkEntries.set(key, entry);
      this.scene.add(group);
      this.totalBuiltChunks++;
    }

    const swapMesh = (
      current: THREE.Mesh | null,
      geo: THREE.BufferGeometry | null,
      mat: THREE.Material,
      renderOrder: number,
    ): THREE.Mesh | null => {
      if (current) {
        entry!.group.remove(current);
        current.geometry.dispose();
      }
      if (!geo) return null;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.renderOrder = renderOrder;
      entry!.group.add(mesh);
      return mesh;
    };

    entry.opaqueMesh = swapMesh(entry.opaqueMesh, geos.opaque, this.opaqueMat, 0);
    entry.emissiveMesh = swapMesh(entry.emissiveMesh, geos.emissive, this.emissiveMat, 0);
    entry.transparentMesh = swapMesh(entry.transparentMesh, geos.transparent, this.transMat, 1);
  }

  private flushDirtyQueue(budget: number): void {
    let built = 0;
    while (built < budget && this.dirtyQueue.length > 0) {
      const key = this.dirtyQueue.shift()!;
      this.dirtySet.delete(key);
      this.rebuildChunkMesh(key);
      built++;
    }
  }

  private updateChunkVisibility(): void {
    this.camera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);
    this.camera.getWorldDirection(this.camForward);

    const fx = this.camForward.x;
    const fz = this.camForward.z;
    const fLen = Math.hypot(fx, fz);
    const nfx = fLen > 0.001 ? fx / fLen : 0;
    const nfz = fLen > 0.001 ? fz / fLen : -1;

    const maxDist = (this.renderDistance + 0.5) * CHUNK_SIZE;
    const maxDistSq = maxDist * maxDist;
    const px = this.pos.x;
    const pz = this.pos.z;

    let visible = 0;
    this.chunkEntries.forEach((entry) => {
      const dx = entry.centerX - px;
      const dz = entry.centerZ - pz;
      const distSq = dx * dx + dz * dz;

      if (distSq > maxDistSq) {
        entry.group.visible = false;
        return;
      }

      // Only render what is in front of the camera: nothing behind the player
      if (distSq > 14 * 14) {
        const dot = dx * nfx + dz * nfz;
        if (dot < -CHUNK_CULL_PAD) {
          entry.group.visible = false;
          return;
        }
      }

      const inView = this.frustum.intersectsSphere(entry.boundSphere);
      entry.group.visible = inView;
      if (inView) visible++;
    });

    this.visibleChunkCount = visible;
  }

  private updateNearestPointLights(): void {
    const px = this.pos.x;
    const py = this.pos.y + EYE_OFFSET;
    const pz = this.pos.z;
    const maxSearchChunks = 3;
    const pcx = Math.floor(px / CHUNK_SIZE);
    const pcz = Math.floor(pz / CHUNK_SIZE);

    this.nearbyLights.length = 0;
    const nightBoost = this.timeOfDay === 'night' ? 1.2 : this.timeOfDay === 'dusk' ? 0.92 : 0.45;

    for (let cz = pcz - maxSearchChunks; cz <= pcz + maxSearchChunks; cz++) {
      for (let cx = pcx - maxSearchChunks; cx <= pcx + maxSearchChunks; cx++) {
        const list = this.world.chunkLights.get(chunkKey(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const src = list[i];
          const dx = src.x - px;
          const dy = src.y - py;
          const dz = src.z - pz;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq < 34 * 34) this.nearbyLights.push({ src, distSq });
        }
      }
    }

    if (this.nearbyLights.length > this.maxPointLights) {
      this.nearbyLights.sort((a, b) => a.distSq - b.distSq);
    }

    for (let i = 0; i < this.maxPointLights; i++) {
      const pl = this.lightPool[i];
      if (i < this.nearbyLights.length) {
        const src = this.nearbyLights[i].src;
        const def = BLOCKS[src.blockId];
        pl.position.set(src.x, src.y, src.z);
        pl.color.setHex(def?.lightColor ?? 0xffb85c);
        pl.intensity = (def?.lightIntensity ?? 20) * nightBoost;
        pl.distance = def?.lightDistance ?? 15;
        pl.visible = true;
      } else {
        pl.intensity = 0;
        pl.visible = true;
      }
    }
  }

  private spawnBurst(wx: number, wy: number, wz: number, colorHex: number): void {
    let spawned = 0;
    for (let i = 0; i < this.particlePool.length && spawned < 6; i++) {
      const p = this.particlePool[i];
      if (p.life > 0) continue;
      p.life = 0.28 + Math.random() * 0.14;
      p.mesh.position.set(
        wx + 0.5 + (Math.random() - 0.5) * 0.5,
        wy + 0.5 + (Math.random() - 0.5) * 0.5,
        wz + 0.5 + (Math.random() - 0.5) * 0.5,
      );
      (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
      p.mesh.scale.setScalar(1);
      p.mesh.visible = true;
      p.vx = (Math.random() - 0.5) * 3.8;
      p.vy = 1.6 + Math.random() * 2.5;
      p.vz = (Math.random() - 0.5) * 3.8;
      spawned++;
    }
  }

  private updateParticles(dt: number): void {
    for (let i = 0; i < this.particlePool.length; i++) {
      const p = this.particlePool[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.vy -= 14 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.setScalar(Math.max(0.05, p.life * 2.8));
    }
  }

  public dropPickups(wx: number, wy: number, wz: number, drops: Array<{ itemId: string; qty: number }>): void {
    const cx = wx + 0.5;
    const cz = wz + 0.5;
    let idx = 0;
    for (const d of drops) {
      if (!d || !d.itemId || d.qty <= 0) continue;
      const color = PICKUP_COLORS[d.itemId] ?? 0xfacc15;
      const mat = new THREE.MeshLambertMaterial({ color });
      const mesh = new THREE.Mesh(this.pickupGeo, mat);
      const size = 0.34;
      mesh.scale.set(size, size, size);
      mesh.position.set(cx, wy + 0.45, cz);
      this.pickupGroup.add(mesh);
      const ang = (idx / Math.max(1, drops.length)) * Math.PI * 2 + Math.random() * 0.7;
      const spd = 1.5 + Math.random() * 1.8;
      idx++;
      this.pickups.push({
        mesh,
        itemId: d.itemId,
        qty: d.qty,
        vx: Math.cos(ang) * spd,
        vy: 2.6 + Math.random() * 2.0,
        vz: Math.sin(ang) * spd,
        settled: false,
        bounces: 0,
        bob: Math.random() * Math.PI * 2,
        bornAt: performance.now(),
        baseY: wy + 0.6,
        targetX: cx + (Math.random() - 0.5) * 0.9,
        targetZ: cz + (Math.random() - 0.5) * 0.9,
      });
    }
  }

  private updatePickups(dt: number): void {
    if (this.pickups.length === 0) return;
    const px = this.pos.x;
    const py = this.pos.y + 0.9;
    const pz = this.pos.z;
    const now = performance.now();
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      const pos = pk.mesh.position;
      if (!pk.settled) {
        pk.vy -= 20 * dt;
        pos.x += pk.vx * dt;
        pos.y += pk.vy * dt;
        pos.z += pk.vz * dt;
        const footBlockY = Math.floor(pos.y - 0.18);
        if (
          pk.vy <= 0 &&
          isSolidBlock(this.world.getBlock(Math.floor(pos.x), footBlockY, Math.floor(pos.z))) &&
          pos.y <= footBlockY + 1 + 0.18
        ) {
          pos.y = footBlockY + 1 + 0.18;
          pk.bounces++;
          if (pk.bounces >= 2) {
            pk.settled = true;
            pk.baseY = pos.y;
          } else {
            pk.vx *= 0.35;
            pk.vz *= 0.35;
            pk.vy = 1.8 + Math.random() * 1.2;
          }
        }
        if (pos.y < 1.1) {
          pos.y = 1.1;
          pk.settled = true;
          pk.baseY = 1.1;
        }
      } else {
        // All items gather into a small pile on the ground
        pos.x += (pk.targetX - pos.x) * Math.min(1, dt * 4);
        pos.z += (pk.targetZ - pos.z) * Math.min(1, dt * 4);
        pos.y = pk.baseY + 0.06 + Math.sin(now * 0.003 + pk.bob) * 0.05;
        pk.mesh.rotation.y += dt * 1.8;
      }
      if (now - pk.bornAt > 350) {
        const dx = pos.x - px;
        const dy = pos.y - py;
        const dz = pos.z - pz;
        if (dx * dx + dy * dy + dz * dz < 1.6 * 1.6) {
          this.pickupGroup.remove(pk.mesh);
          (pk.mesh.material as THREE.Material).dispose();
          this.pickups.splice(i, 1);
          this.callbacks.onPickupItem?.(pk.itemId, pk.qty);
        }
      }
    }
  }

  // Fast DDA voxel raycast
  private raycastVoxel(): RaycastHit | null {
    this.camera.getWorldDirection(this.camForward);
    this.camPosTmp.set(this.pos.x, this.pos.y + EYE_OFFSET, this.pos.z);

    let x = Math.floor(this.camPosTmp.x);
    let y = Math.floor(this.camPosTmp.y);
    let z = Math.floor(this.camPosTmp.z);

    const dx = this.camForward.x;
    const dy = this.camForward.y;
    const dz = this.camForward.z;

    const stepX = dx > 0 ? 1 : -1;
    const stepY = dy > 0 ? 1 : -1;
    const stepZ = dz > 0 ? 1 : -1;

    const tDeltaX = dx === 0 ? Infinity : Math.abs(1 / dx);
    const tDeltaY = dy === 0 ? Infinity : Math.abs(1 / dy);
    const tDeltaZ = dz === 0 ? Infinity : Math.abs(1 / dz);

    let tMaxX = dx === 0 ? Infinity : ((dx > 0 ? x + 1 - this.camPosTmp.x : this.camPosTmp.x - x) * tDeltaX);
    let tMaxY = dy === 0 ? Infinity : ((dy > 0 ? y + 1 - this.camPosTmp.y : this.camPosTmp.y - y) * tDeltaY);
    let tMaxZ = dz === 0 ? Infinity : ((dz > 0 ? z + 1 - this.camPosTmp.z : this.camPosTmp.z - z) * tDeltaZ);

    let nx = 0;
    let ny = 0;
    let nz = 0;
    let dist = 0;

    const maxReach = this.ownerMode ? 5.5 : REACH_DISTANCE;
    for (let i = 0; i < 64 && dist <= maxReach; i++) {
      const id = this.world.getBlock(x, y, z);
      if (id !== BLOCK_ID.AIR) {
        return { x, y, z, nx, ny, nz, blockId: id };
      }

      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          dist = tMaxX;
          tMaxX += tDeltaX;
          x += stepX;
          nx = -stepX;
          ny = 0;
          nz = 0;
        } else {
          dist = tMaxZ;
          tMaxZ += tDeltaZ;
          z += stepZ;
          nx = 0;
          ny = 0;
          nz = -stepZ;
        }
      } else {
        if (tMaxY < tMaxZ) {
          dist = tMaxY;
          tMaxY += tDeltaY;
          y += stepY;
          nx = 0;
          ny = -stepY;
          nz = 0;
        } else {
          dist = tMaxZ;
          tMaxZ += tDeltaZ;
          z += stepZ;
          nx = 0;
          ny = 0;
          nz = -stepZ;
        }
      }
    }
    return null;
  }

  // Real voice wall-occlusion check: counts opaque solid blocks between two speakers
  public countSolidBlocksBetween(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const dist = Math.hypot(bx - ax, by - ay, bz - az);
    const steps = Math.min(40, Math.ceil(dist * 1.6));
    if (steps <= 1) return 0;
    let lastKey = '';
    let walls = 0;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = Math.floor(ax + (bx - ax) * t);
      const sy = Math.floor(ay + (by - ay) * t);
      const sz = Math.floor(az + (bz - az) * t);
      const k = `${sx},${sy},${sz}`;
      if (k === lastKey) continue;
      lastKey = k;
      if (isOpaqueBlock(this.world.getBlock(sx, sy, sz))) {
        walls++;
        if (walls >= 3) return 3;
      }
    }
    return walls;
  }

  private boxCollides(x: number, y: number, z: number): boolean {
    const minX = Math.floor(x - PLAYER_RADIUS);
    const maxX = Math.floor(x + PLAYER_RADIUS);
    const minY = Math.floor(y);
    const maxY = Math.floor(y + PLAYER_HEIGHT);
    const minZ = Math.floor(z - PLAYER_RADIUS);
    const maxZ = Math.floor(z + PLAYER_RADIUS);

    for (let by = minY; by <= maxY; by++) {
      for (let bz = minZ; bz <= maxZ; bz++) {
        for (let bx = minX; bx <= maxX; bx++) {
          if (isSolidBlock(this.world.getBlock(bx, by, bz))) return true;
        }
      }
    }
    return false;
  }

  private blockOverlapsPlayer(bx: number, by: number, bz: number): boolean {
    const pMinX = this.pos.x - PLAYER_RADIUS;
    const pMaxX = this.pos.x + PLAYER_RADIUS;
    const pMinY = this.pos.y;
    const pMaxY = this.pos.y + PLAYER_HEIGHT;
    const pMinZ = this.pos.z - PLAYER_RADIUS;
    const pMaxZ = this.pos.z + PLAYER_RADIUS;
    return bx < pMaxX && bx + 1 > pMinX && by < pMaxY && by + 1 > pMinY && bz < pMaxZ && bz + 1 > pMinZ;
  }

  private updatePhysics(dt: number): void {
    let moveX = this.mobileMove.x;
    let moveZ = this.mobileMove.z;

    if (!this.controlsSuspended) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    }

    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }

    this.movingNow = len > 0.08;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const sprint = this.keys.has('ControlLeft') || this.keys.has('KeyR');
    const speed = sprint ? SPRINT_SPEED : WALK_SPEED;

    this.vel.x = (moveX * cosY + moveZ * sinY) * speed;
    this.vel.z = (-moveX * sinY + moveZ * cosY) * speed;

    if (this.ownerMode && this.ownerFly) {
      let vy = 0;
      if (!this.controlsSuspended) {
        if (this.keys.has('Space') || this.mobileJump) vy += 8.5;
        if (this.keys.has('ShiftLeft') || this.keys.has('KeyC')) vy -= 8.5;
      }
      this.vel.y = vy;
      this.grounded = false;
    } else {
      this.vel.y -= GRAVITY * dt;
      if (this.vel.y < -38) this.vel.y = -38;
      if (!this.controlsSuspended && (this.keys.has('Space') || this.mobileJump) && this.grounded) {
        this.vel.y = JUMP_VEL;
        this.grounded = false;
      }
    }

    const nextX = Math.max(WORLD_MIN_X + 1, Math.min(WORLD_MAX_X, this.pos.x + this.vel.x * dt));
    if (!this.boxCollides(nextX, this.pos.y, this.pos.z)) this.pos.x = nextX;

    const nextZ = Math.max(WORLD_MIN_Z + 1, Math.min(WORLD_MAX_Z, this.pos.z + this.vel.z * dt));
    if (!this.boxCollides(this.pos.x, this.pos.y, nextZ)) this.pos.z = nextZ;

    const nextY = this.pos.y + this.vel.y * dt;
    if (this.vel.y <= 0) {
      if (this.boxCollides(this.pos.x, nextY, this.pos.z)) {
        this.pos.y = Math.floor(nextY) + 1.001;
        this.vel.y = 0;
        this.grounded = true;
      } else {
        this.pos.y = Math.max(1.01, nextY);
        this.grounded = false;
      }
    } else {
      if (this.boxCollides(this.pos.x, nextY, this.pos.z)) {
        this.vel.y = 0;
      } else {
        this.pos.y = Math.min(CHUNK_HEIGHT + 4, nextY);
      }
    }

    // Update local Minecraft avatar in third-person mode
    this.localAvatar.root.position.copy(this.pos);
    this.localAvatar.root.rotation.y = this.yaw + Math.PI;
    this.localAvatar.animate(dt, this.movingNow, this.pitch);

    // Subtle held-block bob + swing in first-person
    if (this.movingNow) this.handBob += dt * 9.0;
    const bobY = Math.sin(this.handBob) * 0.025;
    const bobX = Math.cos(this.handBob * 0.5) * 0.018;
    let swingRot = 0;
    let swingZ = 0;
    if (this.handSwing > 0) {
      this.handSwing -= dt;
      const p = Math.max(0, this.handSwing / 0.22);
      swingRot = Math.sin(p * Math.PI) * 0.85;
      swingZ = Math.sin(p * Math.PI) * 0.14;
    }
    this.handGroup.visible = !this.thirdPerson;
    this.heldToolMesh.position.set(0.46 + bobX, -0.36 + bobY, -0.62 - swingZ);
    this.heldToolMesh.rotation.set(0.28 - swingRot, 0.58, -0.14 + swingRot * 0.4);

    this.updateCameraTransform();
  }

  private updateCameraTransform(): void {
    this.skyGroup.position.copy(this.camera.position);
    this.euler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.euler);

    if (this.thirdPerson) {
      this.localAvatar.root.visible = true;
      const back = 4.2;
      const cx = this.pos.x + Math.sin(this.yaw) * Math.cos(this.pitch) * back;
      const cy = this.pos.y + EYE_OFFSET + 0.65 - Math.sin(this.pitch) * back * 0.5;
      const cz = this.pos.z + Math.cos(this.yaw) * Math.cos(this.pitch) * back;
      this.camera.position.set(cx, Math.max(GROUND_Y + 0.6, cy), cz);
    } else {
      this.localAvatar.root.visible = false;
      this.camera.position.set(this.pos.x, this.pos.y + EYE_OFFSET, this.pos.z);
    }
  }

  private findAttackablePlayer(): { socketId: string; playerId: string; name: string } | null {
    this.camera.getWorldDirection(this.camForward);
    const ox = this.pos.x;
    const oy = this.pos.y + EYE_OFFSET;
    const oz = this.pos.z;
    let bestDist = this.ownerMode ? 11.0 : 1.1;
    let best: { socketId: string; playerId: string; name: string } | null = null;

    this.remotePlayers.forEach((rp, socketId) => {
      if (!rp.avatar.root.visible) return;
      const tx = rp.avatar.root.position.x - ox;
      const ty = rp.avatar.root.position.y + 1.0 - oy;
      const tz = rp.avatar.root.position.z - oz;
      const dist = Math.hypot(tx, ty, tz);
      if (dist > bestDist || dist < 0.05) return;
      const dot = (tx * this.camForward.x + ty * this.camForward.y + tz * this.camForward.z) / dist;
      if (dot > 0.62) {
        bestDist = dist;
        best = { socketId, playerId: rp.playerId, name: rp.name };
      }
    });
    return best;
  }

  private applyHeldTool(kind: ToolKind, tier: ToolTier): void {
    const key = `${kind}:${tier}`;
    if (key === this.activeToolKey) return;
    this.activeToolKey = key;
    this.handGroup.remove(this.heldToolMesh);
    disposeToolMesh(this.heldToolMesh);
    this.heldToolMesh = buildToolMesh(kind, tier);
    this.heldToolMesh.position.set(0.46, -0.34, -0.62);
    this.heldToolMesh.rotation.set(0.28, 0.42, -0.18);
    this.handGroup.add(this.heldToolMesh);
    this.localAvatar.setHeldTool(kind, tier);
  }

  public setToolTiers(pickaxeTier: ToolTier, swordTier: ToolTier): void {
    const swordUp = swordTier > this.swordTier;
    const pickUp = pickaxeTier > this.pickaxeTier;
    this.pickaxeTier = pickaxeTier;
    this.swordTier = swordTier;
    if (swordUp) this.preferredToolKind = 'sword';
    else if (pickUp) this.preferredToolKind = 'pickaxe';
    else if (pickaxeTier === 0 && swordTier === 0) this.preferredToolKind = 'axe';
    else if (this.preferredToolKind === 'axe') {
      this.preferredToolKind = swordTier >= pickaxeTier ? 'sword' : 'pickaxe';
    }
    const tier = this.preferredToolKind === 'sword' ? swordTier : pickaxeTier;
    this.applyHeldTool(this.preferredToolKind, tier);
  }

  public setOwnerMode(enabled: boolean): void {
    this.ownerMode = enabled;
    if (!enabled) this.ownerFly = false;
  }

  public setOwnerOneHit(enabled: boolean): void {
    this.ownerOneHit = enabled;
  }

  public setOwnerFly(enabled: boolean): void {
    this.ownerFly = this.ownerMode && enabled;
  }

  public teleportTo(x: number, y: number, z: number): void {
    this.pos.set(
      Math.max(WORLD_MIN_X + 2, Math.min(WORLD_MAX_X - 2, x)),
      Math.max(1.5, Math.min(CHUNK_HEIGHT + 2, y)),
      Math.max(WORLD_MIN_Z + 2, Math.min(WORLD_MAX_Z - 2, z)),
    );
    this.vel.set(0, 0, 0);
    this.grounded = false;
  }

  public getRemotePlayerPosition(socketId: string): { x: number; y: number; z: number } | null {
    const rp = this.remotePlayers.get(socketId);
    if (!rp) return null;
    return {
      x: rp.avatar.root.position.x,
      y: rp.avatar.root.position.y,
      z: rp.avatar.root.position.z,
    };
  }

  public upsertSignSprite(sign: SignRecord): void {
    const existing = this.signSprites.get(sign.key);
    if (existing) {
      this.scene.remove(existing);
      existing.material.map?.dispose();
      existing.material.dispose();
      this.signSprites.delete(sign.key);
    }
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 160;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = sign.bgColor || '#3b2410';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, c.width - 10, c.height - 10);
    ctx.fillStyle = sign.color || '#facc15';
    const fs = sign.size === 'sm' ? 28 : sign.size === 'lg' ? 44 : 36;
    ctx.font = `bold ${fs}px "DM Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const words = sign.text.split(' ');
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > c.width - 48 && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    const shown = lines.slice(0, 3);
    const lh = fs + 8;
    const startY = c.height / 2 - ((shown.length - 1) * lh) / 2;
    shown.forEach((l, i) => ctx.fillText(l, c.width / 2, startY + i * lh));

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
    const sp = new THREE.Sprite(mat);
    const scale = sign.size === 'sm' ? 1.5 : sign.size === 'lg' ? 2.8 : 2.1;
    sp.scale.set(scale, scale * (160 / 512), 1);
    sp.position.set(sign.wx + 0.5, sign.wy + 1.15, sign.wz + 0.5);
    this.scene.add(sp);
    this.signSprites.set(sign.key, sp);
  }

  public removeSignSprite(key: string): void {
    const sp = this.signSprites.get(key);
    if (!sp) return;
    this.scene.remove(sp);
    sp.material.map?.dispose();
    sp.material.dispose();
    this.signSprites.delete(key);
  }

  public upsertFlagSprite(flag: FlagRecord): void {
    const existing = this.flagSprites.get(flag.key);
    if (existing) {
      this.scene.remove(existing);
      existing.material.map?.dispose();
      existing.material.dispose();
      this.flagSprites.delete(flag.key);
    }
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 352;
    const ctx = c.getContext('2d')!;
    // Wooden labeled board fitted to the flag cloth shape
    ctx.fillStyle = '#3b2410';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 12;
    ctx.strokeRect(6, 6, c.width - 12, c.height - 12);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(26, 176, 460, 5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const fitFont = (text: string, maxW: number, base: number) => {
      let size = base;
      ctx.font = `bold ${size}px "DM Sans", system-ui, sans-serif`;
      while (size > 18 && ctx.measureText(text).width > maxW) {
        size -= 2;
        ctx.font = `bold ${size}px "DM Sans", system-ui, sans-serif`;
      }
    };

    // Top line: owner username, e.g. "EV Sahibi Xaliq"
    const ownerName = (flag.ownerName || '').trim();
    const topLine = ownerName ? `EV Sahibi ${ownerName}` : 'EV Sahibi';
    fitFont(topLine, 450, 62);
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.strokeText(topLine, 256, 88);
    ctx.fillStyle = '#facc15';
    ctx.fillText(topLine, 256, 88);

    // Bottom line: RED clan name
    const clan = flag.clanName || 'KLAN';
    fitFont(clan, 450, 72);
    ctx.lineWidth = 11;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.strokeText(clan, 256, 262);
    ctx.fillStyle = '#ff3838';
    ctx.fillText(clan, 256, 262);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
    const sp = new THREE.Sprite(mat);
    // Match the cloth box (0.54..1.38 wide, 1.05..1.75 high) on the pole
    sp.scale.set(0.84, 0.58, 1);
    sp.position.set(flag.wx + 0.96, flag.wy + 1.4, flag.wz + 0.5);
    this.scene.add(sp);
    this.flagSprites.set(flag.key, sp);
  }

  public removeFlagSprite(key: string): void {
    const sp = this.flagSprites.get(key);
    if (!sp) return;
    this.scene.remove(sp);
    sp.material.map?.dispose();
    sp.material.dispose();
    this.flagSprites.delete(key);
  }

  public getBlockIdAt(wx: number, wy: number, wz: number): number {
    return this.world.getBlock(wx, wy, wz);
  }

  private showCrack(hit: { x: number; y: number; z: number }, stage: number): void {
    const s = Math.max(0, Math.min(3, stage));
    this.crackKey = `${hit.x},${hit.y},${hit.z}`;
    if (this.crackMat.map !== this.crackTextures[s]) {
      this.crackMat.map = this.crackTextures[s];
      this.crackMat.needsUpdate = true;
    }
    this.crackMesh.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    this.crackMesh.visible = true;
    this.crackPulse = 1;
  }

  private hideCrack(): void {
    this.crackMesh.visible = false;
    this.crackKey = '';
    this.crackPulse = 0;
  }

  public breakTarget(): void {
    this.handSwing = 0.22;
    this.localAvatar.triggerSwing();
    this.callbacks.onSwing?.();

    const targetPlayer = this.findAttackablePlayer();
    if (targetPlayer) {
      if (this.swordTier > 0) this.applyHeldTool('sword', this.swordTier);
      sfx.playHit();
      this.callbacks.onAttackPlayer?.(targetPlayer.socketId, targetPlayer.playerId, targetPlayer.name);
      return;
    }

    const hit = this.currentTarget ?? this.raycastVoxel();
    if (!hit) return;
    if (this.pickaxeTier > 0) this.applyHeldTool('pickaxe', this.pickaxeTier);
    const def = BLOCKS[hit.blockId];
    const hitKey = `${hit.x},${hit.y},${hit.z}`;
    const instantOwnerBreak = this.ownerMode && this.ownerOneHit;
    const diamondSword = this.swordTier >= 3; // Best sword in the game breaks every block
    if (!instantOwnerBreak) {
      if (def?.unbreakable) {
        sfx.playPickaxeClink(false);
        return;
      }

      if (!diamondSword) {
        // Strong door requires a strong sword!
        if (def?.requiresSwordTier && this.swordTier < def.requiresSwordTier) {
          sfx.playLocked();
          this.callbacks.onMineDenied?.('Çelik qapını yalnız Almaz Qılınc qırır!');
          return;
        }

        // Stone & Ores require Iron+ / Gold+ Pickaxe
        if (def?.minPickaxeTier && this.pickaxeTier < def.minPickaxeTier) {
          sfx.playPickaxeClink(false);
          this.callbacks.onMineDenied?.(
            def.minPickaxeTier >= 2
              ? 'Qızıl mədəni üçün Qızıl və ya Almaz Kazma al!'
              : 'Daş qırmaq üçün Marketdən Dəmir Kazma al!',
          );
          return;
        }
      }

      // Multi-hit hardness: dirt/wood = 1 hit, stone = 2 hits, hard blocks = 3 hits
      const needed = Math.max(1, def?.hardness ?? 1);
      if (needed > 1) {
        const prevHits = (this.mineHits.get(hitKey) ?? 0) + 1;
        if (prevHits < needed) {
          this.mineHits.set(hitKey, prevHits);
          const stage = Math.min(3, Math.floor((prevHits / needed) * 4));
          this.showCrack(hit, stage);
          sfx.playBreak('stone');
          this.spawnBurst(hit.x, hit.y, hit.z, def?.color ?? 0xffffff);
          return;
        }
        this.mineHits.delete(hitKey);
      }
    } else {
      this.mineHits.delete(hitKey);
    }
    this.hideCrack();

    const prevId = hit.blockId;
    const dirty = this.world.setBlock(hit.x, hit.y, hit.z, BLOCK_ID.AIR);
    if (dirty.length > 0) {
      if (prevId === BLOCK_ID.FRUIT) sfx.playEat();
      else if (prevId === BLOCK_ID.GLASS) sfx.playBreak('glass');
      else if (prevId === BLOCK_ID.STONE || prevId === BLOCK_ID.COBBLESTONE || prevId === BLOCK_ID.ORE_SILVER || prevId === BLOCK_ID.ORE_GOLD) sfx.playBreak('stone');
      else if (prevId === BLOCK_ID.GRASS || prevId === BLOCK_ID.DIRT || prevId === BLOCK_ID.LEAVES || prevId === BLOCK_ID.FARMLAND) sfx.playBreak('dirt');
      else if (prevId >= BLOCK_ID.WHEAT_0 && prevId <= BLOCK_ID.POTATO_2) sfx.playBreak('dirt');
      else sfx.playBreak('wood');

      if (prevId === BLOCK_ID.ORE_SILVER) {
        this.dropPickups(hit.x, hit.y, hit.z, [{ itemId: 'silver', qty: 1 }]);
        this.callbacks.onOreMined?.(hit.x, hit.y, hit.z, 'silver');
      } else if (prevId === BLOCK_ID.ORE_GOLD) {
        this.dropPickups(hit.x, hit.y, hit.z, [{ itemId: 'gold', qty: 1 }]);
        this.callbacks.onOreMined?.(hit.x, hit.y, hit.z, 'gold');
      } else if (prevId === BLOCK_ID.ORE_DIAMOND) {
        this.dropPickups(hit.x, hit.y, hit.z, [{ itemId: 'diamond', qty: 1 }]);
        this.callbacks.onOreMined?.(hit.x, hit.y, hit.z, 'diamond');
      }

      if (prevId === BLOCK_ID.SIGN) this.removeSignSprite(hitKey);
      if (prevId === BLOCK_ID.CLAN_FLAG) this.removeFlagSprite(hitKey);

      this.spawnBurst(hit.x, hit.y, hit.z, def?.color ?? 0xffffff);
      this.spawnBurst(hit.x, hit.y, hit.z, def?.color ?? 0xffffff);
      for (const k of dirty) this.enqueueDirtyImmediate(k);
      this.flushDirtyQueue(dirty.length);
      this.updateNearestPointLights();
      this.callbacks.onBlockChanged(hit.x, hit.y, hit.z, prevId, BLOCK_ID.AIR, dirty);
    }
  }

  public applyKnockback(dirX: number, dirZ: number): void {
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = this.pos.x + (dirX / len) * 1.1;
    const nz = this.pos.z + (dirZ / len) * 1.1;
    if (!this.boxCollides(nx, this.pos.y, this.pos.z)) this.pos.x = Math.max(WORLD_MIN_X + 1, Math.min(WORLD_MAX_X, nx));
    if (!this.boxCollides(this.pos.x, this.pos.y, nz)) this.pos.z = Math.max(WORLD_MIN_Z + 1, Math.min(WORLD_MAX_Z, nz));
    this.vel.y = Math.max(this.vel.y, 5.2);
    this.grounded = false;
  }

  public placeTarget(): void {
    const hit = this.currentTarget ?? this.raycastVoxel();
    if (!hit) return;

    // Interacting with existing Chest or Sign opens its UI!
    if (hit.blockId === BLOCK_ID.CHEST || hit.blockId === BLOCK_ID.BIG_CHEST) {
      sfx.playChest();
      this.callbacks.onOpenChest?.(hit.x, hit.y, hit.z);
      return;
    }
    if (hit.blockId === BLOCK_ID.SIGN) {
      this.callbacks.onEditSign?.(hit.x, hit.y, hit.z);
      return;
    }

    // Wooden and steel doors open and close when tapped
    if (
      hit.blockId === BLOCK_ID.WOOD_DOOR ||
      hit.blockId === BLOCK_ID.WOOD_DOOR_OPEN ||
      hit.blockId === BLOCK_ID.LOCKED_DOOR ||
      hit.blockId === BLOCK_ID.LOCKED_DOOR_OPEN
    ) {
      const nextId =
        hit.blockId === BLOCK_ID.WOOD_DOOR
          ? BLOCK_ID.WOOD_DOOR_OPEN
          : hit.blockId === BLOCK_ID.WOOD_DOOR_OPEN
            ? BLOCK_ID.WOOD_DOOR
            : hit.blockId === BLOCK_ID.LOCKED_DOOR
              ? BLOCK_ID.LOCKED_DOOR_OPEN
              : BLOCK_ID.LOCKED_DOOR;
      this.handSwing = 0.22;
      this.localAvatar.triggerSwing();
      this.callbacks.onSwing?.();
      const dirtyDoor = this.world.setBlock(hit.x, hit.y, hit.z, nextId);
      if (dirtyDoor.length > 0) {
        sfx.playPlace();
        for (const k of dirtyDoor) this.enqueueDirtyImmediate(k);
        this.flushDirtyQueue(dirtyDoor.length);
        this.callbacks.onBlockChanged(hit.x, hit.y, hit.z, hit.blockId, nextId, dirtyDoor);
      }
      return;
    }

    if (this.callbacks.canPlaceBlock && !this.callbacks.canPlaceBlock(this.selectedBlock)) {
      sfx.playLocked();
      this.callbacks.onMineDenied?.('Bu blok pulla alınır — Marketdən almaq lazımdır!');
      return;
    }

    const tx = hit.x + hit.nx;
    const ty = hit.y + hit.ny;
    const tz = hit.z + hit.nz;
    if (!this.world.isInsideWorld(tx, ty, tz)) return;

    const def = BLOCKS[this.selectedBlock];
    if (def?.solid && this.blockOverlapsPlayer(tx, ty, tz)) {
      // Jump-pillar: while in the air, allow placing a block right under the feet and step onto it
      const underFeet = !this.grounded
        && Math.abs(tx + 0.5 - this.pos.x) <= 0.7
        && Math.abs(tz + 0.5 - this.pos.z) <= 0.7
        && ty + 1 > this.pos.y
        && ty < this.pos.y + PLAYER_HEIGHT;
      if (!underFeet) return;
      this.pos.y = ty + 1.001;
      this.vel.y = 0;
    }

    this.handSwing = 0.22;
    this.localAvatar.triggerSwing();
    this.callbacks.onSwing?.();

    const prevId = this.world.getBlock(tx, ty, tz);
    const dirty = this.world.setBlock(tx, ty, tz, this.selectedBlock);
    if (dirty.length > 0) {
      sfx.playPlace();
      this.spawnBurst(tx, ty, tz, def?.color ?? 0xffffff);
      for (const k of dirty) this.enqueueDirtyImmediate(k);
      this.flushDirtyQueue(dirty.length);
      this.updateNearestPointLights();
      this.callbacks.onBlockChanged(tx, ty, tz, prevId, this.selectedBlock, dirty);
    }
  }

  // Apply remote player's block edit (idempotent, never re-emits!)
  public setRemoteBlock(wx: number, wy: number, wz: number, blockId: number): void {
    const dirty = this.world.setBlock(wx, wy, wz, blockId);
    if (dirty.length > 0) {
      for (const k of dirty) this.enqueueDirtyImmediate(k);
      this.flushDirtyQueue(dirty.length);
      this.updateNearestPointLights();
    }
  }

  // Remote multiplayer avatar management
  public hasRemotePlayer(socketId: string): boolean {
    return this.remotePlayers.has(socketId);
  }

  public getRemotePlayerIds(): string[] {
    return Array.from(this.remotePlayers.keys());
  }

  public upsertRemotePlayer(p: RemotePlayerPayload): void {
    if (!p || !p.socketId) return;
    const skinKey = p.skin || '';
    const colors = skinKey ? parseAvatarColors(skinKey, p.playerId) : undefined;
    let entry = this.remotePlayers.get(p.socketId);
    if (!entry) {
      const avatar = new MinecraftAvatar(p.playerId, p.name, p.clanName, colors);
      avatar.root.position.set(p.x, p.y, p.z);
      this.scene.add(avatar.root);
      entry = {
        avatar,
        playerId: p.playerId,
        name: p.name,
        clanName: p.clanName,
        skinKey,
        targetPos: new THREE.Vector3(p.x, p.y, p.z),
        velocity: new THREE.Vector3(),
        lastMoveAt: performance.now(),
        targetYaw: p.yaw,
        targetPitch: p.pitch,
        moving: p.moving,
        speaking: p.speaking,
      };
      this.remotePlayers.set(p.socketId, entry);
    } else {
      if (entry.name !== p.name || entry.clanName !== p.clanName) {
        entry.name = p.name;
        entry.clanName = p.clanName;
        entry.avatar.updateNameTag(p.clanName, p.name, p.speaking);
      }
      // Do NOT snap backward on stale periodic player:sync packets when fresh move packets are flowing
      if (performance.now() - entry.lastMoveAt > 900) {
        entry.targetPos.set(p.x, p.y, p.z);
        entry.velocity.set(0, 0, 0);
        entry.lastMoveAt = performance.now();
        entry.targetYaw = p.yaw;
        entry.targetPitch = p.pitch;
        entry.moving = p.moving;
      }
      entry.speaking = p.speaking;
      if (skinKey !== entry.skinKey) {
        entry.skinKey = skinKey;
        if (colors) entry.avatar.applyColors(colors);
      }
    }
  }

  public moveRemotePlayer(socketId: string, x: number, y: number, z: number, yaw: number, pitch: number, moving: boolean, speaking?: boolean): void {
    const entry = this.remotePlayers.get(socketId);
    if (!entry) return;
    const now = performance.now();
    const dtMove = (now - entry.lastMoveAt) / 1000;
    if (dtMove > 0.008 && dtMove < 0.6) {
      const vx = (x - entry.targetPos.x) / dtMove;
      const vy = (y - entry.targetPos.y) / dtMove;
      const vz = (z - entry.targetPos.z) / dtMove;
      // Ignore teleport-sized jumps
      if (Math.abs(vx) < 16 && Math.abs(vz) < 16 && Math.abs(vy) < 20) {
        entry.velocity.set(vx, vy, vz);
      } else {
        entry.velocity.set(0, 0, 0);
      }
    }
    entry.lastMoveAt = now;
    entry.targetPos.set(x, y, z);
    entry.targetYaw = yaw;
    entry.targetPitch = pitch;
    entry.moving = moving;
    if (typeof speaking === 'boolean' && entry.speaking !== speaking) {
      entry.speaking = speaking;
      entry.avatar.updateNameTag(entry.clanName, entry.name, speaking);
    }
  }

  public swingRemotePlayer(socketId: string): void {
    this.remotePlayers.get(socketId)?.avatar.triggerSwing();
  }

  // Instant knockback feedback on the attacker's screen, before the victim's next packet arrives.
  public knockbackRemotePlayer(socketId: string, dirX: number, dirZ: number): void {
    const entry = this.remotePlayers.get(socketId);
    if (!entry) return;
    const len = Math.hypot(dirX, dirZ) || 1;
    const kx = (dirX / len) * 1.1;
    const kz = (dirZ / len) * 1.1;
    entry.targetPos.x += kx;
    entry.targetPos.z += kz;
    entry.avatar.root.position.x += kx;
    entry.avatar.root.position.z += kz;
  }

  public removeRemotePlayer(socketId: string): void {
    const entry = this.remotePlayers.get(socketId);
    if (!entry) return;
    this.scene.remove(entry.avatar.root);
    entry.avatar.dispose();
    this.remotePlayers.delete(socketId);
  }

  public updateLocalIdentity(name: string, clanName: string): void {
    this.localName = name;
    this.localClan = clanName;
    this.localAvatar.updateNameTag(clanName, name, false);
  }

  public setLocalAvatarColors(colors: AvatarColors): void {
    this.localAvatar.applyColors(colors);
  }

  public getPlayerPosition(): { x: number; y: number; z: number } {
    return { x: this.pos.x, y: this.pos.y, z: this.pos.z };
  }

  // Find a safe terrain spawn 150 blocks away from the nearby player.
  public spawnNearPlayer(
    ax: number,
    ay: number,
    az: number,
    forceMountain?: boolean,
  ): { x: number; y: number; z: number; yaw: number; pitch: number } {
    const MOUNTAIN_Y = 34;
    const anchorTerrainH = getTerrainHeight(Math.floor(ax), Math.floor(az));
    const onMountain = Boolean(forceMountain) || ay >= MOUNTAIN_Y || anchorTerrainH >= MOUNTAIN_Y;
    const minR = 150;
    const maxR = 150;

    let best: { x: number; y: number; z: number; score: number } | null = null;
    const samples = onMountain ? 64 : 40;
    const baseAngle = Math.random() * Math.PI * 2;

    for (let i = 0; i < samples; i++) {
      const angle = baseAngle + (i / samples) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const dist = minR + Math.random() * (maxR - minR);
      const wx = Math.floor(ax + Math.cos(angle) * dist);
      const wz = Math.floor(az + Math.sin(angle) * dist);
      if (wx < WORLD_MIN_X + 6 || wx > WORLD_MAX_X - 6 || wz < WORLD_MIN_Z + 6 || wz > WORLD_MAX_Z - 6) {
        continue;
      }

      const th = getTerrainHeight(wx, wz);
      let groundY = th;
      for (let y = Math.min(CHUNK_HEIGHT - 3, th + 12); y >= 1; y--) {
        const bid = this.world.getBlock(wx, y, wz);
        if (bid === BLOCK_ID.LEAVES || bid === BLOCK_ID.FRUIT) continue;
        if (isSolidBlock(bid)) {
          groundY = y;
          break;
        }
      }

      const spawnY = groundY + 1;
      if (isSolidBlock(this.world.getBlock(wx, spawnY, wz)) || isSolidBlock(this.world.getBlock(wx, spawnY + 1, wz))) {
        continue;
      }

      let score = th < MOUNTAIN_Y ? 100 : 20;
      score -= Math.abs(th - GROUND_Y) * 1.4;
      if (groundY === th) score += 12;
      if (!best || score > best.score) {
        best = { x: wx + 0.5, y: spawnY + 0.05, z: wz + 0.5, score };
      }
    }

    if (best) {
      this.pos.set(best.x, best.y, best.z);
    } else {
      const fallbackDist = 150;
      const fx = Math.max(WORLD_MIN_X + 6, Math.min(WORLD_MAX_X - 6, Math.floor(ax + fallbackDist)));
      const fz = Math.max(WORLD_MIN_Z + 6, Math.min(WORLD_MAX_Z - 6, Math.floor(az)));
      this.pos.set(fx + 0.5, getTerrainHeight(fx, fz) + 1.05, fz + 0.5);
    }

    this.yaw = Math.atan2(-(ax - this.pos.x), -(az - this.pos.z));
    this.pitch = onMountain ? 0.04 : -0.06;
    this.vel.set(0, 0, 0);
    this.grounded = true;
    this.updateCameraTransform();
    return { x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.yaw, pitch: this.pitch };
  }

  // Smart safe respawn around a saved bed coordinate (even if bed is broken or covered with blocks!)
  public spawnSafelyNear(bx: number, by: number, bz: number): void {
    const isSafe = (x: number, y: number, z: number): boolean => {
      if (!this.world.isInsideWorld(x, y, z) || y < 1) return false;
      const feet = this.world.getBlock(x, y, z);
      const head = this.world.getBlock(x, y + 1, z);
      const below = this.world.getBlock(x, y - 1, z);
      return !isSolidBlock(feet) && !isSolidBlock(head) && (isSolidBlock(below) || y <= GROUND_Y + 1);
    };

    const ix = Math.floor(bx);
    const iy = Math.max(GROUND_Y + 1, Math.floor(by));
    const iz = Math.floor(bz);

    if (isSafe(ix, iy, iz)) {
      this.pos.set(ix + 0.5, iy + 0.05, iz + 0.5);
      this.vel.set(0, 0, 0);
      this.updateCameraTransform();
      return;
    }

    // Spiral outward up to radius 6 to find clear standing ground near the bed/house
    for (let r = 1; r <= 6; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          for (let dy = 0; dy <= 5; dy++) {
            if (isSafe(ix + dx, iy + dy, iz + dz)) {
              this.pos.set(ix + dx + 0.5, iy + dy + 0.05, iz + dz + 0.5);
              this.vel.set(0, 0, 0);
              this.updateCameraTransform();
              return;
            }
          }
          for (let dy = -1; dy >= -4; dy--) {
            if (isSafe(ix + dx, iy + dy, iz + dz)) {
              this.pos.set(ix + dx + 0.5, iy + dy + 0.05, iz + dz + 0.5);
              this.vel.set(0, 0, 0);
              this.updateCameraTransform();
              return;
            }
          }
        }
      }
    }

    // Fallback: safely stand above exact X/Z on top of whatever blocks exist
    let topY = GROUND_Y + 1;
    for (let y = CHUNK_HEIGHT - 2; y >= 1; y--) {
      if (isSolidBlock(this.world.getBlock(ix, y, iz))) {
        topY = y + 1;
        break;
      }
    }
    this.pos.set(ix + 0.5, topY + 0.05, iz + 0.5);
    this.vel.set(0, 0, 0);
    this.updateCameraTransform();
  }

  public spawnAwayFromCurrent(distance: number): void {
    const angle = Math.random() * Math.PI * 2;
    const x = Math.max(WORLD_MIN_X + 8, Math.min(WORLD_MAX_X - 8, this.pos.x + Math.cos(angle) * distance));
    const z = Math.max(WORLD_MIN_Z + 8, Math.min(WORLD_MAX_Z - 8, this.pos.z + Math.sin(angle) * distance));
    this.spawnSafelyNear(x, getTerrainHeight(x, z) + 1, z);
  }

  private pickTargetBlock(): void {
    const hit = this.currentTarget ?? this.raycastVoxel();
    if (!hit) return;
    const def = BLOCKS[hit.blockId];
    if (def && !def.hidden) {
      this.selectedBlock = hit.blockId as BlockId;
      this.syncHandBlockColor();
      this.callbacks.onPickBlock(hit.blockId as BlockId);
    }
  }

  private syncHandBlockColor(): void {
    // First-person held item is always the wood & steel axe — keep its materials unchanged.
  }

  public setSelectedBlock(id: BlockId): void {
    this.selectedBlock = id;
    this.syncHandBlockColor();
  }

  public setLookSensitivity(val: number): void {
    this.lookSensitivity = Math.max(0.4, Math.min(2.2, val));
  }

  public toggleThirdPerson(): boolean {
    this.thirdPerson = !this.thirdPerson;
    this.updateCameraTransform();
    return this.thirdPerson;
  }

  public setControlsSuspended(suspended: boolean): void {
    this.controlsSuspended = suspended;
    if (suspended) {
      this.keys.clear();
      this.mobileMove.x = 0;
      this.mobileMove.z = 0;
      this.mobileJump = false;
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock();
      }
    }
  }

  public requestPointerLock(): void {
    if (this.controlsSuspended) return;
    try {
      this.renderer.domElement.requestPointerLock?.();
    } catch {
      // Ignore in restricted frames
    }
  }

  public setRenderDistance(chunks: number): void {
    this.renderDistance = Math.max(3, Math.min(RENDER_DISTANCE, Math.round(chunks)));
    const maxDist = this.renderDistance * CHUNK_SIZE;
    // Sky dome sits at radius 460, so the far plane must stay beyond it
    this.camera.far = Math.max(700, maxDist + 120);
    this.camera.updateProjectionMatrix();
    if (this.scene.fog instanceof THREE.Fog) {
      // Fog finishes before the newest chunks appear, so they fade in from the haze
      this.scene.fog.near = maxDist * 0.34;
      this.scene.fog.far = maxDist - 8;
    }
  }

  // Real-time synchronized sky cycle identical for EVERY player worldwide (12-minute cycle)
  private updateGlobalDayCycle(): void {
    const CYCLE_MS = 12 * 60 * 1000;
    const phase = (Date.now() % CYCLE_MS) / CYCLE_MS; // 0..1 (0 = dawn, 0.25 = noon, 0.5 = dusk, 0.75 = midnight)
    const angle = phase * Math.PI * 2;
    const elev = Math.sin(angle); // -1..1

    const mode: TimeOfDay = elev > 0.22 ? 'day' : elev > -0.18 ? 'dusk' : 'night';
    this.timeOfDay = mode;

    // Sun travels across the sky from east to west
    const sx = Math.cos(angle) * 0.86;
    const sy = elev;
    const sz = -0.5;
    const inv = 1 / Math.hypot(sx, sy, sz);
    this.skySunDir.set(sx * inv, sy * inv, sz * inv);

    const tDayRaw = Math.max(0, Math.min(1, (elev + 0.12) / 0.44));
    const tDay = tDayRaw * tDayRaw * (3 - 2 * tDayRaw);
    const tDusk = Math.max(0, 1 - Math.abs(elev) / 0.3);

    // Bright sunny blue day, warm orange sunset, deep starry night
    this.skyTopColor.copy(SKY_NIGHT_TOP).lerp(SKY_DAY_TOP, tDay).lerp(SKY_DUSK_TOP, tDusk * 0.78);
    this.skyHorizonColor.copy(SKY_NIGHT_HORIZON).lerp(SKY_DAY_HORIZON, tDay).lerp(SKY_DUSK_HORIZON, tDusk * 0.85);

    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.skyHorizonColor);
    }
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(this.skyHorizonColor);
    }
    this.drawSkyGradient();

    // Sun and moon sit at opposite sides of the sky
    this.sunSprite.position.copy(this.skySunDir).multiplyScalar(420);
    this.moonSprite.position.copy(this.skySunDir).multiplyScalar(-420);
    const sunMat = this.sunSprite.material as THREE.SpriteMaterial;
    const sunShow = Math.max(0, Math.min(1, (elev + 0.14) / 0.2));
    this.sunSprite.visible = sunShow > 0.01;
    sunMat.opacity = sunShow;
    sunMat.color.copy(WHITE_COLOR).lerp(DUSK_SUN_COLOR, tDusk * 0.85);
    const moonMat = this.moonSprite.material as THREE.SpriteMaterial;
    const moonShow = Math.max(0, Math.min(1, (-elev + 0.08) / 0.24));
    this.moonSprite.visible = moonShow > 0.01;
    moonMat.opacity = moonShow * 0.95;

    const starMat = this.stars.material as THREE.PointsMaterial;
    const starShow = Math.max(0, Math.min(1, (-elev - 0.02) / 0.28));
    starMat.opacity = starShow * 0.95;
    this.stars.visible = starShow > 0.02;

    // Bright daylight from the sun, soft blue moonlight at night
    this.hemiLight.intensity = 0.3 + tDay * 0.9;
    this.hemiLight.color.copy(NIGHT_HEMI).lerp(DAY_HEMI, tDay);
    this.hemiLight.groundColor.copy(NIGHT_GROUND).lerp(DAY_GROUND, tDay);
    this.sunLight.intensity = 0.3 + tDay * 1.55;
    this.sunLight.color.copy(NIGHT_SUN_LIGHT).lerp(DAY_SUN_LIGHT, tDay).lerp(DUSK_SUN_LIGHT, tDusk * 0.7);
    // Day: light from the sun. Night: light from the moon (always from above)
    const flip = elev >= 0 ? 1 : -1;
    this.sunLight.position.set(
      this.skySunDir.x * flip * 100,
      Math.max(0.25, this.skySunDir.y * flip) * 100,
      this.skySunDir.z * flip * 100,
    );

    this.cloudMat.color.copy(NIGHT_CLOUD).lerp(DAY_CLOUD, tDay).lerp(DUSK_CLOUD, tDusk * 0.6);
    this.cloudMat.opacity = 0.32 + tDay * 0.5;
    this.cloudGroup.visible = tDay > 0.18 || tDusk > 0.3;
  }

  public applyTimeOfDay(_mode: TimeOfDay): void {
    this.updateGlobalDayCycle();
    this.updateNearestPointLights();
  }

  public setMobileMove(x: number, z: number): void {
    this.mobileMove.x = x;
    this.mobileMove.z = z;
  }

  public setMobileJump(active: boolean): void {
    this.mobileJump = active;
  }

  public loadDeltas(deltas: ChunkDeltaMap): void {
    const touched = this.world.applySerializedDeltas(deltas);
    this.chunkEntries.forEach((_entry, key) => {
      if (touched.includes(key)) {
        this.enqueueDirtyImmediate(key);
        const [cx, cz] = key.split('_').map(Number);
        if (cx > MIN_CHUNK) this.enqueueDirty(chunkKey(cx - 1, cz));
        if (cx < MAX_CHUNK) this.enqueueDirty(chunkKey(cx + 1, cz));
        if (cz > MIN_CHUNK) this.enqueueDirty(chunkKey(cx, cz - 1));
        if (cz < MAX_CHUNK) this.enqueueDirty(chunkKey(cx, cz + 1));
      } else {
        this.enqueueDirty(key);
      }
    });
    this.flushDirtyQueue(16);
    this.updateNearestPointLights();
  }

  // Merge shared cloud world on top of local deltas (keeps local-only edits too)
  public mergeDeltas(deltas: ChunkDeltaMap): void {
    const touched = this.world.mergeSerializedDeltas(deltas);
    if (touched.length === 0) return;
    this.chunkEntries.forEach((_entry, key) => {
      if (touched.includes(key)) {
        this.enqueueDirtyImmediate(key);
        const [cx, cz] = key.split('_').map(Number);
        if (cx > MIN_CHUNK) this.enqueueDirty(chunkKey(cx - 1, cz));
        if (cx < MAX_CHUNK) this.enqueueDirty(chunkKey(cx + 1, cz));
        if (cz > MIN_CHUNK) this.enqueueDirty(chunkKey(cx, cz - 1));
        if (cz < MAX_CHUNK) this.enqueueDirty(chunkKey(cx, cz + 1));
      }
    });
    this.flushDirtyQueue(16);
    this.updateNearestPointLights();
  }

  public exportChunkDeltas(): ChunkDeltaMap {
    return this.world.exportSerializedDeltas();
  }

  // Build nearby chunks ahead of time so the world looks complete when the player enters
  public preloadStep(maxBuilds = 3): void {
    this.refreshNearbyChunkQueue();
    this.flushDirtyQueue(maxBuilds);
  }

  public getChunkLoadProgress(): number {
    const pcx = Math.floor(this.pos.x / CHUNK_SIZE);
    const pcz = Math.floor(this.pos.z / CHUNK_SIZE);
    const radius = this.renderDistance;
    const rSq = radius * radius;
    let total = 0;
    let built = 0;
    for (let cz = pcz - radius; cz <= pcz + radius; cz++) {
      if (cz < MIN_CHUNK || cz > MAX_CHUNK) continue;
      for (let cx = pcx - radius; cx <= pcx + radius; cx++) {
        if (cx < MIN_CHUNK || cx > MAX_CHUNK) continue;
        const dx = cx - pcx;
        const dz = cz - pcz;
        if (dx * dx + dz * dz > rSq) continue;
        total++;
        if (this.chunkEntries.has(chunkKey(cx, cz))) built++;
      }
    }
    return total === 0 ? 1 : built / total;
  }

  public getChunkDeltaMap(key: string): Map<number, number> {
    const existing = this.world.deltas.get(key);
    return existing ? new Map(existing) : new Map();
  }

  public teleportHome(): void {
    const sy = getTerrainHeight(0, 6);
    this.pos.set(0.5, sy + 1.05, 6.5);
    this.vel.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = -0.12;
    this.updateCameraTransform();
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.controlsSuspended) return;
    if (e.code === 'KeyV' && !e.repeat) this.toggleThirdPerson();
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.pointerLocked || this.controlsSuspended) return;
    const sens = 0.0022 * this.lookSensitivity;
    this.yaw -= e.movementX * sens;
    this.pitch -= e.movementY * sens;
    const limit = Math.PI * 0.49;
    if (this.pitch > limit) this.pitch = limit;
    if (this.pitch < -limit) this.pitch = -limit;
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.controlsSuspended) return;
    if (e.target !== this.renderer.domElement) return;
    if (!this.pointerLocked) {
      this.requestPointerLock();
      return;
    }
    if (e.button === 0) this.breakTarget();
    else if (e.button === 2) this.placeTarget();
    else if (e.button === 1) {
      e.preventDefault();
      this.pickTargetBlock();
    }
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (e.target === this.renderer.domElement) e.preventDefault();
  };

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.callbacks.onPointerLockChange(this.pointerLocked);
  };

  private onTouchStart = (e: TouchEvent): void => {
    if (this.controlsSuspended) return;
    // Stop Safari pinch-zoom / scroll gestures so every finger reaches the game
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      this.lookTouchIds.add(e.changedTouches[i].identifier);
    }
    if (this.activeTouchLookId !== null && this.lookTouchIds.has(this.activeTouchLookId)) return;
    this.activeTouchLookId = null;
    // Any finger on the free view area rotates the camera, also while other
    // fingers hold move / jump / break / place buttons.
    const t = e.changedTouches[0] ?? null;
    if (t) {
      this.activeTouchLookId = t.identifier;
      this.lastTouchX = t.clientX;
      this.lastTouchY = t.clientY;
    }
  };

  private onTouchMove = (e: TouchEvent): void => {
    if (this.controlsSuspended || this.activeTouchLookId === null) return;
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.activeTouchLookId) {
        const rawDx = t.clientX - this.lastTouchX;
        const rawDy = t.clientY - this.lastTouchY;
        this.lastTouchX = t.clientX;
        this.lastTouchY = t.clientY;
        const delta = screenDeltaToGame(rawDx, rawDy);
        const sens = 0.0046 * this.lookSensitivity;
        this.yaw -= delta.x * sens;
        this.pitch -= delta.y * sens;
        const limit = Math.PI * 0.49;
        if (this.pitch > limit) this.pitch = limit;
        if (this.pitch < -limit) this.pitch = -limit;
      }
    }
  };

  private onTouchEnd = (e: TouchEvent): void => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      this.lookTouchIds.delete(e.changedTouches[i].identifier);
    }
    if (this.activeTouchLookId === null || this.lookTouchIds.has(this.activeTouchLookId)) return;
    // The active look finger lifted: hand over only to another finger that is on the canvas
    this.activeTouchLookId = null;
    for (const id of this.lookTouchIds) {
      for (let i = 0; i < e.touches.length; i++) {
        const t = e.touches[i];
        if (t.identifier === id) {
          this.activeTouchLookId = id;
          this.lastTouchX = t.clientX;
          this.lastTouchY = t.clientY;
          break;
        }
      }
      if (this.activeTouchLookId !== null) break;
    }
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    dom.addEventListener('mousedown', this.onMouseDown);
    dom.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    dom.addEventListener('touchstart', this.onTouchStart, { passive: false });
    dom.addEventListener('touchmove', this.onTouchMove, { passive: false });
    dom.addEventListener('touchend', this.onTouchEnd, { passive: true });
    dom.addEventListener('touchcancel', this.onTouchEnd, { passive: true });
  }

  private applyPixelRatio(w?: number, h?: number): void {
    const maxDpr = isTouchDevice() ? 1 : 1.25;
    const base = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, maxDpr);
    this.renderer.setPixelRatio(base * this.renderScale);
    const cw = w ?? Math.max(1, this.container.clientWidth);
    const ch = h ?? Math.max(1, this.container.clientHeight);
    this.renderer.setSize(cw, ch);
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private afterDraw(cb: () => void): void {
    if (!this.isSoftwareGl) {
      this.rafId = requestAnimationFrame(cb);
      return;
    }
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const status = sync ? gl.clientWaitSync(sync, 0, 0) : gl.ALREADY_SIGNALED;
        if (status === gl.TIMEOUT_EXPIRED) {
          window.setTimeout(poll, 16);
        } else {
          if (sync) gl.deleteSync(sync);
          window.setTimeout(() => {
            if (!this.disposed) this.rafId = requestAnimationFrame(cb);
          }, 80);
        }
      };
      window.setTimeout(poll, 16);
    } else {
      window.setTimeout(() => {
        if (!this.disposed) this.rafId = requestAnimationFrame(cb);
      }, 80);
    }
  }

  private scheduleNextFrame(): void {
    this.afterDraw(this.tick);
  }

  private tick = (): void => {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = (now - this.lastTime) * 0.001;
    this.lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    // Stream chunks around the player (only what is near/in front)
    this.chunkStreamTimer += dt;
    if (this.chunkStreamTimer >= 0.25) {
      this.chunkStreamTimer = 0;
      this.refreshNearbyChunkQueue();
    }
    if (this.dirtyQueue.length > 0) {
      // Stagger chunk rebuilds so mobile FPS stays silky smooth!
      const budget = this.isSoftwareGl || this.currentFps < 50 ? 1 : 2;
      this.flushDirtyQueue(budget);
    }

    // Gentle cloud drift
    this.cloudGroup.position.x += dt * 0.85;
    if (this.cloudGroup.position.x > 120) this.cloudGroup.position.x = -120;

    this.updatePhysics(dt);
    this.updateParticles(dt);
    this.updatePickups(dt);

    // Crisp direct remote player interpolation with zero overshoot
    const lerpK = 1 - Math.exp(-dt * 45);
    const nowMs = performance.now();
    const px = this.pos.x;
    const pz = this.pos.z;
    const avatarRenderDist = Math.max(64, (this.renderDistance + 2) * CHUNK_SIZE);
    const avatarRenderDistSq = avatarRenderDist * avatarRenderDist;
    const candidates: Array<{ rp: RemotePlayerEntry; d2: number }> = [];
    this.remotePlayers.forEach((rp) => {
      const dx = rp.targetPos.x - px;
      const dz = rp.targetPos.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 <= avatarRenderDistSq) {
        candidates.push({ rp, d2 });
      } else {
        rp.avatar.root.visible = false;
      }
    });
    if (candidates.length > MAX_VISIBLE_AVATARS) {
      candidates.sort((a, b) => a.d2 - b.d2);
    }
    for (let i = 0; i < candidates.length; i++) {
      const rp = candidates[i].rp;
      if (i >= MAX_VISIBLE_AVATARS) {
        rp.avatar.root.visible = false;
        continue;
      }
      rp.avatar.root.visible = true;
      // Short 30ms lead avoids bufferbloat rubber-banding while keeping motion immediate
      const age = Math.min(0.03, Math.max(0, (nowMs - rp.lastMoveAt) / 1000));
      this.remotePredict.set(
        rp.targetPos.x + rp.velocity.x * age,
        rp.targetPos.y + rp.velocity.y * age,
        rp.targetPos.z + rp.velocity.z * age,
      );
      rp.avatar.root.position.lerp(this.remotePredict, lerpK);
      rp.avatar.root.rotation.y = rp.targetYaw + Math.PI;
      rp.avatar.animate(dt, rp.moving, rp.targetPitch);
    }

    // Smart edge-triggered + 22 Hz capped movement stream eliminates mobile WebSocket bufferbloat!
    this.moveBroadcastTimer += dt;
    const moveStateChanged = this.movingNow !== this.lastSentMoving;
    const turnedOrJumped =
      Math.abs(this.yaw - this.lastSentYaw) > 0.14 || Math.abs(this.pos.y - this.lastSentY) > 0.15;
    if (
      moveStateChanged ||
      (this.movingNow && this.moveBroadcastTimer >= 0.045) ||
      (turnedOrJumped && this.moveBroadcastTimer >= 0.045) ||
      this.moveBroadcastTimer >= 0.45
    ) {
      this.moveBroadcastTimer = 0;
      this.lastSentMoving = this.movingNow;
      this.lastSentYaw = this.yaw;
      this.lastSentY = this.pos.y;
      this.callbacks.onPlayerMove?.(
        Math.round(this.pos.x * 100) / 100,
        Math.round(this.pos.y * 100) / 100,
        Math.round(this.pos.z * 100) / 100,
        Math.round(this.yaw * 1000) / 1000,
        Math.round(this.pitch * 1000) / 1000,
        this.movingNow,
      );
    }

    // Update target wireframe block outline
    this.currentTarget = this.raycastVoxel();
    if (this.currentTarget) {
      this.targetBox.position.set(this.currentTarget.x + 0.5, this.currentTarget.y + 0.5, this.currentTarget.z + 0.5);
      this.targetBox.visible = true;
    } else {
      this.targetBox.visible = false;
    }

    // Breaking crack overlay pulse and cleanup when the target changes
    if (this.crackMesh.visible) {
      if (this.crackPulse > 0) this.crackPulse = Math.max(0, this.crackPulse - dt * 7);
      this.crackMesh.scale.setScalar(1.01 + this.crackPulse * 0.07);
      const keyNow = this.currentTarget ? `${this.currentTarget.x},${this.currentTarget.y},${this.currentTarget.z}` : '';
      if (keyNow !== this.crackKey) this.hideCrack();
    }

    this.updateChunkVisibility();

    this.lightUpdateTimer += dt;
    if (this.lightUpdateTimer >= 0.125) {
      this.lightUpdateTimer = 0;
      this.updateGlobalDayCycle();
      this.updateNearestPointLights();
    }

    this.renderer.render(this.scene, this.camera);

    this.fpsAccum += dt;
    this.fpsFrames++;
    this.statsTimer += dt;
    if (this.statsTimer >= 0.25) {
      this.currentFps = Math.round(this.fpsFrames / Math.max(0.001, this.fpsAccum));
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      this.statsTimer = 0;
      // If the phone is really GPU-bound, lower the render resolution a bit
      if (!this.isSoftwareGl) {
        if (this.currentFps < 26) {
          this.lowFpsStreak++;
          if (this.lowFpsStreak >= 4 && this.renderScale > 0.6) {
            this.renderScale = Math.max(0.6, this.renderScale - 0.2);
            this.lowFpsStreak = 0;
            this.applyPixelRatio();
            this.handleResize();
          }
        } else {
          this.lowFpsStreak = 0;
        }
      }
      const bed = this.currentTarget && this.currentTarget.blockId === BLOCK_ID.BED
        ? { x: this.currentTarget.x, y: this.currentTarget.y, z: this.currentTarget.z }
        : null;
      const chest = this.currentTarget && (this.currentTarget.blockId === BLOCK_ID.CHEST || this.currentTarget.blockId === BLOCK_ID.BIG_CHEST)
        ? { x: this.currentTarget.x, y: this.currentTarget.y, z: this.currentTarget.z }
        : null;
      const sign = this.currentTarget && this.currentTarget.blockId === BLOCK_ID.SIGN
        ? { x: this.currentTarget.x, y: this.currentTarget.y, z: this.currentTarget.z }
        : null;

      let nearestFriend: EngineStats['nearestFriend'] = null;
      let bestDist = Infinity;
      this.remotePlayers.forEach((rp) => {
        const d = Math.hypot(rp.targetPos.x - this.pos.x, rp.targetPos.z - this.pos.z);
        if (d < bestDist) {
          bestDist = d;
          nearestFriend = {
            name: rp.name,
            dist: Math.round(d),
            x: rp.targetPos.x,
            y: rp.targetPos.y,
            z: rp.targetPos.z,
          };
        }
      });

      this.callbacks.onStats({
        fps: this.currentFps,
        visibleChunks: this.visibleChunkCount,
        totalChunks: this.totalBuiltChunks,
        px: Math.floor(this.pos.x),
        py: Math.floor(this.pos.y),
        pz: Math.floor(this.pos.z),
        thirdPerson: this.thirdPerson,
        pointerLocked: this.pointerLocked,
        blockCount: this.world.getTotalDeltaStats().blockCount,
        lookingAtBed: bed,
        lookingAtChest: chest,
        lookingAtSign: sign,
        nearestFriend,
      });
    }

    this.scheduleNextFrame();
  };

  public dispose(): void {
    this.disposed = true;
    window.removeEventListener('resize', this.onViewportResize);
    window.removeEventListener('orientationchange', this.onViewportResize);
    document.removeEventListener('fullscreenchange', this.onViewportResize);
    window.visualViewport?.removeEventListener('resize', this.onViewportResize);
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();

    const dom = this.renderer.domElement;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    dom.removeEventListener('mousedown', this.onMouseDown);
    dom.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    dom.removeEventListener('touchstart', this.onTouchStart);
    dom.removeEventListener('touchmove', this.onTouchMove);
    dom.removeEventListener('touchend', this.onTouchEnd);
    dom.removeEventListener('touchcancel', this.onTouchEnd);

    this.chunkEntries.forEach((entry) => {
      entry.opaqueMesh?.geometry.dispose();
      entry.transparentMesh?.geometry.dispose();
      entry.emissiveMesh?.geometry.dispose();
    });
    this.chunkEntries.clear();
    this.remotePlayers.forEach((rp) => rp.avatar.dispose());
    this.remotePlayers.clear();
    this.signSprites.forEach((sp) => {
      sp.material.map?.dispose();
      sp.material.dispose();
    });
    this.signSprites.clear();
    this.flagSprites.forEach((sp) => {
      sp.material.map?.dispose();
      sp.material.dispose();
    });
    this.flagSprites.clear();
    this.localAvatar.dispose();
    disposeToolMesh(this.heldToolMesh);
    this.skyDome.geometry.dispose();
    (this.skyDome.material as THREE.Material).dispose();
    this.skyTex.dispose();
    for (const sp of [this.sunSprite, this.moonSprite]) {
      const m = sp.material as THREE.SpriteMaterial;
      m.map?.dispose();
      m.dispose();
    }
    this.stars.geometry.dispose();
    (this.stars.material as THREE.Material).dispose();
    this.cloudMat.dispose();
    this.opaqueMat.dispose();
    this.transMat.dispose();
    this.emissiveMat.dispose();
    this.targetBox.geometry.dispose();
    (this.targetBox.material as THREE.Material).dispose();
    this.crackMesh.geometry.dispose();
    this.crackMat.dispose();
    for (const t of this.crackTextures) t.dispose();
    this.particleGeo.dispose();
    for (const p of this.particlePool) (p.mesh.material as THREE.Material).dispose();
    for (const pk of this.pickups) (pk.mesh.material as THREE.Material).dispose();
    this.pickups.length = 0;
    this.pickupGeo.dispose();
    this.envRT.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) this.container.removeChild(dom);
  }
}
