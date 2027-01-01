import * as THREE from 'three';
import type { ToolTier } from '../game/economy';
import { buildToolMesh, disposeToolMesh, type ToolKind } from './tools';

export interface AvatarColors {
  shirt: string;
  pants: string;
  shoes: string;
  hair: string;
  skin: string;
}

export const DEFAULT_SHIRT_PALETTE = ['#1ea7b8', '#e05a47', '#4a9e5c', '#7c5cd6', '#d69e2e', '#d65a96', '#3b82f6'];

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function getDefaultAvatarColors(playerId: string): AvatarColors {
  const h = hashStr(playerId);
  return {
    shirt: DEFAULT_SHIRT_PALETTE[h % DEFAULT_SHIRT_PALETTE.length],
    pants: '#2f4378',
    shoes: '#454952',
    hair: '#3b281c',
    skin: '#c99672',
  };
}

export function serializeAvatarColors(c: AvatarColors): string {
  return `${c.shirt},${c.pants},${c.shoes},${c.hair},${c.skin}`;
}

export function parseAvatarColors(raw: string | undefined, playerId: string): AvatarColors {
  const fallback = getDefaultAvatarColors(playerId);
  if (!raw || typeof raw !== 'string') return fallback;
  const parts = raw.split(',');
  if (parts.length !== 5) return fallback;
  const hex = /^#[0-9a-fA-F]{6}$/;
  return {
    shirt: hex.test(parts[0]) ? parts[0] : fallback.shirt,
    pants: hex.test(parts[1]) ? parts[1] : fallback.pants,
    shoes: hex.test(parts[2]) ? parts[2] : fallback.shoes,
    hair: hex.test(parts[3]) ? parts[3] : fallback.hair,
    skin: hex.test(parts[4]) ? parts[4] : fallback.skin,
  };
}

function drawFaceTexture(ctx: CanvasRenderingContext2D, skin: string, hair: string): void {
  ctx.fillStyle = skin;
  ctx.fillRect(0, 0, 8, 8);
  // Hair fringe
  ctx.fillStyle = hair;
  ctx.fillRect(0, 0, 8, 2);
  ctx.fillRect(0, 2, 1, 1);
  ctx.fillRect(7, 2, 1, 1);
  // Eyes
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(1, 4, 2, 1);
  ctx.fillRect(5, 4, 2, 1);
  ctx.fillStyle = '#283593';
  ctx.fillRect(2, 4, 1, 1);
  ctx.fillRect(5, 4, 1, 1);
  // Nose & mouth subtle tint
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(3, 5, 2, 1);
  ctx.fillRect(2, 6, 4, 1);
}

function fillRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
  } else {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }
  ctx.fill();
}

function makeNameTagTexture(clanName: string, userName: string, speaking: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 148;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Top line: RED Clan Name
  if (clanName) {
    const label = clanName;
    ctx.font = '800 38px "DM Sans", system-ui, sans-serif';
    const w = Math.min(480, ctx.measureText(label).width + 30);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
    fillRoundRect(ctx, (512 - w) / 2, 12, w, 50, 10);

    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.strokeText(label, 256, 38);
    ctx.fillStyle = '#ff3838';
    ctx.fillText(label, 256, 38);
  }

  // Bottom line: Username directly underneath clan tag, green dot on the right when mic is open
  const dotRadius = 9;
  const dotGap = 10;
  ctx.font = '700 40px "DM Sans", system-ui, sans-serif';
  const nameWidth = ctx.measureText(userName).width;
  const dotSpace = speaking ? dotGap + dotRadius * 2 : 0;
  const uw = Math.min(480, nameWidth + dotSpace + 34);
  const uy = clanName ? 70 : 46;
  ctx.fillStyle = speaking ? 'rgba(16, 185, 129, 0.25)' : 'rgba(0, 0, 0, 0.55)';
  fillRoundRect(ctx, (512 - uw) / 2, uy, uw, 54, 10);

  const textX = 256 - dotSpace / 2;
  ctx.textAlign = 'center';
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.strokeText(userName, textX, uy + 28);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(userName, textX, uy + 28);

  if (speaking) {
    const cx = textX + nameWidth / 2 + dotGap + dotRadius;
    ctx.beginPath();
    ctx.arc(cx, uy + 28, dotRadius, 0, Math.PI * 2);
    ctx.fillStyle = '#22c55e';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Shared avatar geometry and axe materials (all avatars reuse the same GPU buffers)
const LEG_GEO = new THREE.BoxGeometry(0.24, 0.56, 0.24);
const SHOE_GEO = new THREE.BoxGeometry(0.25, 0.14, 0.28);
const BODY_GEO = new THREE.BoxGeometry(0.5, 0.68, 0.25);
const SLEEVE_GEO = new THREE.BoxGeometry(0.22, 0.26, 0.22);
const FORE_GEO = new THREE.BoxGeometry(0.21, 0.42, 0.21);
const AXE_HANDLE_GEO = new THREE.BoxGeometry(0.07, 0.62, 0.07);
const AXE_HEAD_GEO = new THREE.BoxGeometry(0.08, 0.24, 0.3);
const AXE_EDGE_GEO = new THREE.BoxGeometry(0.06, 0.2, 0.08);
const HEAD_GEO = new THREE.BoxGeometry(0.48, 0.48, 0.48);
const AXE_WOOD_MAT = new THREE.MeshLambertMaterial({ color: 0x7c532d });
const AXE_STEEL_MAT = new THREE.MeshLambertMaterial({ color: 0xcbd5e1 });
const AXE_EDGE_MAT = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });

