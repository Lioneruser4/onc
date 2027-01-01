import * as THREE from 'three';
import type { ToolTier } from '../game/economy';

export type ToolKind = 'pickaxe' | 'sword' | 'axe';

interface TierPalette {
  shaft: number;
  grip: number;
  body: number;
  edge: number;
  shadow: number;
  emissive?: number;
  emissiveIntensity?: number;
}

const TIER_PALETTES: Record<ToolTier, TierPalette> = {
  0: {
    // Starter Wood (Taxta)
    shaft: 0x6b4423,
    grip: 0x4f3117,
    body: 0xa4723f,
    edge: 0xc99a63,
    shadow: 0x7a512a,
  },
  1: {
    // Forged Iron (Dəmir)
    shaft: 0x6e4726,
    grip: 0x3b2614,
    body: 0x94a3b8,
    edge: 0xf1f5f9,
    shadow: 0x64748b,
  },
  2: {
    // Gold (Qızıl)
    shaft: 0x5c3718,
    grip: 0x3d220d,
    body: 0xeab308,
    edge: 0xfef08a,
    shadow: 0xa16207,
    emissive: 0x422006,
    emissiveIntensity: 0.25,
  },
  3: {
    // Diamond (Almaz)
    shaft: 0x4a2c15,
    grip: 0x1e293b,
    body: 0x0ea5e9,
    edge: 0xbae6fd,
    shadow: 0x0369a1,
    emissive: 0x0284c7,
    emissiveIntensity: 0.35,
  },
};

function addBox(
  parent: THREE.Group,
  mat: THREE.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): void {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
}

function makeMat(color: number, emissive?: number, emissiveIntensity = 0): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({
    color,
    emissive: emissive ?? 0x000000,
    emissiveIntensity: emissive ? emissiveIntensity : 0,
  });
}

/**
 * Builds a crisp Minecraft-style voxel 3D tool mesh entirely in Three.js
 * so it loads instantaneously with zero external CDN/CORS failures.
 * Local orientation: handle along +Y, blade/head faces forward (-Z).
 */
export function buildToolMesh(kind: ToolKind, tier: ToolTier): THREE.Group {
  const pal = TIER_PALETTES[tier] ?? TIER_PALETTES[0];
  const group = new THREE.Group();
  const shaftMat = makeMat(pal.shaft);
  const gripMat = makeMat(pal.grip);
  const bodyMat = makeMat(pal.body, pal.emissive, pal.emissiveIntensity);
  const edgeMat = makeMat(pal.edge, pal.emissive, (pal.emissiveIntensity ?? 0) * 0.65);
  const shadowMat = makeMat(pal.shadow);

  if (kind === 'pickaxe') {
    // Handle & bottom pommel
    addBox(group, gripMat, 0.068, 0.09, 0.068, 0, -0.22, 0);
    addBox(group, shaftMat, 0.056, 0.56, 0.056, 0, 0.08, 0);
    // Socket collar where pick head joins shaft
    addBox(group, shadowMat, 0.088, 0.09, 0.095, 0, 0.31, 0);
    addBox(group, bodyMat, 0.084, 0.08, 0.14, 0, 0.34, 0);
    // Front curved pick arm (-Z)
    addBox(group, bodyMat, 0.066, 0.075, 0.12, 0, 0.32, -0.11);
    addBox(group, edgeMat, 0.052, 0.065, 0.10, 0, 0.27, -0.19);
    addBox(group, edgeMat, 0.042, 0.058, 0.07, 0, 0.21, -0.24);
    // Back curved pick arm (+Z)
    addBox(group, bodyMat, 0.066, 0.075, 0.12, 0, 0.32, 0.11);
    addBox(group, shadowMat, 0.052, 0.065, 0.10, 0, 0.27, 0.19);
    addBox(group, edgeMat, 0.042, 0.058, 0.07, 0, 0.21, 0.24);
    // Top crest shine
    addBox(group, edgeMat, 0.056, 0.032, 0.20, 0, 0.38, -0.01);
  } else if (kind === 'sword') {
    // Pommel
    addBox(group, shadowMat, 0.085, 0.065, 0.085, 0, -0.24, 0);
    addBox(group, edgeMat, 0.055, 0.04, 0.055, 0, -0.26, 0);
    // Grip
    addBox(group, gripMat, 0.056, 0.17, 0.062, 0, -0.13, 0);
    // Wide crossguard with upturned tips
    addBox(group, shadowMat, 0.078, 0.065, 0.26, 0, -0.02, 0);
    addBox(group, bodyMat, 0.066, 0.055, 0.30, 0, -0.015, 0);
    addBox(group, edgeMat, 0.058, 0.045, 0.055, 0, 0.025, -0.135);
    addBox(group, edgeMat, 0.058, 0.045, 0.055, 0, 0.025, 0.135);
    // Tapered double-edged blade
    addBox(group, bodyMat, 0.038, 0.44, 0.125, 0, 0.23, 0);
    addBox(group, shadowMat, 0.044, 0.36, 0.036, 0, 0.20, 0);
    addBox(group, edgeMat, 0.026, 0.42, 0.028, 0, 0.22, -0.068);
    addBox(group, edgeMat, 0.026, 0.42, 0.028, 0, 0.22, 0.068);
    // Stepped Minecraft tip
    addBox(group, bodyMat, 0.034, 0.085, 0.092, 0, 0.48, 0);
    addBox(group, edgeMat, 0.028, 0.065, 0.052, 0, 0.54, 0);
    addBox(group, edgeMat, 0.024, 0.035, 0.028, 0, 0.58, 0);
  } else {
    // Classic Minecraft voxel Axe (starter wood chopping feel)
    addBox(group, gripMat, 0.066, 0.085, 0.066, 0, -0.22, 0);
    addBox(group, shaftMat, 0.058, 0.58, 0.058, 0, 0.09, 0);
    addBox(group, shadowMat, 0.08, 0.14, 0.09, 0, 0.30, 0.01);
    addBox(group, bodyMat, 0.072, 0.18, 0.14, 0, 0.29, -0.08);
    addBox(group, bodyMat, 0.06, 0.23, 0.11, 0, 0.28, -0.17);
    addBox(group, edgeMat, 0.042, 0.21, 0.06, 0, 0.27, -0.24);
    addBox(group, shadowMat, 0.064, 0.08, 0.07, 0, 0.31, 0.06);
  }

  return group;
}

export function disposeToolMesh(group: THREE.Group): void {
  const mats = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => mats.add(m));
      else mats.add(obj.material);
    }
  });
  mats.forEach((m) => m.dispose());
}
