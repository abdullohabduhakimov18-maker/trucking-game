import * as THREE from 'three';
import { FONT, MAT, PaintedTexture, PartBuilder, paint, sideProfile, standard, wheelParts } from '../core/gfx';
import { pick } from '../core/math';

/** Real-world-ish paint colours for traffic. */
export const CAR_PAINT = [0xe8e8e8, 0x1c1e22, 0x8a8f96, 0x5b6067, 0x9b1c1c, 0x1f3f75, 0x2d4f3a, 0xc9c2b2, 0x3a2f2a, 0x5a6f86, 0xf2f2ee];

// ------------------------------------------------------------------ articulated rig

/** Geometry of a cab-over tractor unit, origin on the ground at the cab's centre of motion; faces -Z. */
export function tractorBody(color: number): PartBuilder {
  const body = paint(color);
  const b = new PartBuilder();
  // Cab shell: a side profile with a slightly raked windscreen, extruded across the width.
  b.add(sideProfile([[0.7, 1.05], [3.02, 1.05], [3.1, 1.45], [3.06, 2.25], [2.98, 3.62], [2.86, 3.93], [0.7, 3.93]], 2.48, 0.07), body, { z: 0 });
  // Roof deflector.
  b.add(sideProfile([[0.72, 3.9], [2.72, 3.9], [2.35, 4.22], [1.1, 4.42], [0.72, 4.4]], 2.4, 0.06), body);
  // Windscreen and side glass.
  b.box(2.24, 1.18, 0.04, MAT.glass, { y: 2.98, z: -3.03, rx: 0.05 }, 0.02);
  for (const s of [-1, 1]) {
    b.box(0.03, 0.82, 1.05, MAT.glass, { x: s * 1.245, y: 3.05, z: -2.35 });
    b.box(0.03, 0.5, 0.38, MAT.glass, { x: s * 1.245, y: 2.95, z: -1.35 });
    // Mirror arm and housing.
    b.box(0.32, 0.05, 0.05, MAT.plastic, { x: s * 1.38, y: 3.35, z: -2.86 });
    b.box(0.12, 0.62, 0.3, MAT.plastic, { x: s * 1.56, y: 3.05, z: -2.84 }, 0.04);
    b.box(0.02, 0.52, 0.22, MAT.chrome, { x: s * 1.56, y: 3.05, z: -2.67 });
    // Steps, fuel tank, side skirt.
    b.box(0.5, 0.06, 0.55, MAT.aluminium, { x: s * 1.05, y: 0.62, z: -2.05 });
    b.box(0.5, 0.06, 0.55, MAT.aluminium, { x: s * 1.05, y: 0.95, z: -2.05 });
    b.cylinder(0.33, 0.33, 1.4, MAT.aluminium, { x: s * 1.0, y: 0.82, z: -0.55, rx: Math.PI / 2 }, 20);
    b.box(0.08, 0.5, 1.5, body, { x: s * 1.22, y: 0.82, z: 0.8 }, 0.03);
    // Headlamp clusters and indicators.
    b.box(0.5, 0.2, 0.05, MAT.headLight, { x: s * 0.92, y: 1.27, z: -3.13 }, 0.02);
    b.box(0.14, 0.12, 0.05, MAT.amber, { x: s * 1.2, y: 1.27, z: -3.12 });
    // Drive-axle mudguards.
    b.box(0.7, 0.08, 2.5, MAT.plastic, { x: s * 1.0, y: 1.18, z: 1.5 });
    b.box(0.6, 0.55, 0.03, MAT.rubber, { x: s * 1.0, y: 0.6, z: 2.85 });
    // Exhaust stack and air intake.
    b.cylinder(0.11, 0.11, 2.4, MAT.chrome, { x: s * 1.08, y: 3.0, z: -0.55 }, 14);
  }
  // Grille with chrome slats, bumper and sun visor.
  b.box(1.76, 1.0, 0.05, MAT.plastic, { y: 1.78, z: -3.12 });
  for (let i = 0; i < 5; i++) b.box(1.66, 0.04, 0.04, MAT.chrome, { y: 1.4 + i * 0.19, z: -3.15 });
  b.box(2.56, 0.46, 0.34, standard(0x3a3d42, 0.55, 0.2), { y: 0.84, z: -3.06 }, 0.08);
  b.box(2.36, 0.08, 0.42, MAT.plastic, { y: 3.68, z: -3.02, rx: -0.25 });
  for (let i = -2; i <= 2; i++) b.box(0.1, 0.06, 0.04, MAT.amber, { x: i * 0.4, y: 3.98, z: -2.88 });
  // Chassis frame, fifth wheel and air tanks.
  b.box(1.0, 0.3, 7.2, MAT.chassis, { y: 0.92, z: 0.55 });
  b.box(1.5, 0.14, 1.5, MAT.chassis, { y: 1.22, z: 2.2 });
  b.cylinder(0.14, 0.14, 1.1, MAT.steel, { x: 0, y: 0.75, z: 0.2, rz: Math.PI / 2 }, 12);
  return b;
}

