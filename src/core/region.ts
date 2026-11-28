import { CITY_HALF, lineAt, type Dir, type Node } from './city';
import type { Rect } from './city';
import { makeDepot, type Depot, type Side } from './depot';
import { seededRandom } from './noise';
import { fbm, ridged, smoothstep } from './noise';

/**
 * The country around Denver, scaled down about 25 times: interstates north to Fort Collins and
 * Cheyenne (Wyoming), east to North Platte (Nebraska) and Goodland (Kansas), south through Colorado
 * Springs and Pueblo over Raton Pass to Santa Fe (New Mexico), and west up I-70 into the Rockies,
 * past Loveland Pass and frozen Lake Dillon to Grand Junction and Green River (Utah). Rivers cut
 * valleys that the roads bridge. Provides terrain, grip, speed limits and nearest-road queries for
 * everything outside the city grid.
 */

export const LAKE = { x: -9000, z: 950, radius: 650, level: 470 };
const RATON = { x: 1500, z: 13800, radius: 2400, height: 380 };
export const ROAD_LANE = 4.0;
export const ROAD_HALF_WIDTH = ROAD_LANE + 1.2; // lane plus shoulder each side of the centreline
const SAMPLE = 4;

/** A river or creek: its course, the half-width of its valley and how deep it cuts. */
export interface River { name: string; points: Array<[number, number]>; valley: number; depth: number; water: number }

export const RIVERS: River[] = [
  { name: 'South Platte River', valley: 70, depth: 9, water: 9, points: [[-4500, 7500], [-2600, 3600], [-1400, 1500], [-500, 900], [600, 850], [1000, 200], [1100, -700], [1500, -2100], [3400, -2300], [6200, -2500], [9500, -3100], [13000, -4000], [16500, -4300]] },
  { name: 'Arkansas River', valley: 120, depth: 12, water: 14, points: [[-6000, 8600], [-2000, 8900], [100, 8750], [2600, 8950], [6000, 9200], [10000, 9800]] },
  { name: 'Colorado River', valley: 75, depth: 14, water: 11, points: [[-9600, 1700], [-10500, 600], [-11400, -500], [-12600, 600], [-13800, 200], [-15000, 900], [-16500, 1150], [-17800, 450], [-19500, 900], [-23500, 800]] },
  { name: 'Clear Creek', valley: 22, depth: 5, water: 3, points: [[-1700, -1100], [-1450, 700]] },
  { name: 'Cherry Creek', valley: 22, depth: 5, water: 3, points: [[-1600, 2700], [1300, 3200]] },
  { name: 'Cache la Poudre River', valley: 40, depth: 7, water: 6, points: [[-3300, -6100], [-1200, -6350], [1500, -6600]] },
  { name: 'Crow Creek', valley: 22, depth: 5, water: 3, points: [[-1500, -10050], [1200, -10350]] },
  { name: 'Big Sandy Creek', valley: 25, depth: 5, water: 3, points: [[7000, 300], [7400, 2900]] },
  { name: 'Lodgepole Creek', valley: 25, depth: 5, water: 3, points: [[10900, -2200], [11300, -5400]] },
];

/** Distance from (x, z) to a polyline, or Infinity if clearly far away. */
function distToLine(pts: Array<[number, number]>, x: number, z: number, cutoff: number): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    if (x < Math.min(ax, bx) - cutoff || x > Math.max(ax, bx) + cutoff || z < Math.min(az, bz) - cutoff || z > Math.max(az, bz) + cutoff) continue;
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/**
 * Raw landscape: the high plains east of Denver; the Front Range rising west of town into the
 * Rockies, high country around Lake Dillon, then down to the Grand Valley and the canyon country
 * of Utah; Raton Mesa on the New Mexico line.
 */
export function natural(x: number, z: number): number {
  const fromCity = Math.max(Math.abs(x), Math.abs(z)) - CITY_HALF;
  const amp = smoothstep(0, 1500, fromCity) * 30;
  let h = (fbm(x * 0.0012 + 7, z * 0.0012 - 3, 4) - 0.45) * 2 * amp + (fbm(x * 0.005, z * 0.005, 3) - 0.5) * amp * 0.35;
  // The Rockies: rise west of x = -1800, high from -6000 to -14000, down to the Grand Valley by -17500.
  const rise = smoothstep(-1800, -6300, x), fall = smoothstep(-14000, -17500, x);
  const high = rise * (1 - 0.65 * fall);
  if (high > 0) h += 540 * high + 260 * high * (ridged(x * 0.0009, z * 0.0009, 4) - 0.35);
  // Canyon country beyond: mesas.
  const utah = smoothstep(-17500, -19500, x);
  if (utah > 0) h += utah * 60 * Math.round(fbm(x * 0.0015, z * 0.0015, 3) * 3);
  // Raton Mesa.
  const dr = Math.hypot(x - RATON.x, z - RATON.z);
  if (dr < RATON.radius) h += RATON.height * (1 - dr / RATON.radius) ** 1.4 * (0.8 + 0.4 * ridged(x * 0.0013, z * 0.0013, 3));
  // Lake Dillon sits in a broad basin.
  const dl = Math.hypot(x - LAKE.x, z - LAKE.z);
  if (dl < LAKE.radius + 900) h = LAKE.level + 4 + (h - LAKE.level - 4) * smoothstep(LAKE.radius, LAKE.radius + 900, dl);
  return h;
}

