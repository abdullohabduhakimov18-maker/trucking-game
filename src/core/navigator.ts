import {
  CITY_HALF, City, DIR_VEC, dirBetween, headingOf, inBounds, nodePos, opposite, rightOf, step, streetName, turnOf,
  type Dir, type Node,
} from './city';
import { PITCH } from './config';
import type { Depot, Side } from './depot';
import { wrapAngle } from './math';
import type { Region, RegionalRoad } from './region';


export type Arrow = 'left' | 'right' | 'straight' | 'uturn' | 'arrive';

export interface Guidance {
  arrow: Arrow;
  text: string;
  /** Metres to the manoeuvre. */
  distance: number;
  /** Metres left to the destination (approximate). */
  remaining: number;
  /** Route polyline for the map. */
  route: Array<{ x: number; z: number }>;
}

const SIDE_OUT: Record<Side, Dir> = { south: 1, north: 3, east: 0, west: 2 };

/** Turn-by-turn directions anywhere in the city and region. */
export class Navigator {
  /** Where each country road leads: [from, to] network places. */
  private readonly ENDS: Record<string, [string, string]> = {};
  /** City exits: the boundary intersection each road leaves from, and the direction out. */
  private readonly EXITS: Record<string, { node: Node; out: Dir }> = {};

  constructor(private readonly city: City, private readonly region: Region) {
    for (const r of region.roads) {
      this.ENDS[r.id] = [r.from, r.to];
      if (r.exit) this.EXITS[r.id] = r.exit;
    }
  }

  private road(id: string): RegionalRoad { return this.region.roads.find((r) => r.id === id)!; }

  /** Network place a depot belongs to: 'CITY' or the id of the country road it ends. */
  /** Which way a destination lies from Denver and by which highway, e.g. "North · I-25 North". */
  routeTo(d: Depot): string {
    if (d.place === 'City') return 'Across town · Denver streets';
    const path = this.roadPath('CITY', this.placeOf(d));
    const first = path?.[0] ? this.region.roads.find((r) => r.id === path[0][0]) : null;
    const compass = first?.exit ? ['East', 'South', 'West', 'North'][first.exit.out] : '';
    return `${compass} · ${first?.name ?? ''}`;
  }

  private placeOf(d: Depot): string { return d.place === 'City' ? 'CITY' : d.id; }

  /** Shortest sequence of country roads from place `from` to place `to`, as [roadId, direction] pairs. */
  private roadPath(from: string, to: string): Array<[string, 1 | -1]> | null {
    if (from === to) return [];
    const queue: Array<{ at: string; path: Array<[string, 1 | -1]>; cost: number }> = [{ at: from, path: [], cost: 0 }];
    const seen = new Set<string>();
    while (queue.length) {
      queue.sort((a, b) => a.cost - b.cost);
      const s = queue.shift()!;
      if (s.at === to) return s.path;
      if (seen.has(s.at)) continue;
      seen.add(s.at);
      for (const [id, [a, b]] of Object.entries(this.ENDS)) {
        const len = this.road(id).length;
        if (a === s.at) queue.push({ at: b, path: [...s.path, [id, 1]], cost: s.cost + len });
        if (b === s.at) queue.push({ at: a, path: [...s.path, [id, -1]], cost: s.cost + len });
      }
    }
    return null;
  }

  /** The two ways to reach a city depot's gate: [from node, to node] along the gate's street. */
  private gateApproaches(d: Depot): Array<{ a: Node; b: Node }> {
    const out = SIDE_OUT[d.gateSide];
    const [ox, oz] = DIR_VEC[out];
    // The street just outside the gate, and the two intersections at either end of the block side.
    const gx = d.gate.x + ox * 12, gz = d.gate.z + oz * 12;
    const i0 = Math.floor((gx + CITY_HALF) / PITCH), j0 = Math.floor((gz + CITY_HALF) / PITCH);
    const ri = Math.round((gx + CITY_HALF) / PITCH), rj = Math.round((gz + CITY_HALF) / PITCH);
    const [a, b] = ox !== 0 ? [{ i: ri, j: j0 }, { i: ri, j: j0 + 1 }] : [{ i: i0, j: rj }, { i: i0 + 1, j: rj }];
    return [{ a, b }, { a: b, b: a }];
  }

