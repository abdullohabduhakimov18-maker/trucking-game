import {
  BLOCKS, BUILD_LINE, LANE_W, PITCH, ROAD_HALF, SIDEWALK, STOP_LINE,
} from './config';
import { makeDepot, type Depot, type Side } from './depot';
import { seededRandom } from './noise';

/**
 * The city: a square grid of two-way streets (two lanes each way, driving on the right),
 * blocks of buildings with pavements, a few parks, and the Long Haul distribution
 * warehouse. World axes: +x is east, +z is south; heading 0 faces north (-z).
 */

export const LINES = BLOCKS + 1;
/** Coordinate of street line `i` (an avenue's x, or a street's z). */
export const lineAt = (i: number): number => (i - BLOCKS / 2) * PITCH;
export const CITY_HALF = (BLOCKS / 2) * PITCH;

/** East-west streets, north to south. */
export const STREETS = ['Harbor Street', 'Elm Street', 'Oak Street', 'Maple Street', 'Market Street', 'Cedar Street', 'Union Street', 'Mill Street', 'Church Street'];
/** North-south avenues, west to east. */
export const AVENUES = ['1st Avenue', '2nd Avenue', '3rd Avenue', '4th Avenue', '5th Avenue', '6th Avenue', '7th Avenue', '8th Avenue', '9th Avenue'];

export interface Rect { x0: number; z0: number; x1: number; z1: number }

/** Half the width of the warehouse gate. */
export const GATE_HALF = 22;

export interface Building extends Rect {
  height: number;
  /** Facade style index. */
  style: number;
  /** Which street the frontage faces: 0 east, 1 south, 2 west, 3 north. */
  faces: Dir;
}

export type BlockKind = 'buildings' | 'park' | 'depot';
export interface Block {
  bi: number; bj: number; kind: BlockKind; curb: Rect;
  /** Road-level ground inside the block: a service alley right through it and the car park behind the buildings. */
  alley?: Rect; lot?: Rect;
}

/** A car parked in a block's car park (static scenery, but solid). */
export interface ParkedCar { x: number; z: number; heading: number; seed: number }

/** Travel directions: 0 east, 1 south, 2 west, 3 north. */
export type Dir = 0 | 1 | 2 | 3;
export const DIR_VEC: ReadonlyArray<readonly [number, number]> = [[1, 0], [0, 1], [-1, 0], [0, -1]];
export const opposite = (d: Dir): Dir => ((d + 2) % 4) as Dir;
/** three.js yaw for travelling in direction `d` (forward = (-sin h, -cos h)). */
export const headingOf = (d: Dir): number => Math.atan2(-DIR_VEC[d][0], -DIR_VEC[d][1]);
/** Unit vector to the right of travel direction `d`. */
export const rightOf = (d: Dir): [number, number] => [-DIR_VEC[d][1], DIR_VEC[d][0]];
export const axisOf = (d: Dir): 'ew' | 'ns' => (d % 2 === 0 ? 'ew' : 'ns');

export interface Node { i: number; j: number }
export const nodeKey = (n: Node): number => n.i * 100 + n.j;
export const inBounds = (n: Node): boolean => n.i >= 0 && n.j >= 0 && n.i < LINES && n.j < LINES;
export const step = (n: Node, d: Dir): Node => ({ i: n.i + DIR_VEC[d][0], j: n.j + DIR_VEC[d][1] });
export const nodePos = (n: Node): { x: number; z: number } => ({ x: lineAt(n.i), z: lineAt(n.j) });

/** Name of the street that runs through node `n` in direction `d`. */
export const streetName = (n: Node, d: Dir): string => (axisOf(d) === 'ew' ? STREETS[n.j] : AVENUES[n.i]);

/** Direction from `a` to the neighbouring node `b`. */
export function dirBetween(a: Node, b: Node): Dir {
  if (b.i > a.i) return 0;
  if (b.j > a.j) return 1;
  if (b.i < a.i) return 2;
  return 3;
}

/** Signed turn from travelling `from` to travelling `to`: -1 left, 0 straight, 1 right, 2 U-turn. */
export function turnOf(from: Dir, to: Dir): -1 | 0 | 1 | 2 {
  const d = (to - from + 4) % 4;
  return d === 0 ? 0 : d === 1 ? 1 : d === 3 ? -1 : 2;
}

export type Signal = 'green' | 'amber' | 'red';
const CYCLE = 40;