/** The landscape with river valleys cut into it. */
function carved(x: number, z: number): number {
  const n = natural(x, z);
  let h = n;
  for (const r of RIVERS) {
    const d = distToLine(r.points, x, z, r.valley + 40);
    if (d > r.valley + 40) continue;
    const bed = n - r.depth + 2 - 2.2; // just under the water (see waterLevel)
    h = bed + (h - bed) * smoothstep(r.water * 0.6, r.valley + 40, d);
  }
  return h;
}

/** Water surface of a river near (x, z): it runs a few metres below the land it cuts through. */
export function waterLevel(r: River, x: number, z: number): number {
  return natural(x, z) - r.depth + 2;
}

export interface Section { from: number; to: number; kind: 'town' | 'village' | 'ice' | 'mountain'; name?: string }

/** Where a road meets the city grid: the boundary intersection and the direction out of town. */
export interface CityExit { node: Node; out: Dir }

/** A truck stop or gas station: a levelled forecourt beside a road with diesel pumps under a canopy. */
export interface Station { name: string; x: number; y: number; z: number; pad: Rect; pumps: Array<{ x: number; z: number }>; price: number; heading: number }

/** Where a road crosses into another state. */
export interface StateLine { state: string; road: RegionalRoad; t: number; dir: 1 | -1 }

/** A two-lane country road through control points, resampled every 4 m, with an elevation profile. */
export class RegionalRoad {
  readonly xs: number[] = [];
  readonly zs: number[] = [];
  readonly ys: number[] = [];
  readonly hs: number[] = [];
  readonly sections: Section[] = [];
  /** Spans carried on bridges (over rivers and creeks). */
  readonly bridges: Array<{ from: number; to: number; river: string }> = [];
  length = 0;
  /** The network places at each end: 'CITY', a junction id, or the id of the depot it serves. */
  from = 'CITY';
  to = 'CITY';
  /** Where the road leaves the city grid, if it does. */
  exit: CityExit | null = null;
  /** What the road leads towards, for signs and directions. */
  towards = '';

  constructor(readonly id: string, readonly name: string, controls: Array<[number, number]>) {
    // Centripetal Catmull-Rom through the control points, sampled densely, then evenly resampled.
    const dense: Array<[number, number]> = [];
    const P = [controls[0], ...controls, controls[controls.length - 1]];
    for (let i = 1; i < P.length - 2; i++) {
      const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
      for (let k = 0; k < 40; k++) {
        const t = k / 40, t2 = t * t, t3 = t2 * t;
        const c = (a: number, b: number, cc: number, d: number) => 0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
        dense.push([c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    dense.push(controls[controls.length - 1]);
    let acc = 0, next = 0;
    this.xs.push(dense[0][0]); this.zs.push(dense[0][1]);
    for (let i = 1; i < dense.length; i++) {
      const [ax, az] = dense[i - 1], [bx, bz] = dense[i];
      const seg = Math.hypot(bx - ax, bz - az);
      while (acc + seg >= next + SAMPLE) {
        next += SAMPLE;
        const f = (next - acc) / seg;
        this.xs.push(ax + (bx - ax) * f);
        this.zs.push(az + (bz - az) * f);
      }
      acc += seg;
    }
    this.length = (this.xs.length - 1) * SAMPLE;
    for (let i = 0; i < this.xs.length; i++) {
      const a = Math.max(0, i - 1), b = Math.min(this.xs.length - 1, i + 1);
      this.hs.push(Math.atan2(-(this.xs[b] - this.xs[a]), -(this.zs[b] - this.zs[a])));
    }
  }

  /** Builds the elevation profile: smoothed terrain, pinned at both ends, grade-limited, level on ice. */
  profile(startY: number, endY: number, maxGrade = 0.075): void {
    const n = this.xs.length;
    const raw = this.xs.map((x, i) => (this.onIce(i * SAMPLE) ? LAKE.level : natural(x, this.zs[i])));
    // Roads stay out of the river valleys: they cross them on bridges.
    const smooth: number[] = [];
    const W = 40;
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) { s += raw[k]; c++; }
      smooth.push(s / c);
    }
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      this.ys[i] = smooth[i] + (startY - smooth[0]) * (1 - f) + (endY - smooth[n - 1]) * f;
      if (this.onIce(i * SAMPLE)) this.ys[i] = LAKE.level;
    }
    const step = maxGrade * SAMPLE;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < n; i++) this.ys[i] = Math.max(this.ys[i - 1] - step, Math.min(this.ys[i - 1] + step, this.ys[i]));
      for (let i = n - 2; i >= 0; i--) this.ys[i] = Math.max(this.ys[i + 1] - step, Math.min(this.ys[i + 1] + step, this.ys[i]));
    }
    this.ys[0] = startY;
    this.ys[n - 1] = endY;
  }

  onBridge(t: number): boolean { return this.bridges.some((b) => t >= b.from && t <= b.to); }

  onIce(t: number): boolean { return this.sections.some((s) => s.kind === 'ice' && t >= s.from && t <= s.to); }

  section(t: number): Section | null { return this.sections.find((s) => t >= s.from && t <= s.to) ?? null; }

  at(t: number): { x: number; y: number; z: number; heading: number } {
    const f = Math.max(0, Math.min(this.xs.length - 1.001, t / SAMPLE));
    const i = Math.floor(f), a = f - i;
    return {
      x: this.xs[i] + (this.xs[i + 1] - this.xs[i]) * a,
      y: (this.ys[i] ?? 0) + ((this.ys[i + 1] ?? 0) - (this.ys[i] ?? 0)) * a,
      z: this.zs[i] + (this.zs[i + 1] - this.zs[i]) * a,
      heading: this.hs[i] + Math.atan2(Math.sin(this.hs[i + 1] - this.hs[i]), Math.cos(this.hs[i + 1] - this.hs[i])) * a,
    };
  }

  /** Truck speed limit, mph. */
  limit(t: number): number {
    const s = this.section(t);
    if (!s) return 75;
    return s.kind === 'ice' ? 30 : 45;
  }

  /** Index of the distance `t` along the road closest to the length where the section with `kind` starts. */
  findSection(kind: Section['kind']): Section | undefined { return this.sections.find((s) => s.kind === kind); }
}