  /** Which way to turn into a depot gate when driving in direction `d` past it. */
  private sideOfGate(d: Depot, travel: Dir): 'left' | 'right' {
    const [ox, oz] = DIR_VEC[SIDE_OUT[d.gateSide]];
    const [rx, rz] = rightOf(travel);
    return rx * -ox + rz * -oz > 0 ? 'right' : 'left';
  }

  /** City streets: directions from a node (arriving in `inDir`) to a target node and arrival direction. */
  private cityLeg(node: Node, inDir: Dir, distance: number, goal: Node, goalDir: Dir, finalText: string, finalArrow: Arrow): Guidance | null {
    const here = nodePos(node);
    const path = node.i === goal.i && node.j === goal.j && inDir === goalDir ? [] : this.city.route(node, inDir, goal, goalDir);
    if (!path) return null;
    const route = [here, ...path.map(nodePos)];
    let dir = inDir, at = node, dist = distance;
    for (let k = 0; k < path.length; k++) {
      const out = dirBetween(at, path[k]);
      const turn = turnOf(dir, out);
      if (turn !== 0) {
        return { arrow: turn < 0 ? 'left' : 'right', text: `Turn ${turn < 0 ? 'left' : 'right'} onto ${streetName(at, out)}`, distance: dist, remaining: distance + path.length * PITCH, route };
      }
      dist += PITCH;
      dir = out;
      at = path[k];
    }
    return { arrow: finalArrow, text: finalText, distance: Math.max(0, dist - PITCH / 2), remaining: distance + path.length * PITCH, route };
  }

  /** Directions from a point in the city grid (node ahead, travel direction) to the target depot. */
  private fromCity(node: Node, inDir: Dir, distance: number, x: number, z: number, target: Depot): Guidance {
    if (target.place === 'City') {
      let best: Guidance | null = null;
      for (const { a, b } of this.gateApproaches(target)) {
        if (!inBounds(a) || !inBounds(b)) continue;
        const travel = dirBetween(a, b);
        const side = this.sideOfGate(target, travel);
        // Already on the right stretch, heading the right way.
        if (node.i === b.i && node.j === b.j && inDir === travel) {
          const gateDist = Math.abs((target.gate.x - x) * DIR_VEC[travel][0] + (target.gate.z - z) * DIR_VEC[travel][1]);
          return { arrow: side, text: `Turn ${side} into ${target.name}`, distance: gateDist, remaining: gateDist + 60, route: [{ x, z }, target.gate] };
        }
        const g = this.cityLeg(node, inDir, distance, b, travel, `Turn ${side} into ${target.name}`, side);
        if (g && (!best || g.remaining < best.remaining)) best = g;
      }
      if (best) { best.route = [{ x, z }, ...best.route, target.gate]; return best; }
      return { arrow: 'uturn', text: 'Turn around when it is safe', distance: 0, remaining: Math.hypot(target.gate.x - x, target.gate.z - z), route: [{ x, z }, target.gate] };
    }
    // Leaving the city: head for the exit of the first country road on the way.
    const path = this.roadPath('CITY', this.placeOf(target))!;
    const [firstId] = path[0];
    const exit = this.EXITS[firstId];
    const roadLen = path.reduce((a, [id]) => a + this.road(id).length, 0);
    const toward = target.place;
    if (node.i === exit.node.i && node.j === exit.node.j && inDir === exit.out) {
      const g = this.onRoads(path, firstId, 0, 1, x, z, target);
      return { ...g, distance: distance + g.distance, remaining: distance + g.remaining };
    }
    const leg = this.cityLeg(node, inDir, distance, exit.node, exit.out, `Leave the city towards ${toward}`, 'straight');
    if (!leg) return { arrow: 'uturn', text: 'Turn around when it is safe', distance: 0, remaining: roadLen, route: [{ x, z }] };
    leg.route = [{ x, z }, ...leg.route, ...this.roadPoints(path, firstId, 0, target)];
    leg.remaining += roadLen;
    return leg;
  }

