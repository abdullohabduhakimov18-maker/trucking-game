import * as THREE from 'three';
import { MAT, PaintedTexture, PartBuilder, standard } from '../core/gfx';
import type { Structure } from '../core/region';

/** One texture unit is one metre everywhere on a house, so boards, shingles and bricks keep their real size. */
function tiled(paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, size = 256): THREE.Texture {
  const t = new PaintedTexture(size, size, paint).texture;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** A box whose texture coordinates are in metres on every face. */
function metricBox(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const dims: Array<[number, number]> = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, uv.getX(i) * dims[f][0], uv.getY(i) * dims[f][1]);
  }
  return g;
}

export interface HouseMaterials {
  siding: THREE.MeshStandardMaterial[];
  shingles: THREE.MeshStandardMaterial[];
  brick: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  doors: THREE.MeshStandardMaterial[];
  shutters: THREE.MeshStandardMaterial[];
  garage: THREE.MeshStandardMaterial;
  glass: THREE.Material;
  /** Windows with the lights on inside: glow after dark (registered as a night material). */
  lit: THREE.MeshStandardMaterial;
  picket: THREE.MeshStandardMaterial;
}

/** The textures and paint colours of small-town American houses. */
export function houseMaterials(nightMaterials: THREE.MeshStandardMaterial[]): HouseMaterials {
  // Lap siding: six boards to the metre, each lit on its face and shadowed under the lap above.
  const siding = tiled((ctx, w, h) => {
    const board = h / 6;
    for (let k = 0; k < 6; k++) {
      const y = k * board;
      const g = ctx.createLinearGradient(0, y, 0, y + board);
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.82, '#e6e6e6'); g.addColorStop(0.9, '#9a9a9a'); g.addColorStop(1, '#bdbdbd');
      ctx.fillStyle = g; ctx.fillRect(0, y, w, board);
    }
    ctx.globalAlpha = 0.05;
    for (let i = 0; i < 400; i++) { ctx.fillStyle = Math.random() < 0.5 ? '#000' : '#fff'; ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 30, 1); }
  });
  // Asphalt shingles: four courses to the metre of staggered tabs in slightly varied tones.
  const shingle = tiled((ctx, w, h) => {
    const course = h / 4, tab = w / 6;
    for (let k = 0; k < 4; k++) for (let i = -1; i < 7; i++) {
      const v = 150 + Math.floor(Math.random() * 70);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(i * tab + (k % 2) * tab / 2, k * course, tab - 2, course - 3);
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(i * tab + (k % 2) * tab / 2, k * course + course - 4, tab, 4);
    }
    ctx.globalAlpha = 0.12;
    for (let i = 0; i < 1500; i++) { ctx.fillStyle = Math.random() < 0.5 ? '#000' : '#fff'; ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
  });
  // Brick: running bond, 13 courses to the metre, mortar joints.
  const brick = tiled((ctx, w, h) => {
    ctx.fillStyle = '#b9b1a4'; ctx.fillRect(0, 0, w, h);
    const course = h / 13, len = w / 4.5;
    for (let k = 0; k < 13; k++) for (let i = -1; i < 6; i++) {
      const r = 120 + Math.floor(Math.random() * 50), g = 50 + Math.floor(Math.random() * 25);
      ctx.fillStyle = `rgb(${r},${g},${g - 10})`;
      ctx.fillRect(i * len + (k % 2) * len / 2 + 1, k * course + 1, len - 2, course - 2);
    }
  });
  // Sectional garage door: four raised panels high, flat white.
  const garageTex = new PaintedTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#eeeeea'; ctx.fillRect(0, 0, w, h);
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(0, k * (h / 4), w, 3);
      for (let i = 0; i < 4; i++) { ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 3; ctx.strokeRect(i * (w / 4) + 8, k * (h / 4) + 10, w / 4 - 16, h / 4 - 20); }
    }
  }).texture;
  // White picket fence: pointed pickets with gaps (cut out by alpha).
  const picketTex = new PaintedTexture(256, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f4f4f0';
    for (let i = 0; i < 8; i++) {
      const x = i * (w / 8) + 6;
      ctx.beginPath(); ctx.moveTo(x, h); ctx.lineTo(x, 22); ctx.lineTo(x + 9, 6); ctx.lineTo(x + 18, 22); ctx.lineTo(x + 18, h); ctx.fill();
    }
    ctx.fillRect(0, 40, w, 10); ctx.fillRect(0, 96, w, 10);
  }).texture;
  picketTex.wrapS = THREE.RepeatWrapping;
  const lit = new THREE.MeshStandardMaterial({ color: 0x2a2418, emissive: 0xffc779, emissiveIntensity: 0, roughness: 0.2 });
  nightMaterials.push(lit);
  const tint = (map: THREE.Texture, c: number, rough = 0.85) => new THREE.MeshStandardMaterial({ map, color: c, roughness: rough });
  return {
    // Off-white, cream, pale yellow, sage, slate blue, grey, barn red and tan.
    siding: [0xf2efe6, 0xe9dfc8, 0xf0e2a8, 0xa9b79a, 0x8fa3b5, 0xb3b3ad, 0x9b3b32, 0xcdb894].map((c) => tint(siding, c)),
    shingles: [0x4a4a4c, 0x5d4a3c, 0x3d4650, 0x6a6460].map((c) => tint(shingle, c, 0.95)),
    brick: tint(brick, 0xffffff, 0.9),
    trim: standard(0xf6f6f2, 0.6),
    concrete: standard(0xbcb8af, 0.95),
    doors: [0x8e1b1b, 0x1f2f4a, 0x24452f, 0xf6f6f2, 0x3b2a1e].map((c) => standard(c, 0.5)),
    shutters: [0x1d2b24, 0x1b1d22, 0x2c3e5a, 0x5a2420].map((c) => standard(c, 0.6)),
    garage: new THREE.MeshStandardMaterial({ map: garageTex, roughness: 0.6 }),
    glass: MAT.glass,
    lit,
    picket: new THREE.MeshStandardMaterial({ map: picketTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.7 }),
  };
}