export interface Nearest { road: RegionalRoad; t: number; l: number; distance: number }

/** A settlement along a road: buildings both sides of a straight stretch. */
export interface Settlement { name: string; kind: 'town' | 'village'; road: RegionalRoad; from: number; to: number }

/** A building in a town or village. */
export interface Structure extends Rect { height: number; kind: 'shop' | 'house'; style: number; y: number; faces: 'x' | 'z' }

interface RoadSpec {
  id: string; name: string; from: string; to: string; towards: string;
  pts: Array<[number, number]>;
  exit?: CityExit;
  /** The settlement along the road, if any: where it is (a test on x, z) and its kind. */
  town?: { name: string; kind: 'town' | 'village'; test: (x: number, z: number) => boolean };
  mountain?: (x: number, z: number) => boolean;
  /** The depot at the far end, if the road serves one. */
  depot?: { name: string; place: string };
  grade?: number;
}

const X = (i: number) => lineAt(i);

/** The road network. Places are 'CITY', junctions (j...) or the id of the road ending at a depot. */
const SPECS: RoadSpec[] = [
  // North: I-25 to Fort Collins and Cheyenne, Wyoming.
  { id: 'i25n', name: 'I-25 North', from: 'CITY', to: 'jLupton', towards: 'Fort Collins · Cheyenne', exit: { node: { i: 4, j: 0 }, out: 3 }, pts: [[0, X(0)], [0, -1200], [150, -2000], [60, -2600], [0, -3000]] },
  { id: 'lupton', name: 'County Road 14', from: 'jLupton', to: 'lupton', towards: 'Fort Lupton', pts: [[0, -3000], [500, -3100], [1000, -3150], [1300, -3150], [1700, -3150], [1900, -3150], [2010, -3150]],
    town: { name: 'Fort Lupton', kind: 'village', test: (x) => x > 1150 && x < 1880 }, depot: { name: 'Fort Lupton Farm Co-op', place: 'Fort Lupton' } },
  { id: 'i25n2', name: 'I-25 North', from: 'jLupton', to: 'jFC', towards: 'Fort Collins · Cheyenne', pts: [[0, -3000], [-100, -3800], [-300, -4800], [-450, -5900], [-400, -7000]] },
  { id: 'fortcollins', name: 'Harmony Road', from: 'jFC', to: 'fortcollins', towards: 'Fort Collins', pts: [[-400, -7000], [-900, -7100], [-1500, -7150], [-2000, -7150], [-2700, -7150], [-2900, -7150], [-3010, -7150]],
    town: { name: 'Fort Collins', kind: 'town', test: (x) => x < -1650 && x > -2850 }, depot: { name: 'Poudre Valley Distribution', place: 'Fort Collins' } },
  { id: 'cheyenne', name: 'I-25 North', from: 'jFC', to: 'cheyenne', towards: 'Cheyenne, WY', pts: [[-400, -7000], [-300, -8200], [-150, -9500], [-200, -10600], [-200, -11000], [-200, -11500], [-200, -11700], [-200, -11810]],
    town: { name: 'Cheyenne', kind: 'town', test: (_, z) => z < -10950 && z > -11660 }, depot: { name: 'Cheyenne Frontier Freight', place: 'Cheyenne, WY' } },
  // East: I-76 to Commerce City and North Platte, Nebraska; I-70 to Goodland, Kansas.
  { id: 'i76', name: 'I-76 East', from: 'CITY', to: 'jCommerce', towards: 'Commerce City · Nebraska · Kansas', exit: { node: { i: 8, j: 4 }, out: 0 }, pts: [[X(8), 0], [1200, 40], [1800, -60], [2400, -100]] },
  { id: 'commerce', name: 'US-85 North', from: 'jCommerce', to: 'commerce', towards: 'Commerce City', pts: [[2400, -100], [2450, -500], [2500, -900], [2500, -1300], [2500, -1600], [2500, -1700], [2500, -1810]],
    town: { name: 'Commerce City', kind: 'town', test: (_, z) => z < -950 && z > -1650 }, depot: { name: 'Commerce City Logistics Park', place: 'Commerce City' } },
  { id: 'northplatte', name: 'I-76 East', from: 'jCommerce', to: 'northplatte', towards: 'North Platte, NE', pts: [[2400, -100], [3500, -500], [5500, -1500], [8000, -2600], [10500, -3800], [12500, -4600], [13300, -4600], [14000, -4600], [14200, -4600], [14310, -4600]],
    town: { name: 'North Platte', kind: 'town', test: (x) => x > 13350 && x < 14150 }, depot: { name: 'North Platte Rail Yard Depot', place: 'North Platte, NE' } },
  { id: 'goodland', name: 'I-70 East', from: 'jCommerce', to: 'goodland', towards: 'Goodland, KS', pts: [[2400, -100], [3500, 300], [5500, 900], [8000, 1500], [10500, 2200], [12000, 2600], [12600, 2600], [13200, 2600], [13300, 2600], [13410, 2600]],
    town: { name: 'Goodland', kind: 'village', test: (x) => x > 12650 && x < 13250 }, depot: { name: 'Goodland Grain Elevator', place: 'Goodland, KS' } },
  // South: I-25 to Colorado Springs, Pueblo and over Raton Pass to Santa Fe, New Mexico.
  { id: 'i25s', name: 'I-25 South', from: 'CITY', to: 'jSprings', towards: 'Colorado Springs · Pueblo · Santa Fe', exit: { node: { i: 4, j: 8 }, out: 1 }, pts: [[0, X(8)], [0, 1300], [-250, 2300], [-500, 3500], [-650, 4500], [-600, 5200]] },
  { id: 'springs', name: 'Cimarron Street', from: 'jSprings', to: 'springs', towards: 'Colorado Springs', pts: [[-600, 5200], [-1100, 5300], [-1600, 5350], [-2000, 5350], [-2500, 5350], [-2600, 5350], [-2710, 5350]],
    town: { name: 'Colorado Springs', kind: 'town', test: (x) => x < -1550 && x > -2560 }, depot: { name: 'Colorado Springs Distribution Center', place: 'Colorado Springs' } },
  { id: 'i25s2', name: 'I-25 South', from: 'jSprings', to: 'jPueblo', towards: 'Pueblo · Santa Fe', pts: [[-600, 5200], [-500, 6200], [-200, 7400], [0, 8400], [100, 9300]] },
  { id: 'pueblo', name: 'US-50 East', from: 'jPueblo', to: 'pueblo', towards: 'Pueblo', pts: [[100, 9300], [600, 9400], [1100, 9450], [1500, 9450], [1900, 9450], [2100, 9450], [2210, 9450]],
    town: { name: 'Pueblo', kind: 'town', test: (x) => x > 1150 && x < 2050 }, depot: { name: 'Pueblo Steel Works', place: 'Pueblo' } },
  { id: 'santafe', name: 'I-25 South', from: 'jPueblo', to: 'santafe', towards: 'Raton Pass · Santa Fe, NM', pts: [[100, 9300], [300, 10500], [700, 11800], [1200, 12700], [1000, 13400], [1500, 14000], [1900, 15200], [2100, 16400], [2100, 16900], [2100, 17400], [2100, 17600], [2100, 17710]],
    mountain: (x, z) => Math.hypot(x - RATON.x, z - RATON.z) < RATON.radius * 0.75,
    town: { name: 'Santa Fe', kind: 'town', test: (_, z) => z > 16950 && z < 17650 }, depot: { name: 'Santa Fe Trading Post Depot', place: 'Santa Fe, NM' }, grade: 0.085 },
  // West: I-70 up into the Rockies.
  { id: 'i70w', name: 'I-70 West', from: 'CITY', to: 'jLoveland', towards: 'Loveland Pass · Grand Junction · Utah', exit: { node: { i: 0, j: 4 }, out: 2 },
    pts: [[X(0), 0], [-1300, -50], [-2000, -250], [-2500, 150], [-3100, -400], [-3600, 100], [-4200, -500], [-4700, 0], [-5300, -700], [-5800, -400], [-6200, -900]],
    mountain: (x) => x < -2300, grade: 0.09 },
  { id: 'loveland', name: 'US-6 Loveland Pass', from: 'jLoveland', to: 'loveland', towards: 'Loveland Ski Area', pts: [[-6200, -900], [-6250, -1300], [-6200, -1600], [-6200, -1800], [-6200, -1900], [-6200, -2010]],
    mountain: () => true, depot: { name: 'Loveland Ski Area Stores', place: 'Loveland Pass' }, grade: 0.09 },
  { id: 'i70w2', name: 'I-70 West', from: 'jLoveland', to: 'jDillon', towards: 'Dillon · Grand Junction', pts: [[-6200, -900], [-6900, -700], [-7600, -500], [-8300, -300], [-9000, -200]], mountain: () => true, grade: 0.09 },
  { id: 'dillon', name: 'Lake Dillon Ice Road', from: 'jDillon', to: 'dillon', towards: 'Lake Dillon Marina', pts: [[-9000, -200], [-9000, 150], [-9000, 600], [-9000, 1100], [-9000, 1500], [-9000, 1700], [-9000, 1810]],
    depot: { name: 'Lake Dillon Marina', place: 'Lake Dillon' } },
  { id: 'i70w3', name: 'I-70 West', from: 'jDillon', to: 'jGJ', towards: 'Glenwood Canyon · Grand Junction', pts: [[-9000, -200], [-9800, -400], [-10800, -200], [-12000, 200], [-13300, 500], [-14600, 400], [-15800, 700], [-17000, 800]],
    mountain: (x) => x > -14200, grade: 0.09 },
  { id: 'grandjct', name: 'US-6 Business', from: 'jGJ', to: 'grandjct', towards: 'Grand Junction', pts: [[-17000, 800], [-17050, 1300], [-17100, 1800], [-17100, 2000], [-17100, 2300], [-17100, 2400], [-17100, 2510]],
    town: { name: 'Grand Junction', kind: 'town', test: (_, z) => z > 1850 && z < 2420 }, depot: { name: 'Grand Junction Fruit & Freight', place: 'Grand Junction' } },
  { id: 'greenriver', name: 'I-70 West', from: 'jGJ', to: 'greenriver', towards: 'Green River, UT', pts: [[-17000, 800], [-18500, 600], [-20000, 300], [-21500, 200], [-21700, 200], [-22300, 200], [-22800, 200], [-22910, 200]],
    town: { name: 'Green River', kind: 'village', test: (x) => x < -21750 && x > -22750 }, depot: { name: 'Green River Supply', place: 'Green River, UT' } },
];