/** Traffic-light state at intersection (i, j) for traffic travelling along `axis`, at real time `time`. */
export function signalAt(i: number, j: number, axis: 'ew' | 'ns', time: number): Signal {
  const p = (time + ((i + j) % 2) * 9 + (i * 3 + j * 5) % 4) % CYCLE;
  const ew: Signal = p < 15 ? 'green' : p < 18.5 ? 'amber' : 'red';
  const ns: Signal = p < 20 ? 'red' : p < 35 ? 'green' : p < 38.5 ? 'amber' : 'red';
  return axis === 'ew' ? ew : ns;
}

/** A curbside loading zone on the right of a street segment travelled from `a` to `b`. */
export interface LoadingZone {
  a: Node;
  b: Node;
  dir: Dir;
  /** Centre of the zone and its extent along / across the street. */
  x: number;
  z: number;
  length: number;
  address: string;
}

export interface Located {
  kind: 'box' | 'segment' | 'yard' | 'off';
  /** For 'box': the intersection. For 'segment': the node being driven towards. */
  node: Node;
  /** For 'segment': travel direction along it. */
  dir: Dir;
  /** Distance to `node` (segment) or 0. */
  distance: number;
}

export class City {
  readonly blocks: Block[] = [];
  readonly buildings: Building[] = [];
  /** Solid obstacles: buildings, warehouses, fences. */
  readonly solids: Rect[] = [];
  readonly parked: ParkedCar[] = [];
  /** Depots in the city; the first is the logistmate hub where every shift starts. */
  readonly depots: Depot[] = [];
  private readonly solidsByBlock = new Map<number, Rect[]>();

  constructor(seed = 77) {
    const r = seededRandom(seed);
    const parks = new Set(['2,5', '5,2']);
    const depotBlocks: Array<[number, number, string, Side]> = [
      [1, 1, 'logistmate.uz Hub', 'south'], [6, 1, 'Market Hall Depot', 'west'], [2, 6, 'Southside Distribution', 'north'], [5, 5, 'Central Cold Store', 'east'],
    ];
    for (let bi = 0; bi < BLOCKS; bi++) {
      for (let bj = 0; bj < BLOCKS; bj++) {
        const curb: Rect = { x0: lineAt(bi) + ROAD_HALF, z0: lineAt(bj) + ROAD_HALF, x1: lineAt(bi + 1) - ROAD_HALF, z1: lineAt(bj + 1) - ROAD_HALF };
        const dep = depotBlocks.find(([i, j]) => i === bi && j === bj);
        const kind: BlockKind = dep ? 'depot' : parks.has(`${bi},${bj}`) ? 'park' : 'buildings';
        const block: Block = { bi, bj, kind, curb };
        this.blocks.push(block);
        if (kind === 'buildings') this.fillBlock(block, r);
        if (dep) {
          const d = makeDepot(`city-${bi}-${bj}`, dep[2], 'City', curb, dep[3], 0, GATE_HALF);
          this.depots.push(d);
          this.addSolid(block, d.house);
          for (const f of d.fences) this.addSolid(block, f);
        }
      }
    }
    // Keep the hub first.
    this.depots.sort((a, b) => (a.name.startsWith('logistmate') ? -1 : b.name.startsWith('logistmate') ? 1 : 0));
  }

  get hub(): Depot { return this.depots[0]; }

  private addSolid(block: Block, rect: Rect): void {
    this.solids.push(rect);
    const k = block.bi * 100 + block.bj;
    const list = this.solidsByBlock.get(k);
    if (list) list.push(rect); else this.solidsByBlock.set(k, [rect]);
  }

