import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { fbm } from './noise';

let maxAnisotropy = 4;
export const setMaxAnisotropy = (value: number): void => { maxAnisotropy = Math.min(16, value); };

export type Painter = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

/** A texture backed by a 2D canvas that can be repainted at any time. */
export class PaintedTexture {
  readonly texture: THREE.CanvasTexture;
  readonly ctx: CanvasRenderingContext2D;

  constructor(readonly width: number, readonly height: number, painter?: Painter, isColor = true) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) throw new Error('2D canvas is not supported');
    this.ctx = ctx;
    this.texture = new THREE.CanvasTexture(canvas);
    if (isColor) this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = maxAnisotropy;
    if (painter) this.paint(painter);
  }

  paint(painter: Painter): void {
    this.ctx.clearRect(0, 0, this.width, this.height);
    painter(this.ctx, this.width, this.height);
    this.texture.needsUpdate = true;
  }
}

/**
 * Builds a tangent-space normal map from a height function sampled on a tiling grid.
 * `height(u, v)` receives coordinates in [0, size).
 */
export function normalMapFromHeight(size: number, strength: number, height: (u: number, v: number) => number): THREE.CanvasTexture {
  const h = new Float32Array(size * size);
  for (let v = 0; v < size; v++) for (let u = 0; u < size; u++) h[v * size + u] = height(u, v);
  const tex = new PaintedTexture(size, size, undefined, false);
  const img = tex.ctx.createImageData(size, size);
  const at = (u: number, v: number) => h[((v + size) % size) * size + ((u + size) % size)];
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      const dx = (at(u + 1, v) - at(u - 1, v)) * strength;
      const dy = (at(u, v + 1) - at(u, v - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (v * size + u) * 4;
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  tex.ctx.putImageData(img, 0, 0);
  tex.texture.wrapS = tex.texture.wrapT = THREE.RepeatWrapping;
  tex.texture.needsUpdate = true;
  return tex.texture;
}

/** Tileable fbm height, for normal maps. */
export const tileNoise = (u: number, v: number, size: number, scale: number): number => {
  const a = u / size, b = v / size;
  // Blend four offset samples so the pattern wraps seamlessly.
  const s = (x: number, y: number) => fbm(x * scale, y * scale, 4);
  return s(a, b) * (1 - a) * (1 - b) + s(a - 1, b) * a * (1 - b) + s(a, b - 1) * (1 - a) * b + s(a - 1, b - 1) * a * b;
};

// ------------------------------------------------------------------ materials

export const paint = (color: number, metallic = true): THREE.MeshPhysicalMaterial =>
  new THREE.MeshPhysicalMaterial({
    color, metalness: metallic ? 0.55 : 0.05, roughness: metallic ? 0.32 : 0.45,
    clearcoat: 1, clearcoatRoughness: 0.08,
  });

export const standard = (color: number, roughness = 0.8, metalness = 0): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

export const emissive = (color: number, intensity = 2): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.3 });

export const MAT = {
  chrome: standard(0xf2f4f6, 0.12, 1),
  steel: standard(0xa8adb3, 0.4, 0.85),
  galvanised: standard(0xb9bec2, 0.5, 0.7),
  aluminium: standard(0xd5d9dd, 0.25, 0.9),
  plastic: standard(0x1d1f22, 0.65),
  arch: new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.85, side: THREE.DoubleSide }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.92, side: THREE.DoubleSide }),
  tyre: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9, side: THREE.DoubleSide }),
  rim: new THREE.MeshStandardMaterial({ color: 0xc9ccd0, roughness: 0.3, metalness: 0.9, side: THREE.DoubleSide }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x0c141b, roughness: 0.04, metalness: 0.1, clearcoat: 1, envMapIntensity: 1.6 }),
  chassis: standard(0x202225, 0.7, 0.3),
  tailLight: emissive(0xff1a10, 1.6),
  headLight: emissive(0xfff4dc, 1.2),
  amber: emissive(0xff9a1a, 1.2),
  concrete: standard(0xbab6ad, 0.92),
  pole: standard(0x8f959b, 0.45, 0.75),
};

