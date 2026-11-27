import { HIGHWAY, localRoadsNear, type Road } from './road';

export interface RoadSample {
  road: Road;
  t: number;
  x: number;
  z: number;
  rightX: number;
  rightZ: number;
}

export interface Nearest {
  road: Road;
  t: number;
  l: number;
  distance: number;
}

const CELL = 50;
const key = (ix: number, iz: number) => (ix + 100000) * 200003 + (iz + 100000);

/**
 * A spatial hash of points along every road near the truck, answering "which road is
 * closest to this spot, and where on it?" for terrain, trees and collision checks.
 */
export class RoadIndex {
  readonly roads: Road[];
  private readonly samples: RoadSample[] = [];
  private readonly buckets = new Map<number, number[]>();

  constructor(highwayT: number, behind = 2400, ahead = 2800) {
    this.roads = [HIGHWAY, ...localRoadsNear(highwayT, Math.max(behind, ahead) + 800)];
    for (let t = highwayT - behind; t <= highwayT + ahead; t += 6) this.add(HIGHWAY, t);
    for (const road of this.roads) {
      if (road === HIGHWAY) continue;
      for (let t = -20; t <= road.length + 40; t += 6) this.add(road, t);
    }
  }

  private add(road: Road, t: number): void {
    const f = road.frame(t);
    const i = this.samples.push({ road, t, x: f.x, z: f.z, rightX: f.rightX, rightZ: f.rightZ }) - 1;
    const k = key(Math.floor(f.x / CELL), Math.floor(f.z / CELL));
    const b = this.buckets.get(k);
    if (b) b.push(i); else this.buckets.set(k, [i]);
  }

  /** Nearest road point within `maxRadius` metres (searched in rings of 50 m cells). */
  nearest(x: number, z: number, maxRadius = 420): Nearest | null {
    const hx = Math.floor(x / CELL), hz = Math.floor(z / CELL);
    const rings = Math.ceil(maxRadius / CELL);
    let best = -1, bestD = Infinity;
    for (let r = 0; r <= rings; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const bucket = this.buckets.get(key(hx + dx, hz + dz));
        if (!bucket) continue;
        for (const s of bucket) {
          const d = (this.samples[s].x - x) ** 2 + (this.samples[s].z - z) ** 2;
          if (d < bestD) { bestD = d; best = s; }
        }
      }
      if (best >= 0 && Math.sqrt(bestD) < (r - 0.5) * CELL) break;
    }
    if (best < 0) return null;
    const s = this.samples[best];
    const along = (x - s.x) * s.rightZ - (z - s.z) * s.rightX;
    const t = s.t + along;
    const l = (x - s.x) * s.rightX + (z - s.z) * s.rightZ;
    return { road: s.road, t, l, distance: Math.abs(l) };
  }

  /** Distance from a world point to the nearest local (two-lane) road, or Infinity. */
  distanceToLocal(x: number, z: number, maxRadius = 120): number {
    const hx = Math.floor(x / CELL), hz = Math.floor(z / CELL);
    const rings = Math.ceil(maxRadius / CELL);
    let bestD = Infinity;
    for (let dz = -rings; dz <= rings; dz++) for (let dx = -rings; dx <= rings; dx++) {
      const bucket = this.buckets.get(key(hx + dx, hz + dz));
      if (!bucket) continue;
      for (const i of bucket) {
        const s = this.samples[i];
        if (s.road === HIGHWAY) continue;
        const d = (s.x - x) ** 2 + (s.z - z) ** 2;
        if (d < bestD) bestD = d;
      }
    }
    return Math.sqrt(bestD);
  }
}
