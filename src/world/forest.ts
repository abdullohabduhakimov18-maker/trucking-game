import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TREE_LINE } from '../core/config';
import { groundHeightFor } from '../core/ground';
import type { RoadIndex } from '../core/network';
import { fbm, valueNoise } from '../core/noise';
import { HIGHWAY, type Road } from '../core/road';


/** Bakes a per-vertex colour into a geometry (non-indexed, with only position/normal/colour). */
function tint(geo: THREE.BufferGeometry, color: (y: number, x: number, z: number) => THREE.Color): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const c = color(p.getY(i), p.getX(i), p.getZ(i));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Pushes vertices around with noise so cones and spheres read as foliage, not primitives. */
function roughen(geo: THREE.BufferGeometry, amount: number, scale: number): THREE.BufferGeometry {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = (valueNoise(x * scale + 3, y * scale + z * scale * 0.7) - 0.5) * amount;
    const r = Math.hypot(x, z) || 1;
    p.setXYZ(i, x + (x / r) * n, y + n * 0.4, z + (z / r) * n);
  }
  return geo;
}

function pineGeometry(): THREE.BufferGeometry {
  const bark = new THREE.Color(0x4a3527);
  const parts = [tint(new THREE.CylinderGeometry(0.18, 0.32, 4, 7).translate(0, 2, 0), () => bark)];
  const tiers = [[3.1, 5.2, 2.6], [2.5, 4.4, 5.0], [1.8, 3.8, 7.2], [1.1, 3.0, 9.2]];
  for (const [r, h, y] of tiers) {
    const cone = roughen(new THREE.ConeGeometry(r, h, 9, 2, true).translate(0, y + h / 2, 0), 0.55, 0.9);
    parts.push(tint(cone, (vy) => new THREE.Color(0x1f3a1f).lerp(new THREE.Color(0x3e5e2c), Math.min(1, Math.max(0, (vy - y) / h)) * 0.9)));
  }
  const g = mergeGeometries(parts);
  if (!g) throw new Error('pine merge failed');
  return g;
}

function broadleafGeometry(): THREE.BufferGeometry {
  const bark = new THREE.Color(0x5a4636);
  const parts = [tint(new THREE.CylinderGeometry(0.22, 0.38, 4.2, 7).translate(0, 2.1, 0), () => bark)];
  const blobs = [[0, 6.2, 0, 3.0], [1.6, 5.4, 0.6, 2.2], [-1.4, 5.6, -0.8, 2.3], [0.3, 7.6, -0.4, 2.1], [-0.4, 5.0, 1.5, 2.0]];
  for (const [x, y, z, r] of blobs) {
    const s = roughen(new THREE.IcosahedronGeometry(r, 1), 1.1, 0.7).translate(x, y, z);
    parts.push(tint(s, (vy) => new THREE.Color(0x2e4a1e).lerp(new THREE.Color(0x5f7d34), Math.min(1, Math.max(0, (vy - 4) / 5)))));
  }
  const g = mergeGeometries(parts);
  if (!g) throw new Error('broadleaf merge failed');
  return g;
}

function bushGeometry(): THREE.BufferGeometry {
  const parts = [[0, 0.7, 0, 1.0], [0.8, 0.55, 0.3, 0.75], [-0.7, 0.6, -0.2, 0.8]].map(([x, y, z, r]) =>
    tint(roughen(new THREE.IcosahedronGeometry(r, 1), 0.4, 1.4).translate(x, y, z), (vy) => new THREE.Color(0x2f4a22).lerp(new THREE.Color(0x58743a), Math.min(1, vy / 1.4))));
  const g = mergeGeometries(parts);
  if (!g) throw new Error('bush merge failed');
  return g;
}

interface Species { mesh: THREE.InstancedMesh; x: Float32Array; z: Float32Array; maxL: number; scale: [number, number] }

const RECYCLE = 1900;
/** Clear strip kept free of trees either side of each kind of road, metres from its centreline. */
export const TREE_CLEAR = { highway: TREE_LINE, local: 22 } as const;

/** Where the truck is, for planting around it. */
export interface Around { x: number; z: number; highwayT: number }