  /**
   * Lines each side of a block with buildings of varied width, depth and height, leaving a service
   * alley right through the block (alternately north-south and east-west) and a car park in the
   * middle behind the buildings, its bays along both sides of the alley.
   */
  private fillBlock(block: Block, r: () => number): void {
    const b = block.curb;
    const inner: Rect = { x0: b.x0 + SIDEWALK, z0: b.z0 + SIDEWALK, x1: b.x1 - SIDEWALK, z1: b.z1 - SIDEWALK };
    const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    const downtown = Math.exp(-((cx * cx + cz * cz) / (330 * 330)));
    const height = () => (9 + r() * 16) * (1 + downtown * (1.5 + r() * 2.5));
    const depthMax = (inner.z1 - inner.z0) * 0.3;
    const ALLEY = 4.6; // half width: a 9 m service road, room for a rig to squeeze through
    const alongZ = (block.bi + block.bj) % 2 === 0;
    block.alley = alongZ ? { x0: cx - ALLEY, x1: cx + ALLEY, z0: b.z0 - 0.5, z1: b.z1 + 0.5 } : { x0: b.x0 - 0.5, x1: b.x1 + 0.5, z0: cz - ALLEY, z1: cz + ALLEY };
    const lot: Rect = { x0: inner.x0 + depthMax + 1, x1: inner.x1 - depthMax - 1, z0: inner.z0 + depthMax + 1, z1: inner.z1 - depthMax - 1 };
    block.lot = lot;
    const row = (from: number, to: number, place: (a: number, b: number, depth: number) => Rect, faces: Dir) => {
      let a = from;
      while (a < to - 6) {
        let w = 14 + r() * 22;
        if (to - (a + w) < 12) w = to - a;
        const depth = 16 + r() * (depthMax - 16);
        const rect = place(a, a + w, depth);
        const bld: Building = { ...rect, height: height(), style: Math.floor(r() * 5), faces };
        this.buildings.push(bld);
        this.addSolid(block, rect);
        a += w + (r() < 0.12 ? 3 + r() * 4 : 0); // the odd gap between buildings
      }
    };
    /** A row split around the alley where it crosses. */
    const split = (from: number, to: number, cut: boolean, centre: number, place: (a: number, b: number, depth: number) => Rect, faces: Dir) => {
      if (!cut) return row(from, to, place, faces);
      row(from, centre - ALLEY - 1, place, faces);
      row(centre + ALLEY + 1, to, place, faces);
    };
    const ns = depthMax;
    split(inner.x0, inner.x1, alongZ, cx, (a, c, d) => ({ x0: a, x1: c, z0: inner.z0, z1: inner.z0 + Math.min(d, ns) }), 3);
    split(inner.x0, inner.x1, alongZ, cx, (a, c, d) => ({ x0: a, x1: c, z0: inner.z1 - Math.min(d, ns), z1: inner.z1 }), 1);
    split(inner.z0 + ns + 1, inner.z1 - ns - 1, !alongZ, cz, (a, c, d) => ({ z0: a, z1: c, x0: inner.x0, x1: inner.x0 + d }), 2);
    split(inner.z0 + ns + 1, inner.z1 - ns - 1, !alongZ, cz, (a, c, d) => ({ z0: a, z1: c, x0: inner.x1 - d, x1: inner.x1 }), 0);
    // Parking bays nose-in along both sides of the alley, about half of them taken.
    const BAY = 2.8, DEPTH = 5.4;
    const occupancy = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 0.15 : 0.35;
    for (const side of [-1, 1]) {
      const from = alongZ ? lot.z0 + 1 : lot.x0 + 1, to = alongZ ? lot.z1 - 1 : lot.x1 - 1;
      for (let a = from + BAY / 2; a < to - BAY / 2; a += BAY) {
        if (r() > occupancy) continue;
        const off = side * (ALLEY + DEPTH / 2);
        const x = alongZ ? cx + off : a, z = alongZ ? a : cz + off;
        // Cars park nose-in, facing away from the alley.
        const heading = alongZ ? (side > 0 ? -Math.PI / 2 : Math.PI / 2) : (side > 0 ? Math.PI : 0);
        this.parked.push({ x, z, heading, seed: Math.floor(r() * 1e6) });
        const hw = alongZ ? 2.3 : 0.95, hd = alongZ ? 0.95 : 2.3;
        this.addSolid(block, { x0: x - hw, x1: x + hw, z0: z - hd, z1: z + hd });
      }
    }
  }

  blockAt(x: number, z: number): Block | null {
    const bi = Math.floor((x - lineAt(0)) / PITCH), bj = Math.floor((z - lineAt(0)) / PITCH);
    if (bi < 0 || bj < 0 || bi >= BLOCKS || bj >= BLOCKS) return null;
    return this.blocks[bi * BLOCKS + bj];
  }