// ------------------------------------------------------------------ geometry helpers

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpP = new THREE.Vector3();
const tmpS = new THREE.Vector3();

/** Makes geometries mergeable: non-indexed with exactly position, normal and uv. */
function normalise(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  g.clearGroups();
  return g;
}

export interface Placement { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; sx?: number; sy?: number; sz?: number }

/**
 * Collects many small parts and merges them into one mesh per material,
 * which keeps draw calls low for detailed vehicles and props.
 */
export class PartBuilder {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(geo: THREE.BufferGeometry, mat: THREE.Material, p: Placement = {}): this {
    const g = normalise(geo);
    tmpE.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0, 'YXZ');
    tmpM.compose(tmpP.set(p.x ?? 0, p.y ?? 0, p.z ?? 0), tmpQ.setFromEuler(tmpE), tmpS.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1));
    g.applyMatrix4(tmpM);
    const list = this.parts.get(mat);
    if (list) list.push(g); else this.parts.set(mat, [g]);
    return this;
  }

  /** Build every box square-edged (for distant or numerous models). */
  plain = false;

  box(w: number, h: number, d: number, mat: THREE.Material, p: Placement = {}, radius = 0): this {
    // Rounding only where it shows: tiny parts stay plain boxes (a rounded box is ~20x the triangles).
    const r = this.plain || radius < 0.025 ? 0 : Math.min(radius, w / 2.01, h / 2.01, d / 2.01);
    return this.add(r > 0 ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d), mat, p);
  }

  cylinder(rTop: number, rBottom: number, h: number, mat: THREE.Material, p: Placement = {}, segments = 16): this {
    return this.add(new THREE.CylinderGeometry(rTop, rBottom, h, segments), mat, p);
  }

  /** Adds another builder's parts, transformed. */
  include(other: PartBuilder, p: Placement = {}): this {
    for (const [mat, list] of other.parts) for (const g of list) this.add(g, mat, p);
    return this;
  }

  build(castShadow = true, receiveShadow = false): THREE.Group {
    const group = new THREE.Group();
    for (const [mat, list] of this.parts) {
      const merged = mergeGeometries(list, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      group.add(mesh);
    }
    return group;
  }
}

/**
 * Extrudes a side profile (x forward, y up) across the vehicle's width.
 * The result faces -Z (forward) with the width along X, centred on X = 0.
 */
export function sideProfile(points: ReadonlyArray<readonly [number, number]>, width: number, bevel = 0.05, smooth = 0): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  smoothOutline(points, smooth).forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  shape.closePath();
  const depth = Math.max(0.01, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 4,
  });
  geo.translate(0, 0, -depth / 2);
  geo.rotateY(Math.PI / 2);
  return geo;
}

let tread: THREE.MeshStandardMaterial | null = null;
/** Tyre rubber with a moulded tread pattern (normal-mapped blocks around the circumference). */
function tyreMaterial(): THREE.MeshStandardMaterial {
  if (tread) return tread;
  const normal = normalMapFromHeight(128, 4, (u, v) => {
    const block = (Math.floor(u / 8) + Math.floor(v / 32)) % 2 ? 1 : 0;
    const groove = Math.abs(((v / 128) * 4) % 1 - 0.5) < 0.06 ? 0 : 1;
    return block * groove * 0.6 + groove * 0.4;
  });
  normal.repeat.set(4, 1);
  const mat: THREE.MeshStandardMaterial = MAT.tyre.clone();
  mat.normalMap = normal;
  mat.normalScale = new THREE.Vector2(1.2, 1.2);
  tread = mat;
  return mat;
}

/** Rounds a closed outline by Chaikin corner cutting, `iterations` times. */
export function smoothOutline(points: ReadonlyArray<readonly [number, number]>, iterations: number): Array<[number, number]> {
  let pts = points.map(([x, y]) => [x, y] as [number, number]);
  for (let k = 0; k < iterations; k++) {
    const out: Array<[number, number]> = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    pts = out;
  }
  return pts;
}