/**
 * Woodland along every road near the truck: instanced pines, broadleaf trees and bushes planted
 * in noise-driven clusters on the terrain, recycled as the truck moves on.
 */
export class Forest {
  private readonly species: Species[];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene, private readonly isSite: (road: Road, t: number, l: number) => boolean) {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    const make = (geo: THREE.BufferGeometry, count: number, maxL: number, scale: [number, number]): Species => {
      const mesh = new THREE.InstancedMesh(geo, material, count);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      scene.add(mesh);
      return { mesh, x: new Float32Array(count).fill(1e9), z: new Float32Array(count).fill(1e9), maxL, scale };
    };
    this.species = [
      make(pineGeometry(), 1400, 420, [0.8, 1.5]),
      make(broadleafGeometry(), 800, 320, [0.8, 1.3]),
      make(bushGeometry(), 700, 200, [0.7, 1.4]),
    ];
  }

  private plant(sp: Species, i: number, index: RoadIndex, at: Around): void {
    const locals = index.roads.filter((r) => r !== HIGHWAY);
    for (let attempt = 0; attempt < 16; attempt++) {
      const road = locals.length && Math.random() < 0.4 ? locals[Math.floor(Math.random() * locals.length)] : HIGHWAY;
      const t = road === HIGHWAY ? at.highwayT - 1400 + Math.random() * (RECYCLE + 1400) : -20 + Math.random() * (road.length + 80);
      const clear = TREE_CLEAR[road.kind];
      const l = (Math.random() < 0.5 ? -1 : 1) * (clear + Math.random() ** 1.5 * (sp.maxL - clear));
      const w = road.toWorld(t, l);
      if (Math.hypot(w.x - at.x, w.z - at.z) > RECYCLE) continue;
      // Woodland grows in clusters: accept the spot with a probability from a noise field.
      if (attempt < 14 && fbm(w.x * 0.004 + 50, w.z * 0.004, 3) < 0.48 + Math.random() * 0.12) continue;
      const near = index.nearest(w.x, w.z, 120);
      if (near && (near.distance < TREE_CLEAR[near.road.kind] || this.isSite(near.road, near.t, near.l))) continue;
      const ground = near ? groundHeightFor(near.road, near.t, near.l, w.x, w.z) : groundHeightFor(road, t, l, w.x, w.z);
      this.p.set(w.x, ground - 0.15, w.z);
      const k = sp.scale[0] + Math.random() * (sp.scale[1] - sp.scale[0]);
      this.s.set(k, k * (0.85 + Math.random() * 0.35), k);
      this.q.setFromAxisAngle(this.up, Math.random() * Math.PI * 2);
      this.m.compose(this.p, this.q, this.s);
      sp.mesh.setMatrixAt(i, this.m);
      sp.mesh.setColorAt(i, this.c.setHSL(0.18 + Math.random() * 0.12, 0.35, 0.78 + Math.random() * 0.2));
      sp.x[i] = w.x;
      sp.z[i] = w.z;
      return;
    }
    // Nowhere suitable this time: park it out of sight and try again later.
    this.m.makeScale(0, 0, 0);
    sp.mesh.setMatrixAt(i, this.m);
    sp.x[i] = at.x + 1e5;
    sp.z[i] = at.z;
  }

  private flush(sp: Species): void {
    sp.mesh.instanceMatrix.needsUpdate = true;
    if (sp.mesh.instanceColor) sp.mesh.instanceColor.needsUpdate = true;
  }

  reset(index: RoadIndex, at: Around): void {
    for (const sp of this.species) {
      for (let i = 0; i < sp.x.length; i++) this.plant(sp, i, index, at);
      this.flush(sp);
    }
  }

  /** Replants trees that are now far behind, a few per frame. */
  update(index: RoadIndex, at: Around): void {
    for (const sp of this.species) {
      let dirty = false, budget = 60;
      for (let i = 0; i < sp.x.length && budget > 0; i++) {
        if ((sp.x[i] - at.x) ** 2 + (sp.z[i] - at.z) ** 2 > RECYCLE * RECYCLE) { this.plant(sp, i, index, at); dirty = true; budget--; }
      }
      if (dirty) this.flush(sp);
    }
  }
}