  /** Solids in the block containing (x, z) and its neighbours. */
  solidsNear(x: number, z: number): Rect[] {
    const bi = Math.floor((x - lineAt(0)) / PITCH), bj = Math.floor((z - lineAt(0)) / PITCH);
    const out: Rect[] = [];
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const list = this.solidsByBlock.get((bi + di) * 100 + (bj + dj));
      if (list) out.push(...list);
    }
    return out;
  }

  /** True on a raised pavement or lot (not road, not the flush warehouse yard). */
  isRaised(x: number, z: number): boolean {
    const b = this.blockAt(x, z);
    if (!b || b.kind === 'depot') return false;
    const c = b.curb;
    if (!(x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1)) return false;
    // The alley and car park are at road level.
    for (const f of [b.alley, b.lot]) if (f && x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1) return false;
    return true;
  }

  /** The depot whose lot contains (x, z), if any. */
  depotAt(x: number, z: number): Depot | null {
    return this.depots.find((d) => x > d.lot.x0 && x < d.lot.x1 && z > d.lot.z0 && z < d.lot.z1) ?? null;
  }

  /** Works out where a point is on the street network, given the direction of travel. */
  locate(x: number, z: number, heading: number): Located {
    const fx = -Math.sin(heading), fz = -Math.cos(heading);
    const ni = Math.round((x - lineAt(0)) / PITCH), nj = Math.round((z - lineAt(0)) / PITCH);
    const near: Node = { i: Math.max(0, Math.min(LINES - 1, ni)), j: Math.max(0, Math.min(LINES - 1, nj)) };
    const np = nodePos(near);
    if (Math.abs(x - np.x) < STOP_LINE && Math.abs(z - np.z) < STOP_LINE) return { kind: 'box', node: near, dir: 0, distance: 0 };
    if (this.depotAt(x, z)) return { kind: 'yard', node: near, dir: 1, distance: 0 };
    const onEW = Math.abs(z - np.z) < BUILD_LINE && Math.abs(x) < CITY_HALF;
    const onNS = Math.abs(x - np.x) < BUILD_LINE && Math.abs(z) < CITY_HALF;
    if (onEW && (!onNS || Math.abs(fx) >= Math.abs(fz))) {
      const dir: Dir = fx >= 0 ? 0 : 2;
      const i = dir === 0 ? Math.floor((x - lineAt(0)) / PITCH) + 1 : Math.floor((x - lineAt(0)) / PITCH);
      const node = { i: Math.max(0, Math.min(LINES - 1, i)), j: near.j };
      return { kind: 'segment', node, dir, distance: Math.abs(lineAt(node.i) - x) };
    }
    if (onNS) {
      const dir: Dir = fz >= 0 ? 1 : 3;
      const j = dir === 1 ? Math.floor((z - lineAt(0)) / PITCH) + 1 : Math.floor((z - lineAt(0)) / PITCH);
      const node = { i: near.i, j: Math.max(0, Math.min(LINES - 1, j)) };
      return { kind: 'segment', node, dir, distance: Math.abs(lineAt(node.j) - z) };
    }
    return { kind: 'off', node: near, dir: 0, distance: 0 };
  }

  /**
   * Shortest legal route through the grid (no U-turns at intersections, turns cost a little
   * extra) from arriving at `start` heading `inDir`, to arriving at `goal` heading `goalDir`.
   * Returns the nodes visited after `start`, or null.
   */
  route(start: Node, inDir: Dir | null, goal: Node, goalDir: Dir): Node[] | null {
    type S = { n: Node; d: Dir | null; cost: number; path: Node[] };
    const best = new Map<string, number>();
    const open: S[] = [{ n: start, d: inDir, cost: 0, path: [] }];
    while (open.length) {
      open.sort((a, b) => a.cost - b.cost);
      const s = open.shift()!;
      if (s.n.i === goal.i && s.n.j === goal.j && s.d === goalDir) return s.path;
      const key = `${nodeKey(s.n)}:${s.d}`;
      if ((best.get(key) ?? Infinity) <= s.cost) continue;
      best.set(key, s.cost);
      for (const d of [0, 1, 2, 3] as Dir[]) {
        if (s.d !== null && d === opposite(s.d)) continue;
        const n = step(s.n, d);
        if (!inBounds(n)) continue;
        const turn = s.d === null ? 0 : turnOf(s.d, d);
        open.push({ n, d, cost: s.cost + PITCH + (turn === 0 ? 0 : turn === -1 ? 45 : 30), path: [...s.path, n] });
      }
    }
    return null;
  }

  /** A street address for a point beside the street segment a→b (on the right of travel). */
  address(a: Node, b: Node, along: number): string {
    const d = dirBetween(a, b);
    const ew = axisOf(d) === 'ew';
    const block = Math.min(a.i, b.i) * (ew ? 1 : 0) + Math.min(a.j, b.j) * (ew ? 0 : 1);
    const right = rightOf(d);
    const even = ew ? right[1] > 0 : right[0] > 0;
    const n = (block + 1) * 100 + Math.round(along / 6) * 2 + (even ? 0 : 1);
    return `${n} ${ew ? STREETS[a.j] : AVENUES[a.i]}`;
  }

  /** A loading zone halfway along the segment a→b, on the right-hand curb. */
  loadingZone(a: Node, b: Node): LoadingZone {
    const d = dirBetween(a, b);
    const pa = nodePos(a), pb = nodePos(b);
    const [rx, rz] = rightOf(d);
    const off = ROAD_HALF - LANE_W / 2;
    return {
      a, b, dir: d,
      x: (pa.x + pb.x) / 2 + rx * off,
      z: (pa.z + pb.z) / 2 + rz * off,
      length: 34,
      address: this.address(a, b, PITCH / 2),
    };
  }
}