/** Wheel positions of the tractor: [x, z, isSteered]. */
export const TRACTOR_WHEELS: ReadonlyArray<readonly [number, number, boolean]> = [
  [-1.08, -2.25, true], [1.08, -2.25, true], [-0.98, 0.85, false], [0.98, 0.85, false], [-0.98, 2.2, false], [0.98, 2.2, false],
];
export const TRAILER_WHEELS: ReadonlyArray<readonly [number, number]> = [
  [-1.0, 10.55], [1.0, 10.55], [-1.0, 11.85], [1.0, 11.85], [-1.0, 13.15], [1.0, 13.15],
];

/** The livery printed on a trailer's sides, with panel seams. */
export function paintTrailerSide(tex: PaintedTexture, brand: string, line: string, accent: string): void {
  tex.paint((ctx, w, h) => {
    ctx.fillStyle = '#f1f0ec';
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += w / 22) {
      ctx.fillStyle = 'rgba(0,0,0,.07)';
      ctx.fillRect(x, 0, 2, h);
      ctx.fillStyle = 'rgba(255,255,255,.5)';
      ctx.fillRect(x + 2, 0, 1, h);
    }
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,.25)');
    g.addColorStop(1, 'rgba(0,0,0,.12)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = accent;
    ctx.fillRect(0, h * 0.7, w, h * 0.13);
    ctx.fillStyle = '#1f2a24';
    ctx.font = FONT(900, 92);
    ctx.fillText(brand, 60, h * 0.44);
    ctx.font = FONT(600, 34);
    ctx.fillText(line, 64, h * 0.6);
    ctx.fillStyle = 'rgba(40,30,20,.12)';
    ctx.fillRect(0, h * 0.92, w, h * 0.08); // road grime
  });
}

/** Trailer geometry minus its box body, origin at the kingpin; extends along +Z. */
export function trailerChassis(): PartBuilder {
  const b = new PartBuilder();
  b.box(2.5, 0.28, 13.5, MAT.chassis, { y: 1.28, z: 6.7 });
  for (const s of [-1, 1]) {
    b.box(0.04, 0.55, 7.2, standard(0xdedede, 0.6), { x: s * 1.27, y: 1.0, z: 5.6 }); // side skirt
    b.box(0.08, 1.0, 0.08, MAT.steel, { x: s * 0.9, y: 0.75, z: 2.6 }); // landing legs
    b.box(0.55, 0.5, 0.03, MAT.rubber, { x: s * 1.0, y: 0.55, z: 13.7 });
    b.box(0.32, 0.16, 0.05, MAT.tailLight, { x: s * 0.95, y: 1.05, z: 13.66 }, 0.02);
    b.box(0.14, 0.14, 0.05, MAT.amber, { x: s * 1.18, y: 1.05, z: 13.66 });
    for (let i = 0; i < 5; i++) b.box(0.05, 0.07, 0.04, MAT.amber, { x: s * 1.31, y: 1.45, z: 2 + i * 2.6 });
  }
  b.box(2.4, 0.14, 0.14, standard(0xd0a000, 0.5, 0.3), { y: 0.62, z: 13.6 }); // underride bar
  return b;
}