export class MinecraftAvatar {
  readonly root = new THREE.Group();
  readonly headGroup = new THREE.Group();
  readonly rightArmPivot = new THREE.Group();
  readonly leftArmPivot = new THREE.Group();
  readonly rightLegPivot = new THREE.Group();
  readonly leftLegPivot = new THREE.Group();
  readonly nameSprite: THREE.Sprite;

  private walkPhase = 0;
  private swingTimer = 0;
  private lastTagKey = '';
  private currentTagTex: THREE.CanvasTexture;

  private readonly faceCanvas: HTMLCanvasElement;
  private readonly faceCtx: CanvasRenderingContext2D;
  private readonly faceTex: THREE.CanvasTexture;
  private readonly skinMat: THREE.MeshLambertMaterial;
  private readonly hairMat: THREE.MeshLambertMaterial;
  private readonly faceMat: THREE.MeshLambertMaterial;
  private readonly shirtMat: THREE.MeshLambertMaterial;
  private readonly pantsMat: THREE.MeshLambertMaterial;
  private readonly shoeMat: THREE.MeshLambertMaterial;
  private heldToolMesh: THREE.Group;
  private heldToolKey = 'axe:0';
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(playerId: string, name: string, clanName: string, initialColors?: AvatarColors) {
    const colors = initialColors ?? getDefaultAvatarColors(playerId);

    this.faceCanvas = document.createElement('canvas');
    this.faceCanvas.width = 8;
    this.faceCanvas.height = 8;
    this.faceCtx = this.faceCanvas.getContext('2d')!;
    this.faceCtx.imageSmoothingEnabled = false;
    drawFaceTexture(this.faceCtx, colors.skin, colors.hair);

    this.faceTex = new THREE.CanvasTexture(this.faceCanvas);
    this.faceTex.magFilter = THREE.NearestFilter;
    this.faceTex.minFilter = THREE.NearestFilter;
    this.faceTex.colorSpace = THREE.SRGBColorSpace;

    this.skinMat = new THREE.MeshLambertMaterial({ color: colors.skin });
    this.hairMat = new THREE.MeshLambertMaterial({ color: colors.hair });
    this.faceMat = new THREE.MeshLambertMaterial({ map: this.faceTex });
    this.shirtMat = new THREE.MeshLambertMaterial({ color: colors.shirt });
    this.pantsMat = new THREE.MeshLambertMaterial({ color: colors.pants });
    this.shoeMat = new THREE.MeshLambertMaterial({ color: colors.shoes });
    this.disposables.push(this.faceTex, this.skinMat, this.hairMat, this.faceMat, this.shirtMat, this.pantsMat, this.shoeMat);

    // Legs
    const legGeo = LEG_GEO;
    const shoeGeo = SHOE_GEO;

    this.leftLegPivot.position.set(-0.13, 0.68, 0);
    const lLeg = new THREE.Mesh(legGeo, this.pantsMat);
    lLeg.position.y = -0.28;
    const lShoe = new THREE.Mesh(shoeGeo, this.shoeMat);
    lShoe.position.set(0, -0.61, 0.02);
    this.leftLegPivot.add(lLeg, lShoe);

    this.rightLegPivot.position.set(0.13, 0.68, 0);
    const rLeg = new THREE.Mesh(legGeo, this.pantsMat);
    rLeg.position.y = -0.28;
    const rShoe = new THREE.Mesh(shoeGeo, this.shoeMat);
    rShoe.position.set(0, -0.61, 0.02);
    this.rightLegPivot.add(rLeg, rShoe);
    this.root.add(this.leftLegPivot, this.rightLegPivot);

    // Torso
    const bodyGeo = BODY_GEO;
    const body = new THREE.Mesh(bodyGeo, this.shirtMat);
    body.position.set(0, 1.02, 0);
    this.root.add(body);

    // Arms
    const sleeveGeo = SLEEVE_GEO;
    const foreGeo = FORE_GEO;

    this.leftArmPivot.position.set(-0.37, 1.28, 0);
    const lSleeve = new THREE.Mesh(sleeveGeo, this.shirtMat);
    lSleeve.position.y = -0.08;
    const lFore = new THREE.Mesh(foreGeo, this.skinMat);
    lFore.position.y = -0.4;
    this.leftArmPivot.add(lSleeve, lFore);

    this.rightArmPivot.position.set(0.37, 1.28, 0);
    const rSleeve = new THREE.Mesh(sleeveGeo, this.shirtMat);
    rSleeve.position.y = -0.08;
    const rFore = new THREE.Mesh(foreGeo, this.skinMat);
    rFore.position.y = -0.4;

    // Dynamic 3D Minecraft tool (Axe / Pickaxe / Sword per tier) held in player's right hand
    this.heldToolMesh = buildToolMesh('axe', 0);
    this.heldToolMesh.position.set(0, -0.52, 0.16);
    this.heldToolMesh.rotation.x = Math.PI * 0.34;
    this.rightArmPivot.add(rSleeve, rFore, this.heldToolMesh);
    this.root.add(this.leftArmPivot, this.rightArmPivot);

    // Head
    const headGeo = HEAD_GEO;
    const headMats = [this.skinMat, this.skinMat, this.hairMat, this.skinMat, this.faceMat, this.hairMat];
    const head = new THREE.Mesh(headGeo, headMats);
    head.position.y = 0.24;
    this.headGroup.position.set(0, 1.36, 0);
    this.headGroup.add(head);
    this.root.add(this.headGroup);

    // Floating Nametag: RED clan tag on top, username directly underneath
    this.currentTagTex = makeNameTagTexture(clanName, name, false);
    this.lastTagKey = `${clanName}|${name}|0`;
    const spriteMat = new THREE.SpriteMaterial({
      map: this.currentTagTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.disposables.push(spriteMat);
    this.nameSprite = new THREE.Sprite(spriteMat);
    this.nameSprite.position.set(0, 2.38, 0);
    this.nameSprite.scale.set(2.25, 0.65, 1);
    this.nameSprite.renderOrder = 10;
    this.root.add(this.nameSprite);
  }

  public applyColors(colors: AvatarColors): void {
    this.shirtMat.color.set(colors.shirt);
    this.pantsMat.color.set(colors.pants);
    this.shoeMat.color.set(colors.shoes);
    this.hairMat.color.set(colors.hair);
    this.skinMat.color.set(colors.skin);
    drawFaceTexture(this.faceCtx, colors.skin, colors.hair);
    this.faceTex.needsUpdate = true;
  }

  public updateNameTag(clanName: string, userName: string, speaking: boolean): void {
    const key = `${clanName}|${userName}|${speaking ? 1 : 0}`;
    if (key === this.lastTagKey) return;
    this.lastTagKey = key;
    const nextTex = makeNameTagTexture(clanName, userName, speaking);
    const mat = this.nameSprite.material as THREE.SpriteMaterial;
    mat.map = nextTex;
    mat.needsUpdate = true;
    this.currentTagTex.dispose();
    this.currentTagTex = nextTex;
  }

  public triggerSwing(): void {
    this.swingTimer = 0.24;
  }

  public animate(dt: number, moving: boolean, pitch: number): void {
    this.headGroup.rotation.x = Math.max(-0.7, Math.min(0.7, -pitch));

    if (moving) {
      this.walkPhase += dt * 9.5;
      const swing = Math.sin(this.walkPhase) * 0.65;
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      this.leftArmPivot.rotation.x = -swing * 0.7;
      if (this.swingTimer <= 0) this.rightArmPivot.rotation.x = swing * 0.7;
    } else {
      const k = Math.min(1, dt * 10);
      this.leftLegPivot.rotation.x *= 1 - k;
      this.rightLegPivot.rotation.x *= 1 - k;
      this.leftArmPivot.rotation.x *= 1 - k;
      if (this.swingTimer <= 0) this.rightArmPivot.rotation.x *= 1 - k;
    }

    if (this.swingTimer > 0) {
      this.swingTimer -= dt;
      const t = Math.max(0, this.swingTimer / 0.24);
      this.rightArmPivot.rotation.x = -Math.sin(t * Math.PI) * 1.45;
    }
  }

  public setHeldTool(kind: ToolKind, tier: ToolTier): void {
    const key = `${kind}:${tier}`;
    if (key === this.heldToolKey) return;
    this.heldToolKey = key;
    this.rightArmPivot.remove(this.heldToolMesh);
    disposeToolMesh(this.heldToolMesh);
    this.heldToolMesh = buildToolMesh(kind, tier);
    this.heldToolMesh.position.set(0, -0.52, 0.16);
    this.heldToolMesh.rotation.x = Math.PI * 0.34;
    this.rightArmPivot.add(this.heldToolMesh);
  }

  public dispose(): void {
    disposeToolMesh(this.heldToolMesh);
    this.currentTagTex.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
