import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { valueNoise } from '../core/noise';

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

export function pineGeometry(): THREE.BufferGeometry {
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

export function broadleafGeometry(): THREE.BufferGeometry {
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

export function bushGeometry(): THREE.BufferGeometry {
  const parts = [[0, 0.7, 0, 1.0], [0.8, 0.55, 0.3, 0.75], [-0.7, 0.6, -0.2, 0.8]].map(([x, y, z, r]) =>
    tint(roughen(new THREE.IcosahedronGeometry(r, 1), 0.4, 1.4).translate(x, y, z), (vy) => new THREE.Color(0x2f4a22).lerp(new THREE.Color(0x58743a), Math.min(1, vy / 1.4))));
  const g = mergeGeometries(parts);
  if (!g) throw new Error('bush merge failed');
  return g;
}