/** State borders, as tests on position. */
const STATES: Array<{ state: string; inside: (x: number, z: number) => boolean }> = [
  { state: 'Wyoming', inside: (_, z) => z < -9000 },
  { state: 'Nebraska', inside: (x, z) => x > 11000 && z < -1000 },
  { state: 'Kansas', inside: (x, z) => x > 11000 && z >= -1000 },
  { state: 'New Mexico', inside: (_, z) => z > 14000 },
  { state: 'Utah', inside: (x) => x < -19500 },
];

/** The state a point is in. */
export function stateAt(x: number, z: number): string {
  return STATES.find((s) => s.inside(x, z))?.state ?? 'Colorado';
}

/** Truck stops on the interstates (real towns along each one). */
const STOPS: Array<[string, string, number, number]> = [
  ['i25n2', 'Mead Travel Center', 0.45, 4.09], ['cheyenne', 'Wellington Travel Plaza', 0.35, 3.99], ['northplatte', 'Fort Morgan Truck Stop', 0.3, 3.79],
  ['northplatte', 'Sterling Fuel & Diner', 0.68, 3.85], ['goodland', 'Limon Travel Center', 0.4, 3.75], ['i25s', 'Castle Rock Fuel Stop', 0.55, 4.05],
  ['santafe', 'Trinidad Truck Stop', 0.28, 3.95], ['i70w2', 'Silverthorne Fuel', 0.7, 4.39], ['i70w3', 'Glenwood Springs Truck Stop', 0.55, 4.25],
  ['greenriver', 'Fruita Fuel Plaza', 0.2, 3.89], ['i25s2', 'Fountain Truck Plaza', 0.5, 3.92],
  ['i76', 'Denver Travel Center', 0.55, 3.69], ['i70w', 'Golden Truck Stop', 0.12, 3.89],
];

