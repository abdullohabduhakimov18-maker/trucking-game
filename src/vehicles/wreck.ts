import * as THREE from 'three';
import { MAT, PaintedTexture } from '../core/gfx';
import type { TrafficModel } from './models';

/** A vehicle knocked out of traffic: it slides and spins to a stop, crumpled, hazards flashing. */
export interface Wreck {
  vx: number; vz: number;
  /** Yaw rate, rad/s. */
  spin: number;
  age: number;
  /** Body lean after the hit. */
  roll: number;
  /** Radiator steam for a front hit. */
  steaming: number;
  /** The worst hit so far, m/s: more hits crumple it further. */
  severity: number;
  /** Seconds before another blow counts as a new crash (contact lasts several steps). */
  cool: number;
}

interface Crashable extends TrafficModel { x: number; z: number; heading: number; speed: number }

let cracked: THREE.MeshPhysicalMaterial | null = null;
/** Safety glass after a hit: crazed white cracks spreading over dark glass. */
function crackedGlass(): THREE.MeshPhysicalMaterial {
  if (cracked) return cracked;
  const tex = new PaintedTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#0c141b'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(230,240,245,.75)'; ctx.lineWidth = 1.2;
    for (let c = 0; c < 3; c++) {
      const cx = Math.random() * w, cy = Math.random() * h;
      for (let k = 0; k < 14; k++) {
        const a = Math.random() * Math.PI * 2;
        let x = cx, y = cy;
        ctx.beginPath(); ctx.moveTo(x, y);
        for (let s = 0; s < 6; s++) { x += Math.cos(a + (Math.random() - 0.5) * 0.8) * 18; y += Math.sin(a + (Math.random() - 0.5) * 0.8) * 18; ctx.lineTo(x, y); }
        ctx.stroke();
      }
      for (let r = 8; r < 60; r += 12) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke(); }
    }
  });
  tex.texture.wrapS = tex.texture.wrapT = THREE.RepeatWrapping;
  cracked = new THREE.MeshPhysicalMaterial({ map: tex.texture, roughness: 0.3, metalness: 0.1, clearcoat: 0.4 });
  return cracked;
}

const ORIGINAL = 'wreckOriginal';

/**
 * Crumples the body around an impact point given in the vehicle's own frame: panels within a
 * metre or so are pushed in along the blow and sag, so the dent is in the actual metal.
 */
function dent(mesh: THREE.Object3D, lx: number, ly: number, lz: number, nx: number, nz: number, depth: number): void {
  mesh.traverse((o: THREE.Object3D) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = o.geometry as THREE.BufferGeometry;
    const attr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!attr) return;
    if (!geo.userData[ORIGINAL]) geo.userData[ORIGINAL] = (attr.array as Float32Array).slice();
    const a = attr.array as Float32Array;
    const R = 1.25;
    let moved = false;
    // Some models offset their parts inside the vehicle's frame.
    const ox = lx - o.position.x, oy = ly - o.position.y, oz = lz - o.position.z;
    for (let i = 0; i < a.length; i += 3) {
      const dx = a[i] - ox, dy = (a[i + 1] - oy) * 0.7, dz = a[i + 2] - oz;
      const d = Math.hypot(dx, dy, dz);
      if (d > R) continue;
      const f = (1 - d / R) ** 2 * depth;
      a[i] += nx * f; a[i + 2] += nz * f; a[i + 1] -= f * 0.25;
      moved = true;
    }
    if (moved) { attr.needsUpdate = true; geo.computeBoundingSphere(); }
    if (o.material === MAT.glass && depth > 0.12) o.material = crackedGlass();
  });
}

/** Undoes all damage so the model can rejoin traffic. */
export function repair(car: TrafficModel): void {
  car.mesh.traverse((o: THREE.Object3D) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = o.geometry as THREE.BufferGeometry;
    const orig = geo.userData[ORIGINAL] as Float32Array | undefined;
    if (orig) {
      (geo.getAttribute('position').array as Float32Array).set(orig);
      geo.getAttribute('position').needsUpdate = true;
      delete geo.userData[ORIGINAL];
    }
    if (o.material === cracked) o.material = MAT.glass;
  });
  for (const h of [...car.lights.head, ...car.lights.tail]) (h.material as THREE.SpriteMaterial).color.setHex(car.lights.head.includes(h) ? 0xfff1dc : 0xff2a1a);
}

export interface Impact { x: number; z: number; speed: number; dx: number; dz: number; heavy: boolean; paint: THREE.Color; front: boolean }

/**
 * The rig (15 t or more) hits a car at relative speed `rel`: the car takes most of the momentum,
 * is shoved away from the contact point and set spinning, and crumples where it was struck.
 */