export function trailerBodyMaterials(side: THREE.Texture): THREE.Material[] {
  const sideMat = new THREE.MeshStandardMaterial({ map: side, roughness: 0.42, metalness: 0.15 });
  const plain = standard(0xeeeeea, 0.45, 0.15);
  const back = new PaintedTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#e9e8e3'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(w / 2 - 2, 0, 4, h);
    for (const x of [w * 0.25, w * 0.75]) { ctx.fillStyle = '#8b8e92'; ctx.fillRect(x - 4, 10, 8, h - 20); }
    for (let x = 0; x < w; x += 16) { ctx.fillStyle = x % 32 ? '#d71f1f' : '#f4f4f4'; ctx.fillRect(x, h - 18, 16, 18); }
  });
  return [sideMat, sideMat, plain, plain, plain, new THREE.MeshStandardMaterial({ map: back.texture, roughness: 0.5 })];
}

// ------------------------------------------------------------------ traffic

type CarKind = 'sedan' | 'hatch' | 'suv' | 'van';

const PROFILES: Record<CarKind, { lower: [number, number][]; cabin: [number, number][]; width: number; wheelbase: number; r: number; front: number }> = {
  sedan: {
    lower: [[-2.3, 0.3], [2.25, 0.3], [2.33, 0.55], [2.25, 0.78], [1.2, 0.9], [-1.65, 0.95], [-2.28, 0.9], [-2.35, 0.55]],
    cabin: [[1.18, 0.88], [0.25, 1.4], [-0.95, 1.43], [-1.65, 0.93]], width: 1.82, wheelbase: 2.75, r: 0.33, front: 2.33,
  },
  hatch: {
    lower: [[-1.95, 0.3], [1.95, 0.3], [2.03, 0.55], [1.95, 0.8], [1.0, 0.92], [-1.9, 0.98], [-2.02, 0.55]],
    cabin: [[1.0, 0.9], [0.15, 1.42], [-1.75, 1.42], [-1.92, 0.96]], width: 1.76, wheelbase: 2.5, r: 0.31, front: 2.03,
  },
  suv: {
    lower: [[-2.35, 0.38], [2.3, 0.38], [2.4, 0.7], [2.3, 1.02], [1.35, 1.12], [-2.3, 1.15], [-2.42, 0.7]],
    cabin: [[1.33, 1.1], [0.6, 1.72], [-2.1, 1.75], [-2.32, 1.13]], width: 1.95, wheelbase: 2.85, r: 0.38, front: 2.4,
  },
  van: {
    lower: [[-2.6, 0.38], [2.55, 0.38], [2.65, 0.7], [2.6, 1.05], [2.0, 1.15], [-2.6, 1.15], [-2.66, 0.7]],
    cabin: [[2.0, 1.12], [1.25, 1.9], [-2.6, 2.05], [-2.6, 1.13]], width: 1.98, wheelbase: 3.3, r: 0.36, front: 2.65,
  },
};

export interface TrafficModel { mesh: THREE.Group; length: number; heavy: boolean }

export function buildCar(kind: CarKind = pick(['sedan', 'sedan', 'hatch', 'suv', 'suv', 'van'] as const)): TrafficModel {
  const p = PROFILES[kind];
  const body = paint(kind === 'van' ? pick([0xf2f2ee, 0xe8e8e8, 0x1f3f75]) : pick(CAR_PAINT));
  const b = new PartBuilder();
  b.add(sideProfile(p.lower, p.width, 0.09), body);
  // Glass house, with the painted roof and pillars laid over it.
  b.add(sideProfile(p.cabin, p.width - 0.16, 0.05), MAT.glass);
  const roofTop = Math.max(...p.cabin.map(([, y]) => y));
  const roofFront = p.cabin[1][0], roofBack = p.cabin[2][0];
  b.box(p.width - 0.2, 0.06, roofFront - roofBack - 0.05, body, { y: roofTop + 0.01, z: -(roofFront + roofBack) / 2 }, 0.02);
  if (kind !== 'van') {
    const bx = (roofFront + roofBack) / 2 - 0.15;
    for (const s of [-1, 1]) b.box(0.05, roofTop - p.cabin[0][1], 0.1, body, { x: s * (p.width / 2 - 0.08), y: (roofTop + p.cabin[0][1]) / 2, z: -bx });
  }
  const f = p.front, back = Math.min(...p.lower.map(([x]) => x));
  const lightY = p.lower[3][1] - 0.1;
  for (const s of [-1, 1]) {
    b.box(0.42, 0.13, 0.05, MAT.headLight, { x: s * (p.width / 2 - 0.3), y: lightY, z: -f + 0.04 }, 0.02);
    b.box(0.4, 0.14, 0.05, MAT.tailLight, { x: s * (p.width / 2 - 0.28), y: lightY + 0.05, z: -back - 0.03 }, 0.02);
    b.box(0.1, 0.1, 0.18, MAT.plastic, { x: s * (p.width / 2 + 0.04), y: p.cabin[0][1] + 0.12, z: -p.cabin[0][0] + 0.25 }, 0.03); // mirrors
    for (const z of [-p.wheelbase / 2, p.wheelbase / 2]) b.include(wheelParts(p.r, 0.22, false), { x: s * (p.width / 2 - 0.13), y: p.r, z: z - 0.1 });
  }
  b.box(p.width - 0.1, 0.16, 0.12, MAT.plastic, { y: 0.4, z: -f + 0.05 }, 0.04);
  b.box(p.width - 0.1, 0.16, 0.12, MAT.plastic, { y: 0.4, z: -back - 0.05 }, 0.04);
  b.box(p.width - 0.3, 0.12, f - back - 0.4, MAT.chassis, { y: 0.25, z: -(f + back) / 2 });
  return { mesh: b.build(), length: f - back, heavy: false };
}