export class Region {
  readonly roads: RegionalRoad[] = [];
  readonly depots: Depot[] = [];
  readonly settlements: Settlement[] = [];
  readonly structures: Structure[] = [];
  readonly stations: Station[] = [];
  readonly stateLines: StateLine[] = [];
  /** Junction positions and heights. */
  readonly junctions = new Map<string, { x: number; y: number; z: number }>();
  /** Everything solid outside the city: buildings, depot warehouses and fences. */
  readonly solids: Rect[] = [];
  private readonly solidBuckets = new Map<number, Rect[]>();
  private readonly buckets = new Map<number, Array<[RegionalRoad, number]>>();
  /** Levelled ground: depot lots and fuel forecourts. */
  private readonly pads: Array<Rect & { y: number }> = [];

  constructor() {
    const along = (road: RegionalRoad, test: (x: number, z: number) => boolean): [number, number] => {
      let from = -1, to = -1;
      road.xs.forEach((x, i) => { if (test(x, road.zs[i])) { if (from < 0) from = i * SAMPLE; to = i * SAMPLE; } });
      return [from, to];
    };
    const specs = new Map<string, RoadSpec>();
    for (const sp of SPECS) {
      const road = new RegionalRoad(sp.id, sp.name, sp.pts);
      road.from = sp.from; road.to = sp.to; road.towards = sp.towards; road.exit = sp.exit ?? null;
      specs.set(sp.id, sp);
      if (sp.town) {
        const [a, b] = along(road, sp.town.test);
        if (a >= 0) {
          road.sections.push({ from: a, to: b, kind: sp.town.kind, name: sp.town.name });
          this.settlements.push({ name: sp.town.name, kind: sp.town.kind, road, from: a, to: b });
        }
      }
      if (sp.mountain) {
        const [a, b] = along(road, sp.mountain);
        if (a >= 0) road.sections.push({ from: a, to: b, kind: 'mountain', name: sp.name });
      }
      if (sp.id === 'dillon') {
        const [a, b] = along(road, (x, z) => Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.radius - 15);
        road.sections.push({ from: a, to: b, kind: 'ice', name: 'Lake Dillon ice road' });
      }
      this.roads.push(road);
    }

    // Heights: the city is at 0; junctions and road ends sit on the smoothed landscape.
    const nodeY = (name: string, x: number, z: number) => {
      if (name === 'CITY') return 0;
      if (!this.junctions.has(name)) this.junctions.set(name, { x, z, y: Math.round(natural(x, z)) });
      return this.junctions.get(name)!.y;
    };
    for (const road of this.roads) {
      const n = road.xs.length - 1;
      const y0 = nodeY(road.from, road.xs[0], road.zs[0]);
      const y1 = specs.get(road.id)!.depot ? Math.round(natural(road.xs[n], road.zs[n])) : nodeY(road.to, road.xs[n], road.zs[n]);
      road.profile(y0, road.id === 'dillon' ? Math.max(LAKE.level + 6, y1) : y1, specs.get(road.id)!.grade ?? 0.075);
    }
    // Bridges wherever the road rides well above the river valley it crosses.
    for (const road of this.roads) {
      let start = -1;
      for (let i = 0; i <= road.xs.length; i++) {
        const x = road.xs[i], z = road.zs[i];
        const overRiver = i < road.xs.length && RIVERS.some((r) => distToLine(r.points, x, z, r.valley + 40) < r.valley + 25);
        const above = overRiver && !road.onIce(i * SAMPLE) && road.ys[i] - carved(x, z) > 2.5;
        if (above && start < 0) start = i;
        if (!above && start >= 0) {
          const mid = Math.floor((start + i) / 2);
          const river = RIVERS.reduce((best, r) => (distToLine(r.points, road.xs[mid], road.zs[mid], 1e6) < distToLine(best.points, road.xs[mid], road.zs[mid], 1e6) ? r : best), RIVERS[0]);
          road.bridges.push({ from: Math.max(0, start * SAMPLE - 10), to: Math.min(road.length, (i - 1) * SAMPLE + 10), river: river.name });
          start = -1;
        }
      }
    }

    // A depot at the end of each road that serves one, its lot running on in the road's direction.
    for (const road of this.roads) {
      const d = specs.get(road.id)!.depot;
      if (!d) continue;
      const e = road.at(road.length);
      const fx = -Math.sin(e.heading), fz = -Math.cos(e.heading);
      let lot: Rect, gate: Side;
      if (Math.abs(fx) > Math.abs(fz)) {
        lot = fx > 0 ? { x0: e.x, x1: e.x + 110, z0: e.z - 55, z1: e.z + 55 } : { x0: e.x - 110, x1: e.x, z0: e.z - 55, z1: e.z + 55 };
        gate = fx > 0 ? 'west' : 'east';
      } else {
        lot = fz < 0 ? { x0: e.x - 55, x1: e.x + 55, z0: e.z - 100, z1: e.z } : { x0: e.x - 55, x1: e.x + 55, z0: e.z, z1: e.z + 100 };
        gate = fz < 0 ? 'south' : 'north';
      }
      const depot = makeDepot(road.id, d.name, d.place, lot, gate, e.y);
      this.depots.push(depot);
      this.pads.push({ ...depot.lot, y: depot.y });
    }

    // State lines: where each road passes from one state into the next.
    for (const road of this.roads) {
      for (let i = 1; i < road.xs.length; i++) {
        const a = stateAt(road.xs[i - 1], road.zs[i - 1]), b = stateAt(road.xs[i], road.zs[i]);
        if (a !== b) {
          this.stateLines.push({ state: b, road, t: i * SAMPLE + 20, dir: 1 });
          this.stateLines.push({ state: a, road, t: (i - 1) * SAMPLE - 20, dir: -1 });
        }
      }
    }

    // Truck stops: a forecourt on the right of the road, three diesel islands under a canopy.
    for (const [id, name, f, price] of STOPS) {
      const road = this.roads.find((r) => r.id === id)!;
      let t = road.length * f;
      while (road.onBridge(t) || road.section(t)) t += 40;
      const p = road.at(t);
      const rx = Math.cos(p.heading), rz = -Math.sin(p.heading), fx = -Math.sin(p.heading), fz = -Math.cos(p.heading);
      const cx = p.x + rx * 30, cz = p.z + rz * 30;
      // An axis-aligned forecourt around the centre, sized for a rig to swing through.
      const pad: Rect = { x0: cx - 34, x1: cx + 34, z0: cz - 34, z1: cz + 34 };
      const pumps = [-12, 0, 12].map((k) => ({ x: cx + fx * k + rx * 4, z: cz + fz * k + rz * 4 }));
      this.stations.push({ name, x: cx, y: p.y, z: cz, pad, pumps, price, heading: p.heading });
      this.pads.push({ ...pad, y: p.y });
      const sx = cx + rx * 22, sz = cz + rz * 22;
      this.addSolid({ x0: sx - 9, x1: sx + 9, z0: sz - 9, z1: sz + 9 });
    }

    this.buildSettlements();
    for (const d of this.depots) { this.addSolid(d.house); d.fences.forEach((f) => this.addSolid(f)); }

    for (const road of this.roads) {
      road.xs.forEach((x, i) => {
        const k = Math.floor(x / 50) * 100003 + Math.floor(road.zs[i] / 50);
        const b = this.buckets.get(k);
        if (b) b.push([road, i]); else this.buckets.set(k, [[road, i]]);
      });
    }
  }