export function strike(car: Crashable, wreck: Wreck | null, px: number, pz: number, truckVx: number, truckVz: number, rel: number): { wreck: Wreck; impact: Impact } {
  const w: Wreck = wreck ?? { vx: 0, vz: 0, spin: 0, age: 0, roll: 0, steaming: 0, severity: 0, cool: 0 };
  w.cool = 0.5;
  // Push direction: away from the contact point, blended with the rig's direction of travel.
  let nx = car.x - px, nz = car.z - pz;
  const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
  const share = car.heavy ? 0.35 : 0.85; // a heavy truck barely moves; a car is thrown
  if (!wreck) {
    const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
    w.vx = fx * car.speed * 0.6; w.vz = fz * car.speed * 0.6;
  }
  w.vx += truckVx * share * 0.9 + nx * rel * 0.35 * share;
  w.vz += truckVz * share * 0.9 + nz * rel * 0.35 * share;
  // An off-centre blow spins the car.
  const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
  const along = (px - car.x) * fx + (pz - car.z) * fz;
  const across = (px - car.x) * Math.cos(car.heading) + (pz - car.z) * -Math.sin(car.heading);
  w.spin += (along * (truckVx * Math.cos(car.heading) - truckVz * Math.sin(car.heading)) * 0.08 - across * 0.05 * rel) * (car.heavy ? 0.3 : 1) + (Math.random() - 0.5) * 0.6;
  w.spin = Math.max(-3, Math.min(3, w.spin));
  w.roll = Math.max(-0.12, Math.min(0.12, w.roll + (Math.random() - 0.5) * 0.06 + (across > 0 ? -1 : 1) * Math.min(0.08, rel * 0.006)));
  w.age = 0;
  // Crumple: in the car's own frame (forward is -z, right is +x).
  const dx = px - car.x, dz = pz - car.z;
  const c = Math.cos(car.heading), s = Math.sin(car.heading);
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  const ll = Math.hypot(lx, lz) || 1;
  const depth = Math.min(car.heavy ? 0.25 : 0.55, rel * 0.035);
  dent(car.mesh, lx, 0.75, lz, -lx / ll, -lz / ll, depth);
  w.severity = Math.max(w.severity, rel);
  const front = lz < -car.length * 0.25;
  if (front && rel > 4) w.steaming = 12;
  // Hazard lights: the halos turn amber and blink (see blink()).
  for (const h of [...car.lights.head, ...car.lights.tail]) (h.material as THREE.SpriteMaterial).color.setHex(0xff9a1a);
  let paint = new THREE.Color(0x888888);
  car.mesh.traverse((o: THREE.Object3D) => {
    if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshPhysicalMaterial && o.material !== MAT.glass && o.material.clearcoat > 0.5) paint = o.material.color;
  });
  return { wreck: w, impact: { x: px, z: pz, speed: rel, dx: nx, dz: nz, heavy: car.heavy, paint, front } };
}

/** Slides and spins a wreck to rest. Returns true while it is still moving. */
export function slide(car: Crashable, w: Wreck, dt: number): boolean {
  w.age += dt;
  w.cool -= dt;
  const v = Math.hypot(w.vx, w.vz);
  // Locked, skidding tyres: about 0.7 g.
  const decel = 7 * dt;
  if (v <= decel) { w.vx = 0; w.vz = 0; } else { w.vx -= (w.vx / v) * decel; w.vz -= (w.vz / v) * decel; }
  w.spin *= Math.exp(-dt * 1.8);
  if (Math.abs(w.spin) < 0.02) w.spin = 0;
  car.x += w.vx * dt;
  car.z += w.vz * dt;
  car.heading += w.spin * dt;
  car.speed = Math.hypot(w.vx, w.vz);
  if (w.steaming > 0) w.steaming -= dt;
  return car.speed > 0.05 || w.spin !== 0;
}

/** The rig leaning on a wreck at low speed: it is simply pushed along, clear of the rig. */
export function shove(car: Crashable, w: Wreck, nx: number, nz: number, overlap: number, truckVx: number, truckVz: number): void {
  car.x += nx * overlap; car.z += nz * overlap;
  const push = truckVx * nx + truckVz * nz;
  const along = w.vx * nx + w.vz * nz;
  if (push > along) { w.vx += nx * (push - along); w.vz += nz * (push - along); }
}

/** Hazard flashers on a wreck. */
export function blink(car: TrafficModel, w: Wreck): void {
  const on = Math.floor(w.age * 1.6) % 2 === 0;
  for (const h of [...car.lights.head, ...car.lights.tail]) (h.material as THREE.SpriteMaterial).opacity = on ? 0.9 : 0;
  car.lights.brake.emissiveIntensity = on ? 4 : 0.4;
}