/**
 * A detached American house facing the road: lap siding on a concrete foundation, a shingled gable
 * roof with overhanging eaves and white fascia, framed and shuttered double-hung windows (some lit at
 * night), a front door under a porch roof on white posts, a brick chimney, and on many lots an
 * attached garage with a paved driveway, a front walk, a mailbox and a picket fence.
 * `toRoad` is how far the road edge is in front of the house.
 */
export function buildHouse(b: PartBuilder, s: Structure, m: HouseMaterials, toRoad: number, front: 1 | -1): void {
  const rnd = mulberry(Math.floor(s.x0 * 13 + s.z0 * 7));
  // Local frame: the front faces +z, the frontage runs along x.
  const theta = s.faces === 'z' ? (front > 0 ? 0 : Math.PI) : (front > 0 ? Math.PI / 2 : -Math.PI / 2);
  const W = s.faces === 'z' ? s.x1 - s.x0 : s.z1 - s.z0;
  const D = s.faces === 'z' ? s.z1 - s.z0 : s.x1 - s.x0;
  const cx = (s.x0 + s.x1) / 2, cz = (s.z0 + s.z1) / 2;
  const c = Math.cos(theta), sn = Math.sin(theta);
  const at = (lx: number, ly: number, lz: number, rx = 0, ry = 0) => ({ x: cx + lx * c + lz * sn, y: s.y + ly, z: cz - lx * sn + lz * c, rx, ry: theta + ry });
  const y0 = -0.3;
  const siding = m.siding[s.style % m.siding.length];
  const roofMat = m.shingles[Math.floor(rnd() * m.shingles.length)];
  const twoStorey = s.style % 3 === 0;
  const H = twoStorey ? 5.6 : 2.9;
  const garage = W > 9 && s.style % 2 === 1;
  const bw = garage ? W - 3.8 : W; // main body width
  const bx = garage ? -1.9 : 0; // main body centre
  const base = y0 + 0.55; // top of the foundation
  // Foundation and walls.
  b.add(metricBox(bw + 0.1, 0.55, D + 0.1), m.concrete, at(bx, y0 + 0.27, 0));
  b.add(metricBox(bw, H, D), siding, at(bx, base + H / 2, 0));
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) b.box(0.14, H, 0.14, m.trim, at(bx + ex * bw / 2, base + H / 2, ez * D / 2));
  // Gable roof, ridge along the frontage: a siding-clad gable prism under two shingled slopes.
  const rise = D * 0.32;
  const gable = new THREE.Shape();
  gable.moveTo(-D / 2, 0); gable.lineTo(D / 2, 0); gable.lineTo(0, rise); gable.closePath();
  const prism = new THREE.ExtrudeGeometry(gable, { depth: bw, bevelEnabled: false }).translate(0, 0, -bw / 2).rotateY(Math.PI / 2);
  b.add(prism, siding, at(bx, base + H, 0));
  const slope = Math.atan2(rise, D / 2), run = Math.hypot(D / 2, rise) + 0.55;
  for (const side of [-1, 1]) {
    const mx = side * (D / 4 + 0.22), my = base + H + rise / 2 - 0.05;
    b.add(metricBox(bw + 0.9, 0.12, run), roofMat, at(bx, my + 0.08, mx, side * slope));
    // White fascia along the eave.
    b.box(bw + 0.9, 0.22, 0.05, m.trim, at(bx, base + H - 0.12, side * (D / 2 + 0.5)));
  }
  b.box(bw + 0.92, 0.1, 0.18, roofMat, at(bx, base + H + rise + 0.05, 0)); // ridge cap
  // Brick chimney up one gable end.
  const chx = bx + (rnd() < 0.5 ? -1 : 1) * (bw / 2 - 0.6);
  b.add(metricBox(0.9, H + rise + 1.2, 0.9), m.brick, at(chx, base + (H + rise + 1.2) / 2 - 0.2, -D * 0.15));
  b.box(1.0, 0.1, 1.0, m.concrete, at(chx, base + H + rise + 1.0, -D * 0.15));

  // Windows: white frame, sash cross, sill, shutters; some lit inside.
  const shutter = m.shutters[s.style % m.shutters.length];
  const window = (lx: number, ly: number, face: 'front' | 'back' | 'left' | 'right') => {
    const glass = rnd() < 0.35 ? m.lit : m.glass;
    const ox = face === 'left' ? -bw / 2 : face === 'right' ? bw / 2 : 0;
    const oz = face === 'front' ? D / 2 : face === 'back' ? -D / 2 : 0;
    const turn = face === 'front' ? 0 : face === 'back' ? Math.PI : face === 'left' ? -Math.PI / 2 : Math.PI / 2;
    const nx = Math.sin(turn), nz = Math.cos(turn);
    const px = bx + ox + (face === 'left' || face === 'right' ? 0 : lx), pz = oz + (face === 'left' || face === 'right' ? lx : 0);
    const p = (d: number, along: number, y: number) => at(px + nx * d + Math.cos(turn) * along, y, pz + nz * d - Math.sin(turn) * along, 0, turn);
    b.box(1.0, 1.4, 0.06, m.trim, p(0.03, 0, ly));
    b.box(0.84, 1.24, 0.04, glass, p(0.05, 0, ly));
    b.box(0.84, 0.05, 0.05, m.trim, p(0.07, 0, ly));
    b.box(0.05, 1.24, 0.05, m.trim, p(0.07, 0, ly));
    b.box(1.15, 0.07, 0.16, m.trim, p(0.08, 0, ly - 0.72));
    if (face === 'front' && s.style % 4 !== 2) for (const sd of [-1, 1]) b.box(0.38, 1.4, 0.05, shutter, p(0.04, sd * 0.72, ly));
  };
  const floors = twoStorey ? [base + 1.45, base + 4.25] : [base + 1.45];
  // Front: windows either side of the door, a row upstairs.
  const doorX = bx + (garage ? 0.3 : (s.style % 2 ? -bw * 0.18 : 0));
  for (const ly of floors) {
    const n = Math.max(2, Math.floor(bw / 2.6));
    for (let k = 0; k < n; k++) {
      const lx = bx - bw / 2 + (bw / n) * (k + 0.5);
      if (ly === floors[0] && Math.abs(lx - doorX) < 1.2) continue;
      window(lx - bx, ly, 'front');
    }
    for (const face of ['left', 'right', 'back'] as const) {
      const span = face === 'back' ? bw : D;
      const n2 = Math.max(1, Math.floor(span / 3.4));
      for (let k = 0; k < n2; k++) window(-span / 2 + (span / n2) * (k + 0.5), ly, face);
    }
  }
  // Front door with its frame, knob, and a porch: slab, steps, a small roof on two posts.
  const door = m.doors[Math.floor(rnd() * m.doors.length)];
  b.box(1.15, 2.25, 0.08, m.trim, at(doorX, base + 1.1, D / 2 + 0.03));
  b.box(0.95, 2.1, 0.06, door, at(doorX, base + 1.05, D / 2 + 0.06));
  b.box(0.06, 0.06, 0.06, MAT.chrome, at(doorX + 0.35, base + 1.0, D / 2 + 0.1));
  const porchW = Math.min(bw - 0.6, 3.2);
  b.add(metricBox(porchW, 0.5, 1.9), m.concrete, at(doorX, y0 + 0.3, D / 2 + 0.95));
  b.add(metricBox(1.4, 0.25, 0.5), m.concrete, at(doorX, y0 + 0.12, D / 2 + 2.1));
  b.add(metricBox(porchW + 0.4, 0.1, 2.2), roofMat, at(doorX, base + 2.55, D / 2 + 1.05, -0.18));
  b.box(porchW + 0.4, 0.18, 0.05, m.trim, at(doorX, base + 2.32, D / 2 + 2.15));
  for (const sd of [-1, 1]) b.box(0.14, 2.4, 0.14, m.trim, at(doorX + sd * (porchW / 2 - 0.1), base + 1.15, D / 2 + 1.75));
  // Front walk to the road and a mailbox at the curb.
  const walk = Math.max(0.5, toRoad - 1.2);
  b.add(metricBox(1.1, 0.06, walk), m.concrete, at(doorX, y0 + 0.33, D / 2 + 2.35 + walk / 2));
  const mb = at(doorX + 1.3, 0, D / 2 + toRoad - 0.6);
  b.box(0.08, 1.05, 0.08, m.trim, { ...mb, y: s.y + y0 + 0.55 });
  b.box(0.22, 0.25, 0.48, standard(0x1b1d22, 0.5, 0.5), { ...mb, y: s.y + y0 + 1.15 }, 0.06);

  if (garage) {
    // Attached single garage with a sectional door and a driveway to the road.
    const gx = bx + bw / 2 + 1.9, gd = D * 0.85, gh = 2.9;
    b.add(metricBox(3.8, gh, gd), siding, at(gx, base + gh / 2 - 0.25, D / 2 - gd / 2));
    b.add(metricBox(3.2, 2.3, 0.05), m.garage, at(gx, base + 0.9, D / 2 + 0.03));
    b.box(3.4, 2.45, 0.04, m.trim, at(gx, base + 0.95, D / 2 + 0.01));
    b.add(metricBox(4.5, 0.12, gd + 0.8), roofMat, at(gx, base + gh - 0.05, D / 2 - gd / 2, 0.12));
    b.box(4.5, 0.2, 0.05, m.trim, at(gx, base + gh - 0.2, D / 2 + 0.42));
    b.add(metricBox(3.4, 0.07, toRoad), m.concrete, at(gx, y0 + 0.32, D / 2 + toRoad / 2));
  }
  // A picket fence along the front of the lot on some houses.
  if (s.style % 5 === 1) {
    const fz = D / 2 + toRoad - 1.6;
    for (const sd of [-1, 1]) {
      const from = sd < 0 ? -W / 2 - 1 : doorX + 0.9, to = sd < 0 ? doorX - 0.9 : W / 2 + 1;
      const len = to - from;
      if (len < 0.6) continue;
      const g = new THREE.PlaneGeometry(len, 1.0);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * len);
      b.add(g, m.picket, at((from + to) / 2, y0 + 0.75, fz));
    }
  }
}

/** Small deterministic random generator, so each house always looks the same. */
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