  /** Samples of the remaining country roads on the way, for the map. */
  private roadPoints(path: Array<[string, 1 | -1]>, fromId: string, fromT: number, target: Depot): Array<{ x: number; z: number }> {
    const pts: Array<{ x: number; z: number }> = [];
    let started = false;
    for (const [id, dir] of path) {
      const road = this.road(id);
      if (id === fromId) started = true;
      if (!started) continue;
      const t0 = id === fromId ? fromT : dir > 0 ? 0 : road.length;
      const t1 = dir > 0 ? road.length : 0;
      const n = Math.max(4, Math.ceil(Math.abs(t1 - t0) / 40));
      for (let k = 0; k <= n; k++) { const p = road.at(t0 + ((t1 - t0) * k) / n); pts.push({ x: p.x, z: p.z }); }
    }
    pts.push(target.place === 'City' ? target.gate : { x: (target.lot.x0 + target.lot.x1) / 2, z: (target.lot.z0 + target.lot.z1) / 2 });
    return pts;
  }

  /** Directions while on country road `roadId` at `t`, travelling in direction `dir`, following `path`. */
  private onRoads(path: Array<[string, 1 | -1]>, roadId: string, t: number, dir: 1 | -1, x: number, z: number, target: Depot): Guidance {
    const k = path.findIndex(([id]) => id === roadId);
    const road = this.road(roadId);
    const want = path[k][1];
    const route = [{ x, z }, ...this.roadPoints(path, roadId, t, target)];
    const rest = path.slice(k + 1).reduce((a, [id]) => a + this.road(id).length, 0);
    const toEnd = want > 0 ? road.length - t : t;
    if (dir !== want) return { arrow: 'uturn', text: 'Wrong way: turn around when it is safe', distance: 0, remaining: road.length - toEnd + road.length + rest, route };
    if (k === path.length - 1) {
      if (target.place === 'City') return { arrow: 'straight', text: `Continue into the city towards ${target.name}`, distance: toEnd, remaining: toEnd + 400, route };
      return { arrow: 'straight', text: `Continue on ${road.name} to ${target.name}`, distance: toEnd, remaining: toEnd, route };
    }
    const via = this.ENDS[roadId][want > 0 ? 1 : 0];
    if (via === 'CITY') return { arrow: 'straight', text: `Continue into the city, then follow the GPS towards ${target.place === 'City' ? 'Denver' : target.place}`, distance: toEnd, remaining: toEnd + rest + 600, route };
    const [nextId, nextDir] = path[k + 1];
    const next = this.road(nextId);
    const endHeading = road.at(want > 0 ? road.length : 0).heading + (want > 0 ? 0 : Math.PI);
    const nextHeading = next.at(nextDir > 0 ? 0 : next.length).heading + (nextDir > 0 ? 0 : Math.PI);
    const turn = wrapAngle(nextHeading - endHeading);
    const name = nextDir > 0 ? `${next.name} towards ${next.towards}` : next.from === 'CITY' ? `${next.name} towards Denver` : next.name;
    if (Math.abs(turn) < 0.35) return { arrow: 'straight', text: `At the junction, keep straight on ${name}`, distance: toEnd, remaining: toEnd + rest, route };
    const side = turn > 0 ? 'left' : 'right';
    return { arrow: side, text: `At the junction, turn ${side} onto ${name}`, distance: toEnd, remaining: toEnd + rest, route };
  }

  /** Last directions given outside an intersection: kept while turning through one. */
  private last: { target: Depot; g: Guidance } | null = null;

  guide(x: number, z: number, heading: number, target: Depot, bay: number): Guidance {
    const g = this.compute(x, z, heading, target, bay);
    if (g !== this.last?.g) this.last = { target, g };
    return g;
  }

