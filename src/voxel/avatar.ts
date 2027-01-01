import * as THREE from 'three';

function createPixelCanvas(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  draw(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeNameTagTexture(clanName: string, userName: string, speaking: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 148;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Top line: RED Clan Name (never obscured, always bold red on top!)
  if (clanName) {
    const label = `[${clanName.toUpperCase()}]`;
    ctx.font = '800 38px "DM Sans", system-ui, sans-serif';
    const w = Math.min(480, ctx.measureText(label).width + 30);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
    ctx.beginPath();
    ctx.roundRect((512 - w) / 2, 12, w, 50, 10);
    ctx.fill();

    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.strokeText(label, 256, 38);
    ctx.fillStyle = '#ff3838';
    ctx.fillText(label, 256, 38);
  }

  // Bottom line: Username right underneath the clan tag
  const displayUser = speaking ? `● ${userName}` : userName;
  ctx.font = '700 40px "DM Sans", system-ui, sans-serif';
  const uw = Math.min(480, ctx.measureText(displayUser).width + 34);
  const uy = clanName ? 70 : 46;
  ctx.fillStyle = speaking ? 'rgba(16, 185, 129, 0.35)' : 'rgba(0, 0, 0, 0.55)';
  ctx.beginPath();
  ctx.roundRect((512 - uw) / 2, uy, uw, 54, 10);
  ctx.fill();

  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.strokeText(displayUser, 256, uy + 28);
  ctx.fillStyle = speaking ? '#86efac' : '#ffffff';
  ctx.fillText(displayUser, 256, uy + 28);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Deterministic shirt color palette from playerId so every player looks distinct
const SHIRT_COLORS = ['#1ea7b8', '#e05a47', '#4a9e5c', '#7c5cd6', '#d69e2e', '#d65a96', '#3b82f6'];

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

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
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(playerId: string, name: string, clanName: string) {
    const h = hashStr(playerId);
    const shirtHex = SHIRT_COLORS[h % SHIRT_COLORS.length];

    // Face texture (crisp Minecraft Steve style)
    const faceTex = createPixelCanvas(8, 8, (ctx) => {
      ctx.fillStyle = '#c99672';
      ctx.fillRect(0, 0, 8, 8);
      // Hair fringe
      ctx.fillStyle = '#3b281c';
      ctx.fillRect(0, 0, 8, 2);
      ctx.fillRect(0, 2, 1, 1);
      ctx.fillRect(7, 2, 1, 1);
      // Eyes
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(1, 4, 2, 1);
      ctx.fillRect(5, 4, 2, 1);
      ctx.fillStyle = '#3f51b5';
      ctx.fillRect(2, 4, 1, 1);
      ctx.fillRect(5, 4, 1, 1);
      // Nose
      ctx.fillStyle = '#a87453';
      ctx.fillRect(3, 5, 2, 1);
      // Mouth / beard hint
      ctx.fillStyle = '#6b422b';
      ctx.fillRect(2, 6, 4, 1);
    });
    this.disposables.push(faceTex);

    const skinMat = new THREE.MeshLambertMaterial({ color: 0xc99672 });
    const hairMat = new THREE.MeshLambertMaterial({ color: 0x3b281c });
    const faceMat = new THREE.MeshLambertMaterial({ map: faceTex });
    const shirtMat = new THREE.MeshLambertMaterial({ color: shirtHex });
    const pantsMat = new THREE.MeshLambertMaterial({ color: 0x2f4378 });
    const shoeMat = new THREE.MeshLambertMaterial({ color: 0x454952 });
    this.disposables.push(skinMat, hairMat, faceMat, shirtMat, pantsMat, shoeMat);

    // Legs (height 0.68)
    const legGeo = new THREE.BoxGeometry(0.24, 0.56, 0.24);
    const shoeGeo = new THREE.BoxGeometry(0.25, 0.14, 0.28);
    this.disposables.push(legGeo, shoeGeo);

    this.leftLegPivot.position.set(-0.13, 0.68, 0);
    const lLeg = new THREE.Mesh(legGeo, pantsMat);
    lLeg.position.y = -0.28;
    const lShoe = new THREE.Mesh(shoeGeo, shoeMat);
    lShoe.position.set(0, -0.61, 0.02);
    this.leftLegPivot.add(lLeg, lShoe);

    this.rightLegPivot.position.set(0.13, 0.68, 0);
    const rLeg = new THREE.Mesh(legGeo, pantsMat);
    rLeg.position.y = -0.28;
    const rShoe = new THREE.Mesh(shoeGeo, shoeMat);
    rShoe.position.set(0, -0.61, 0.02);
    this.rightLegPivot.add(rLeg, rShoe);
    this.root.add(this.leftLegPivot, this.rightLegPivot);

    // Torso (height 0.68)
    const bodyGeo = new THREE.BoxGeometry(0.5, 0.68, 0.25);
    this.disposables.push(bodyGeo);
    const body = new THREE.Mesh(bodyGeo, shirtMat);
    body.position.set(0, 1.02, 0);
    this.root.add(body);

    // Arms
    const sleeveGeo = new THREE.BoxGeometry(0.22, 0.26, 0.22);
    const foreGeo = new THREE.BoxGeometry(0.21, 0.42, 0.21);
    this.disposables.push(sleeveGeo, foreGeo);

    this.leftArmPivot.position.set(-0.37, 1.28, 0);
    const lSleeve = new THREE.Mesh(sleeveGeo, shirtMat);
    lSleeve.position.y = -0.08;
    const lFore = new THREE.Mesh(foreGeo, skinMat);
    lFore.position.y = -0.4;
    this.leftArmPivot.add(lSleeve, lFore);

    this.rightArmPivot.position.set(0.37, 1.28, 0);
    const rSleeve = new THREE.Mesh(sleeveGeo, shirtMat);
    rSleeve.position.y = -0.08;
    const rFore = new THREE.Mesh(foreGeo, skinMat);
    rFore.position.y = -0.4;
    this.rightArmPivot.add(rSleeve, rFore);
    this.root.add(this.leftArmPivot, this.rightArmPivot);

    // Head (0.48 cube) with front face (+Z)
    const headGeo = new THREE.BoxGeometry(0.48, 0.48, 0.48);
    this.disposables.push(headGeo);
    const headMats = [skinMat, skinMat, hairMat, skinMat, faceMat, hairMat];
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

  public dispose(): void {
    this.currentTagTex.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