  private addSolid(r: Rect): void {
    this.solids.push(r);
    for (let bx = Math.floor(r.x0 / 100); bx <= Math.floor(r.x1 / 100); bx++) {
      for (let bz = Math.floor(r.z0 / 100); bz <= Math.floor(r.z1 / 100); bz++) {
        const k = bx * 100003 + bz;
        const list = this.solidBuckets.get(k);
        if (list) list.push(r); else this.solidBuckets.set(k, [r]);
      }
    }
  }

  /** Solids within about 100 m of a point. */
  solidsNear(x: number, z: number): Rect[] {
    const out = new Set<Rect>();
    const bx = Math.floor(x / 100), bz = Math.floor(z / 100);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const r of this.solidBuckets.get((bx + dx) * 100003 + (bz + dz)) ?? []) out.add(r);
    return [...out];
  }

  /** Shops and offices line town main streets; houses with gardens line village roads. */
  private buildSettlements(): void {
    const r = seededRandom(31);
    for (const st of this.settlements) {
      const road = st.road;
      const a = road.at(st.from), b = road.at(st.to);
      const alongX = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
      const lo = alongX ? Math.min(a.x, b.x) : Math.min(a.z, b.z);
      const hi = alongX ? Math.max(a.x, b.x) : Math.max(a.z, b.z);
      const c = alongX ? (a.z + b.z) / 2 : (a.x + b.x) / 2;
      const town = st.kind === 'town';
      for (const side of [-1, 1]) {
        let s = lo + 10;
        while (s < hi - 10) {
          const w = town ? 12 + r() * 10 : 8 + r() * 3;
          const setback = town ? 10.5 : 13 + r() * 4;
          const depth = town ? 12 + r() * 10 : 7 + r() * 3;
          const n0 = c + side * setback, n1 = c + side * (setback + depth);
          const rect: Rect = alongX
            ? { x0: s, x1: s + w, z0: Math.min(n0, n1), z1: Math.max(n0, n1) }
            : { z0: s, z1: s + w, x0: Math.min(n0, n1), x1: Math.max(n0, n1) };
          const mid = road.at(Math.max(0, Math.min(road.length, st.from + ((s + w / 2 - lo) / (hi - lo)) * (st.to - st.from))));
          this.structures.push({ ...rect, height: town ? 7 + r() * 11 : 5 + r(), kind: town ? 'shop' : 'house', style: Math.floor(r() * 5), y: mid.y, faces: alongX ? 'z' : 'x' });
          this.addSolid(rect);
          s += w + (town ? (r() < 0.2 ? 6 : 0.5) : 10 + r() * 10);
        }
      }
    }
  }

  /** Nearest point on any country road within `max` metres. */
  nearest(x: number, z: number, max = 200): Nearest | null {
    const hx = Math.floor(x / 50), hz = Math.floor(z / 50);
    const rings = Math.ceil(max / 50);
    let bestRoad: RegionalRoad | null = null, bestI = 0, bestD = Infinity;
    for (let r = 0; r <= rings; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const bucket = this.buckets.get((hx + dx) * 100003 + (hz + dz));
        if (!bucket) continue;
        for (const [road, i] of bucket) {
          const d = (road.xs[i] - x) ** 2 + (road.zs[i] - z) ** 2;
          if (d < bestD) { bestD = d; bestRoad = road; bestI = i; }
        }
      }
      if (bestRoad && Math.sqrt(bestD) < (r - 0.5) * 50) break;
    }
    if (!bestRoad || Math.sqrt(bestD) > max) return null;
    const road: RegionalRoad = bestRoad, i = bestI;
    const h = road.hs[i];
    const rx = Math.cos(h), rz = -Math.sin(h), fx = -Math.sin(h), fz = -Math.cos(h);
    const along = (x - road.xs[i]) * fx + (z - road.zs[i]) * fz;
    const l = (x - road.xs[i]) * rx + (z - road.zs[i]) * rz;
    const t = Math.max(0, Math.min(road.length, i * SAMPLE + along));
    return { road, t, l, distance: Math.abs(l) };
  }

  depotAt(x: number, z: number, margin = 0): Depot | null {
    return this.depots.find((d) => x > d.lot.x0 - margin && x < d.lot.x1 + margin && z > d.lot.z0 - margin && z < d.lot.z1 + margin) ?? null;
  }

  /** Width either side of a road that is levelled. */
  private corridor(road: RegionalRoad, t: number): number {
    const s = road.section(t);
    if (s && (s.kind === 'town' || s.kind === 'village')) return 70;
    if (t < 60 || t > road.length - 60) return 60;
    return 24;
  }

  /**
   * Driving surface height outside the city: the road where there is one, levelled corridors and
   * depot lots, the frozen lake's ice, otherwise the landscape.
   */
  surface(x: number, z: number): number { return this.height(x, z, false); }

  /** Terrain mesh height: as {@link surface}, but the lake bed instead of its ice. */
  ground(x: number, z: number): number { return this.height(x, z, true); }

  private height(x: number, z: number, bed: boolean): number {
    const fromCity = Math.max(Math.abs(x), Math.abs(z)) - CITY_HALF;
    let h = carved(x, z);
    const dl = Math.hypot(x - LAKE.x, z - LAKE.z);
    if (dl < LAKE.radius + 300) {
      const lakeBed = LAKE.level - (bed ? 5 * Math.max(0, 1 - dl / LAKE.radius) + 0.6 : 0);
      h = lakeBed + (h - lakeBed) * smoothstep(LAKE.radius, LAKE.radius + 300, dl);
      if (!bed && dl < LAKE.radius) h = Math.max(h, LAKE.level);
    }
    for (const d of this.pads) {
      const ox = Math.max(d.x0 - x, 0, x - d.x1), oz = Math.max(d.z0 - z, 0, z - d.z1);
      if (ox > 90 || oz > 90) continue;
      h = d.y + (h - d.y) * smoothstep(8, 90, Math.hypot(ox, oz));
    }
    // The road corridor comes last so nothing (a depot's levelled ground included) can bury the road.
    const near = this.nearest(x, z, 200);
    if (near) {
      const p = near.road.at(near.t);
      if (near.road.onBridge(near.t)) {
        // The deck, where you drive; the valley stays open underneath.
        if (!bed && near.distance < ROAD_HALF_WIDTH + 0.6) return p.y;
      } else {
        const w = this.corridor(near.road, near.t);
        h = p.y + (h - p.y) * smoothstep(w, w + 90, near.distance);
      }
      if (bed && near.road.onIce(near.t) && near.distance > 7) h = Math.min(h, LAKE.level - 0.6);
    }
    // The city and its edge are flat at 0.
    return h * smoothstep(20, 260, fromCity);
  }

  /**
   * Bridge railings: if (x, z) is past the edge of a bridge deck, the way back onto it and how far
   * past the rail it is.
   */
  railing(x: number, z: number): { nx: number; nz: number; depth: number } | null {
    const near = this.nearest(x, z, 20);
    if (!near || !near.road.onBridge(near.t)) return null;
    const edge = ROAD_HALF_WIDTH - 0.25;
    if (near.distance < edge || near.distance > ROAD_HALF_WIDTH + 4) return null;
    const p = near.road.at(near.t);
    const s = Math.sign(near.l);
    return { nx: -Math.cos(p.heading) * s, nz: Math.sin(p.heading) * s, depth: near.distance - edge };
  }

  /** The station whose forecourt contains (x, z), if any. */
  stationAt(x: number, z: number): Station | null {
    return this.stations.find((s) => x > s.pad.x0 && x < s.pad.x1 && z > s.pad.z0 && z < s.pad.z1) ?? null;
  }

  onIce(x: number, z: number): boolean { return Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.radius; }

  /** 0..1: how snowy the ground is (the high Rockies and Raton Pass, and around the frozen lake). */
  snow(x: number, z: number, y: number): number {
    return Math.max(smoothstep(300, 430, y), smoothstep(1900, 1200, Math.hypot(x - LAKE.x, z - LAKE.z)));
  }

  /** Tyre grip here, given whether winter tyres are fitted. */
  grip(x: number, z: number, y: number, winterTyres: boolean): number {
    if (this.onIce(x, z)) return winterTyres ? 0.5 : 0.2;
    const s = this.snow(x, z, y);
    return 1 - s * (winterTyres ? 0.15 : 0.45);
  }

  /** Truck speed limit, mph, at a point on (or near) a country road. */
  limit(x: number, z: number): number {
    const n = this.nearest(x, z, 40);
    return n ? n.road.limit(n.t) : 75;
  }
}
