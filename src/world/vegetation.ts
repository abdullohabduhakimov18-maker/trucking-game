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

const shade = (a: number, b: number, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), Math.min(1, Math.max(0, t)));

/** A limb: a tapered cylinder from (x0,y0,z0) to (x1,y1,z1). */
function limb(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r0: number, r1: number, colour: THREE.Color): THREE.BufferGeometry {
  const dir = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, 6).translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  g.translate(x0, y0, z0);
  return tint(g, () => colour);
}

/**
 * Colorado spruce / fir: a straight trunk under many drooping whorls of branches that shrink to a
 * spire. `slim` gives the narrow subalpine fir of the high country; otherwise a broad blue spruce.
 */
export function pineGeometry(slim = false): THREE.BufferGeometry {
  const bark = new THREE.Color(0x3f2e22);
  const H = slim ? 15 : 12.5, W = slim ? 2.2 : 3.4;
  const parts = [tint(new THREE.CylinderGeometry(0.12, 0.34, H * 0.9, 7).translate(0, H * 0.45, 0), () => bark)];
  const tiers = slim ? 9 : 8;
  for (let k = 0; k < tiers; k++) {
    const f = k / tiers;
    const y = 1.6 + f * (H - 3.2);
    const r = W * (1 - f) ** 0.9 + 0.35;
    const h = 2.6 - f * 0.9;
    // Each whorl droops: a cone whose rim hangs below its attachment point.
    const cone = roughen(new THREE.ConeGeometry(r, h, 11, 2, true).translate(0, y + h * 0.35, 0), 0.5, 1.1);
    parts.push(tint(cone, (vy, vx, vz) => {
      const out = Math.hypot(vx, vz) / r; // needle tips catch the light, the inside is dark
      return shade(slim ? 0x17301f : 0x1d3524, slim ? 0x3d5a37 : 0x4f6b4a, out * 0.8 + (vy - y) / h * 0.3);
    }));
  }
  parts.push(tint(new THREE.ConeGeometry(0.4, 1.6, 6).translate(0, H + 0.3, 0), () => new THREE.Color(0x355238)));
  const g = mergeGeometries(parts);
  if (!g) throw new Error('pine merge failed');
  return g;
}

/** A broadleaf shade tree (cottonwood / elm): a forked trunk and limbs carrying a clumped crown. */
export function broadleafGeometry(): THREE.BufferGeometry {
  const bark = new THREE.Color(0x4d3d30);
  const parts = [tint(new THREE.CylinderGeometry(0.26, 0.46, 3.6, 8).translate(0, 1.8, 0), () => bark)];
  const limbs: Array<[number, number, number]> = [[2.4, 6.4, 0.6], [-2.1, 6.6, -1.0], [0.4, 7.6, 2.2], [-0.6, 7.8, -2.2], [0.2, 8.4, 0]];
  for (const [x, y, z] of limbs) parts.push(limb(0, 3.3, 0, x, y, z, 0.24, 0.1, bark));
  const blobs = [[0, 8.0, 0, 2.8], [2.6, 6.8, 0.7, 2.3], [-2.4, 7.0, -1.0, 2.4], [0.5, 8.4, 2.4, 2.2], [-0.7, 8.6, -2.3, 2.2],
    [1.8, 8.9, -1.4, 1.9], [-1.9, 8.3, 1.6, 2.0], [0, 10.0, 0, 2.0], [1.2, 5.9, 2.0, 1.7], [-1.4, 5.8, -2.2, 1.7]];
  for (const [x, y, z, r] of blobs) {
    const blob = roughen(new THREE.IcosahedronGeometry(r, 1), 1.0, 0.8).translate(x, y, z);
    parts.push(tint(blob, (vy, vx, vz) => {
      const out = Math.hypot(vx - x, vy - y, vz - z) / r;
      return shade(0x2a4319, 0x6f8c3a, (vy - 5) / 6 * 0.7 + out * 0.3);
    }));
  }
  const g = mergeGeometries(parts);
  if (!g) throw new Error('broadleaf merge failed');
  return g;
}

/** Quaking aspen, Colorado's signature tree: a slim white trunk with dark scars and a light, airy crown. */
export function aspenGeometry(): THREE.BufferGeometry {
  const parts = [tint(new THREE.CylinderGeometry(0.11, 0.2, 9, 8).translate(0, 4.5, 0), (vy) => (Math.sin(vy * 5.3) > 0.82 ? new THREE.Color(0x2a2622) : new THREE.Color(0xdcd9cc)))];
  const blobs = [[0, 8.4, 0, 1.7], [0.9, 7.2, 0.4, 1.3], [-0.8, 7.5, -0.5, 1.4], [0.2, 9.8, 0.2, 1.3], [-0.3, 6.6, 0.8, 1.1]];
  for (const [x, y, z, r] of blobs) {
    const blob = roughen(new THREE.IcosahedronGeometry(r, 1), 0.7, 1.0).translate(x, y, z);
    parts.push(tint(blob, (vy) => shade(0x5d7a2a, 0xa9b84a, (vy - 6) / 4)));
  }
  const g = mergeGeometries(parts);
  if (!g) throw new Error('aspen merge failed');
  return g;
}

export function bushGeometry(): THREE.BufferGeometry {
  const parts = [[0, 0.6, 0, 0.9], [0.7, 0.5, 0.3, 0.7], [-0.6, 0.55, -0.2, 0.75], [0.1, 0.45, -0.7, 0.6]].map(([x, y, z, r]) =>
    tint(roughen(new THREE.IcosahedronGeometry(r, 1), 0.45, 1.6).translate(x, y, z), (vy) => shade(0x2b4220, 0x617a3d, vy / 1.3)));
  const g = mergeGeometries(parts);
  if (!g) throw new Error('bush merge failed');
  return g;
}