  private compute(x: number, z: number, heading: number, target: Depot, bay: number): Guidance {
    const region = this.region;
    // In a depot yard.
    const yard = this.city.depotAt(x, z) ?? region.depotAt(x, z);
    if (yard === target) {
      const b = target.bays[bay - 1];
      return { arrow: 'arrive', text: `Park the whole rig inside bay ${bay}, then set the parking brake`, distance: Math.hypot(b.x - x, b.z - z), remaining: 0, route: [{ x, z }, { x: b.x, z: b.z }] };
    }
    if (yard) {
      const out = SIDE_OUT[yard.gateSide];
      if (yard.place === 'City') {
        // Out of the gate onto the street: which way?
        const options = this.gateApproaches(yard).map(({ a, b }) => {
          const travel = dirBetween(a, b);
          return { g: this.fromCity(b, travel, PITCH / 2, yard.gate.x, yard.gate.z, target), travel };
        }).sort((p, q) => p.g.remaining - q.g.remaining);
        const best = options[0];
        const turn = turnOf(out, best.travel);
        const side = turn < 0 ? 'left' : 'right';
        const street = streetName(this.gateApproaches(yard)[0].a, best.travel);
        return { ...best.g, arrow: side, text: `Leave through the gate and turn ${side} onto ${street}`, distance: Math.hypot(yard.gate.x - x, yard.gate.z - z) };
      }
      const road = this.road(yard.id);
      const g = this.guideOnRoad(road, road.length - 5, -1, yard.gate.x, yard.gate.z, target);
      return { ...g, arrow: 'straight', text: `Leave through the gate onto ${road.name}`, distance: Math.hypot(yard.gate.x - x, yard.gate.z - z) };
    }
    // City streets.
    if (Math.max(Math.abs(x), Math.abs(z)) < CITY_HALF + 6) {
      const loc = this.city.locate(x, z, heading);
      if (loc.kind === 'segment') return this.fromCity(loc.node, loc.dir, loc.distance, x, z, target);
      if (loc.kind === 'box') {
        // Mid-turn the heading says little about where the driver is going: keep the last directions.
        if (this.last && this.last.target === target && Math.hypot(this.last.g.route[0].x - x, this.last.g.route[0].z - z) < 60) return this.last.g;
        const d = ([0, 1, 2, 3] as Dir[]).reduce((b, k) => (Math.cos(headingOf(k) - heading) > Math.cos(headingOf(b) - heading) ? k : b), 0 as Dir);
        const next = step(loc.node, d);
        if (inBounds(next)) return this.fromCity(next, d, PITCH, x, z, target);
        // Leaving the grid at an exit.
        const exitId = Object.keys(this.EXITS).find((id) => this.EXITS[id].node.i === loc.node.i && this.EXITS[id].node.j === loc.node.j && this.EXITS[id].out === d);
        if (exitId) return this.guideOnRoad(this.road(exitId), 10, 1, x, z, target);
        return this.fromCity(loc.node, opposite(d), 0, x, z, target);
      }
    }
    // Country roads.
    const near = region.nearest(x, z, 60);
    if (near) {
      const p = near.road.at(near.t);
      const dir: 1 | -1 = Math.cos(wrapAngle(heading - p.heading)) >= 0 ? 1 : -1;
      return this.guideOnRoad(near.road, near.t, dir, x, z, target);
    }
    return { arrow: 'uturn', text: 'Get back onto the road', distance: 0, remaining: 0, route: [{ x, z }] };
  }

  private guideOnRoad(road: RegionalRoad, t: number, dir: 1 | -1, x: number, z: number, target: Depot): Guidance {
    const [a, b] = this.ENDS[road.id];
    const goal = this.placeOf(target);
    const via = (from: string) => this.roadPath(from, goal);
    // Options: carry on to whichever end this direction leads, or turn around.
    const ahead = dir > 0 ? b : a, behind = dir > 0 ? a : b;
    const aheadPath = via(ahead), behindPath = via(behind);
    const aheadLen = (dir > 0 ? road.length - t : t) + (aheadPath ?? []).reduce((s, [id]) => s + this.road(id).length, 0);
    const behindLen = (dir > 0 ? t : road.length - t) + (behindPath ?? []).reduce((s, [id]) => s + this.road(id).length, 0);
    const goAhead = aheadPath !== null && (behindPath === null || aheadLen <= behindLen + 1);
    const path: Array<[string, 1 | -1]> = [[road.id, goAhead ? dir : ((-dir) as 1 | -1)], ...((goAhead ? aheadPath : behindPath) ?? [])];
    const g = this.onRoads(path, road.id, t, dir, x, z, target);
    if (goAhead && (goAhead ? ahead : behind) === goal && target.place !== 'City') {
      const left = dir > 0 ? road.length - t : t;
      if (left < 200) return { ...g, arrow: 'straight', text: `${target.name} is ahead: drive in through the gate`, distance: left };
    }
    return g;
  }
}
