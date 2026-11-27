import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { City, Rect } from '../core/city';
import { CURB_HEIGHT } from '../core/config';
import { rand } from '../core/math';

interface Walker {
  path: Rect;
  perimeter: number;
  s: number;
  dir: 1 | -1;
  speed: number;
  phase: number;
  /** Sidestep towards the buildings when a truck mounts the pavement. */
  dodge: number;
}

const CLOTHES = [0x2b3a55, 0x7a1f1f, 0x2f4f2f, 0x3b3b3b, 0xc9b28a, 0x5b4a7a, 0x1f1f22, 0x8a5a2b, 0xd8d8d8, 0x2e6b8a];
const SKIN = [0xf1c9a5, 0xd9a47c, 0xb07a52, 0x7d5236, 0x4f3322];

/** People walking the pavements around each block. */
export class Pedestrians {
  private readonly walkers: Walker[] = [];
  private readonly bodies: THREE.InstancedMesh;
  private readonly heads: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3(1, 1, 1);
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene, city: City, count = 320) {
    const legs = new THREE.CylinderGeometry(0.13, 0.11, 0.85, 8).translate(0, 0.43, 0);
    const torso = new THREE.CylinderGeometry(0.21, 0.17, 0.65, 10).translate(0, 1.18, 0);
    const shoulders = new THREE.SphereGeometry(0.21, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.5, 0);
    const body = mergeGeometries([legs.toNonIndexed(), torso.toNonIndexed(), shoulders.toNonIndexed()]);
    if (!body) throw new Error('pedestrian merge failed');
    const head = new THREE.SphereGeometry(0.12, 12, 8).translate(0, 1.66, 0);
    this.bodies = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.8 }), count);
    this.heads = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ roughness: 0.6 }), count);
    for (const mesh of [this.bodies, this.heads]) { mesh.castShadow = true; mesh.frustumCulled = false; scene.add(mesh); }

    const blocks = city.blocks.filter((b) => b.kind !== 'warehouse');
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const b = blocks[Math.floor(Math.random() * blocks.length)].curb;
      const off = rand(1.2, 2.6);
      const path = { x0: b.x0 + off, z0: b.z0 + off, x1: b.x1 - off, z1: b.z1 - off };
      const perimeter = 2 * (path.x1 - path.x0 + path.z1 - path.z0);
      this.walkers.push({ path, perimeter, s: rand(0, perimeter), dir: Math.random() < 0.5 ? 1 : -1, speed: rand(1.1, 1.6), phase: rand(0, 6), dodge: 0 });
      this.bodies.setColorAt(i, c.setHex(CLOTHES[i % CLOTHES.length]));
      this.heads.setColorAt(i, c.setHex(SKIN[i % SKIN.length]));
    }
  }

  /** Position and walking heading at perimeter distance `s`. */
  private at(w: Walker): { x: number; z: number; heading: number } {
    const r = w.path;
    const W = r.x1 - r.x0, H = r.z1 - r.z0;
    let s = ((w.s % w.perimeter) + w.perimeter) % w.perimeter;
    let x: number, z: number, h: number;
    if (s < W) { x = r.x0 + s; z = r.z0; h = -Math.PI / 2; }
    else if ((s -= W) < H) { x = r.x1; z = r.z0 + s; h = Math.PI; }
    else if ((s -= H) < W) { x = r.x1 - s; z = r.z1; h = Math.PI / 2; }
    else { s -= W; x = r.x0; z = r.z1 - s; h = 0; }
    if (w.dir < 0) h += Math.PI;
    // Dodge sideways, away from the road (towards the block centre).
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const dx = cx - x, dz = cz - z, d = Math.hypot(dx, dz) || 1;
    return { x: x + (dx / d) * w.dodge, z: z + (dz / d) * w.dodge, heading: h };
  }

  update(dt: number, time: number, truck: ReadonlyArray<{ x: number; z: number }>): void {
    this.walkers.forEach((w, i) => {
      const p0 = this.at(w);
      const threatened = truck.some((t) => Math.abs(t.x - p0.x) < 4 && Math.abs(t.z - p0.z) < 4);
      w.dodge += ((threatened ? 2.2 : 0) - w.dodge) * Math.min(1, dt * (threatened ? 6 : 1));
      if (!threatened) w.s += w.dir * w.speed * dt;
      const p = this.at(w);
      const bob = Math.abs(Math.sin(time * w.speed * 5 + w.phase)) * 0.04;
      this.m.compose(this.p.set(p.x, CURB_HEIGHT + bob, p.z), this.q.setFromAxisAngle(this.up, p.heading), this.s);
      this.bodies.setMatrixAt(i, this.m);
      this.heads.setMatrixAt(i, this.m);
    });
    this.bodies.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
  }
}