/** A dark plastic wheel-arch liner over a wheel of radius `r`, axle along X. */
export function wheelArch(r: number, width: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r + 0.06, r + 0.06, width, 18, 1, true, 0, Math.PI).rotateZ(Math.PI / 2);
}

/** A tyre and rim pair whose axle lies along X. */
export function wheelParts(radius: number, width: number, spokes = true, rimMat: THREE.Material = MAT.rim): PartBuilder {
  const w = width / 2;
  const tyreProfile = [
    [0.64, -w], [0.9, -w], [0.97, -w * 0.82], [1, -w * 0.5], [1, w * 0.5], [0.97, w * 0.82], [0.9, w], [0.64, w],
  ].map(([r, y]) => new THREE.Vector2(r * radius, y));
  const tyre = new THREE.LatheGeometry(tyreProfile, 28);
  const rimProfile = [
    [0.64, w * 0.92], [0.6, w * 0.7], [0.5, w * 0.55], [0.3, w * 0.6], [0.16, w * 0.85], [0.06, w * 0.9], [0.001, w * 0.9],
  ].map(([r, y]) => new THREE.Vector2(r * radius, y));
  const rim = new THREE.LatheGeometry(rimProfile, 24);
  const b = new PartBuilder()
    .add(tyre, tyreMaterial(), { rz: Math.PI / 2 })
    .add(rim, rimMat, { rz: Math.PI / 2 })
    .add(rim, rimMat, { rz: -Math.PI / 2 });
  // Wheel nuts and a hub cap on both faces.
  for (const side of [-1, 1]) {
    if (spokes) {
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const r = radius * 0.36;
        b.cylinder(radius * 0.035, radius * 0.035, 0.05, MAT.chrome, { x: side * w * 0.62, y: Math.sin(a) * r, z: Math.cos(a) * r, rz: Math.PI / 2 }, 6);
      }
    }
    b.cylinder(radius * 0.16, radius * 0.2, 0.08, MAT.chrome, { x: side * w * 0.9, rz: Math.PI / 2 }, 14);
  }
  return b;
}

/** Draws a guide-sign background with a white inset border. */
export function paintSignPanel(ctx: CanvasRenderingContext2D, w: number, h: number, border = 8, fill = '#00693e'): void {
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = border;
  const r = 18;
  ctx.beginPath();
  ctx.roundRect(12, 12, w - 24, h - 24, r);
  ctx.stroke();
}

export const FONT = (weight: number, px: number): string => `${weight} ${px}px Overpass, system-ui, sans-serif`;

/** A material for sign faces: slightly self-lit, like retroreflective sheeting. */
export const signMaterial = (tex: THREE.Texture): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.18 });

let glow: THREE.Texture | null = null;
/** A soft radial glow for light halos (used with additive blending). */
export function glowTexture(): THREE.Texture {
  if (glow) return glow;
  const tex = new PaintedTexture(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(255,255,255,.55)');
    g.addColorStop(0.5, 'rgba(255,255,255,.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  glow = tex.texture;
  return glow;
}

/** An additive halo sprite; set its material opacity to light it up. */
export function halo(color: number, size: number): THREE.Sprite {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  s.scale.setScalar(size);
  return s;
}

/** Road surfaces that darken and turn glossy when wet. */
const wetSurfaces: Array<{ mat: THREE.MeshStandardMaterial; roughness: number; color: THREE.Color }> = [];

export function registerWetSurface(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  wetSurfaces.push({ mat, roughness: mat.roughness, color: mat.color.clone() });
  return mat;
}

/** Applies road wetness, 0 (dry) to 1 (soaked). */
export function setWetness(w: number): void {
  for (const s of wetSurfaces) {
    s.mat.roughness = s.roughness * (1 - 0.72 * w);
    s.mat.color.copy(s.color).multiplyScalar(1 - 0.4 * w);
  }
}