const BRANDS: ReadonlyArray<readonly [string, string, string]> = [
  ['NORTHLINE', 'Refrigerated logistics', '#1f4e8c'], ['KESTREL', 'Express parcels', '#c0392b'],
  ['GREENWAY', 'Fresh foods', '#2d7a3e'], ['ATLAS', 'Heavy haulage', '#d4a017'], ['MERIDIAN', 'Freight & storage', '#5b2a86'],
];

/** A traffic semi: tractor plus box trailer merged into one static model. */
export function buildRig(): TrafficModel {
  const [brand, line, accent] = pick(BRANDS);
  const tex = new PaintedTexture(1024, 256);
  paintTrailerSide(tex, brand, line, accent);
  const b = tractorBody(pick([0xf2f2ee, 0x1f3f75, 0x9b1c1c, 0x2d4f3a, 0x8a8f96, 0x1c1e22, 0xd9a400]));
  for (const [x, z] of TRACTOR_WHEELS) b.include(wheelParts(0.53, x === -1.08 || x === 1.08 ? 0.38 : 0.6), { x, y: 0.53, z });
  const trailer = trailerChassis();
  for (const [x, z] of TRAILER_WHEELS) trailer.include(wheelParts(0.5, 0.55), { x, y: 0.5, z });
  b.include(trailer, { z: 2.2 });
  const group = b.build();
  const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.95, 13.6), trailerBodyMaterials(tex.texture));
  box.position.set(0, 2.92, 8.8);
  box.castShadow = true;
  group.add(box);
  // Origin is the cab; shift so the model is centred on its length for traffic logic.
  const length = 3.2 + 2.2 + 13.7;
  group.children.forEach((c: THREE.Object3D) => { c.position.z -= length / 2 - 3.2; });
  return { mesh: group, length, heavy: true };
}

/** A rigid box truck. */
export function buildBoxTruck(): TrafficModel {
  const [brand, line, accent] = pick(BRANDS);
  const tex = new PaintedTexture(1024, 256);
  paintTrailerSide(tex, brand, line, accent);
  const b = tractorBody(pick([0xf2f2ee, 0x8a8f96, 0x1f3f75]));
  for (const [x, z] of TRACTOR_WHEELS.slice(0, 4)) b.include(wheelParts(0.5, 0.45), { x, y: 0.5, z: z === 0.85 ? 3.6 : z });
  b.box(2.3, 0.25, 6.6, MAT.chassis, { y: 1.15, z: 2.8 });
  const group = b.build();
  const box = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.7, 6.4), trailerBodyMaterials(tex.texture));
  box.position.set(0, 2.65, 3.0);
  box.castShadow = true;
  group.add(box);
  const length = 9.6;
  group.children.forEach((c: THREE.Object3D) => { c.position.z -= length / 2 - 3.2; });
  return { mesh: group, length, heavy: true };
}
