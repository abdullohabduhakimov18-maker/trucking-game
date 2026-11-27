import * as THREE from 'three';
import {
  DIR_VEC, LINES, axisOf, inBounds, nodePos, opposite, rightOf, signalAt, step, turnOf, type Dir, type Node,
} from '../core/city';
import { LANE_W, STOP_LINE } from '../core/config';
import { clamp, rand, wrapAngle } from '../core/math';
import { smoothstep } from '../core/noise';
import { buildBoxTruck, buildCar, type TrafficModel } from './models';

/** A path through the streets as a polyline with cumulative distances. */
class Path {
  readonly xs: number[] = [];
  readonly zs: number[] = [];
  readonly cum: number[] = [0];

  constructor(points: Array<[number, number]>) {
    for (const [x, z] of points) {
      if (this.xs.length) {
        const i = this.xs.length - 1;
        this.cum.push(this.cum[i] + Math.hypot(x - this.xs[i], z - this.zs[i]));
      }
      this.xs.push(x);
      this.zs.push(z);
    }
  }

  get length(): number { return this.cum[this.cum.length - 1]; }

  /** Position and heading at distance `s`. */
  at(s: number): { x: number; z: number; heading: number } {
    const n = this.xs.length;
    let i = 1;
    while (i < n - 1 && this.cum[i] < s) i++;
    const a = i - 1;
    const seg = this.cum[i] - this.cum[a] || 1;
    const f = clamp((s - this.cum[a]) / seg, 0, 1);
    const dx = this.xs[i] - this.xs[a], dz = this.zs[i] - this.zs[a];
    return { x: this.xs[a] + dx * f, z: this.zs[a] + dz * f, heading: Math.atan2(-dx, -dz) };
  }
}

const laneOffset = (lane: number) => LANE_W / 2 + lane * LANE_W;

/** Straight run from one intersection to the next, changing lane smoothly early on if needed. */
function lanePath(from: Node, d: Dir, laneIn: number, laneOut: number): Path {
  const a = nodePos(from), b = nodePos(step(from, d));
  const [dx, dz] = DIR_VEC[d];
  const [rx, rz] = rightOf(d);
  const pts: Array<[number, number]> = [];
  const len = Math.hypot(b.x - a.x, b.z - a.z) - 2 * STOP_LINE;
  for (let s = 0; s <= len + 0.01; s += 5) {
    const off = laneOffset(laneIn) + (laneOffset(laneOut) - laneOffset(laneIn)) * smoothstep(12, 50, s);
    pts.push([a.x + dx * (STOP_LINE + s) + rx * off, a.z + dz * (STOP_LINE + s) + rz * off]);
  }
  return new Path(pts);
}

/** A turn (or straight crossing) through an intersection, as a quadratic Bézier curve. */
function turnPath(node: Node, inDir: Dir, outDir: Dir, laneIn: number, laneOut: number): Path {
  const c = nodePos(node);
  const [ix, iz] = DIR_VEC[inDir], [ox, oz] = DIR_VEC[outDir];
  const [irx, irz] = rightOf(inDir), [orx, orz] = rightOf(outDir);
  const sx = c.x - ix * STOP_LINE + irx * laneOffset(laneIn), sz = c.z - iz * STOP_LINE + irz * laneOffset(laneIn);
  const ex = c.x + ox * STOP_LINE + orx * laneOffset(laneOut), ez = c.z + oz * STOP_LINE + orz * laneOffset(laneOut);
  let cx = (sx + ex) / 2, cz = (sz + ez) / 2;
  if (inDir !== outDir) {
    const k = (ex - sx) * ix + (ez - sz) * iz;
    cx = sx + ix * k;
    cz = sz + iz * k;
  }
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, u = 1 - t;
    pts.push([u * u * sx + 2 * u * t * cx + t * t * ex, u * u * sz + 2 * u * t * cz + t * t * ez]);
  }
  return new Path(pts);
}

interface Car extends TrafficModel {
  path: Path;
  s: number;
  speed: number;
  desired: number;
  /** Phase: driving a lane towards `node`, or turning through `node`. */
  phase: 'lane' | 'turn';
  node: Node;
  dir: Dir;
  lane: number;
  nextDir: Dir;
  x: number; z: number; heading: number;
  px: number; pz: number; ph: number;
  waiting: number;
  lastSpeed: number;
}

type Point = { x: number; z: number };

const NEAR = 430;

/**
 * City traffic: cars and vans follow lanes, choose left, right or straight at every
 * intersection, obey the lights, give way when turning left, and queue behind the rig.
 */
export class Traffic {
  private readonly cars: Car[] = [];
  private body: Point[] = [];
  time = 0;

  constructor(scene: THREE.Scene, count = 34) {
    for (let i = 0; i < count; i++) {
      const m = i % 9 === 4 ? buildBoxTruck() : buildCar();
      scene.add(m.mesh);
      const car = { ...m, s: 0, speed: 0, desired: 0, phase: 'lane', node: { i: 0, j: 0 }, dir: 0, lane: 0, nextDir: 0, x: 0, z: 0, heading: 0, px: 0, pz: 0, ph: 0, waiting: 0, lastSpeed: 0 } as unknown as Car;
      this.cars.push(car);
    }
  }

  private options(node: Node, inDir: Dir): Dir[] {
    return ([0, 1, 2, 3] as Dir[]).filter((d) => d !== opposite(inDir) && inBounds(step(node, d)));
  }

  private chooseNext(car: Car): void {
    const opts = this.options(car.node, car.dir);
    const weights = opts.map((d) => { const t = turnOf(car.dir, d); return t === 0 ? 0.55 : t === 1 ? 0.25 : 0.2; });
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    car.nextDir = opts[opts.length - 1];
    for (let k = 0; k < opts.length; k++) { r -= weights[k]; if (r <= 0) { car.nextDir = opts[k]; break; } }
  }

  /** Starts a car down the lane leaving `from` in direction `d`. */
  private enterLane(car: Car, from: Node, d: Dir, laneIn: number): void {
    car.node = step(from, d);
    car.dir = d;
    this.chooseNext(car);
    const turn = turnOf(d, car.nextDir);
    const laneOut = turn === 1 ? 1 : turn === -1 ? 0 : laneIn;
    car.lane = laneOut;
    car.path = lanePath(from, d, laneIn, laneOut);
    car.phase = 'lane';
    car.s = 0;
  }

  private spawn(car: Car, nearX: number, nearZ: number, min: number, max: number): void {
    for (let tries = 0; tries < 40; tries++) {
      const from = { i: Math.floor(Math.random() * LINES), j: Math.floor(Math.random() * LINES) };
      const d = Math.floor(Math.random() * 4) as Dir;
      if (!inBounds(step(from, d))) continue;
      const a = nodePos(from), b = nodePos(step(from, d));
      const dist = Math.hypot((a.x + b.x) / 2 - nearX, (a.z + b.z) / 2 - nearZ);
      if (dist < min || dist > max) continue;
      this.enterLane(car, from, d, Math.random() < 0.5 ? 0 : 1);
      car.s = rand(0, car.path.length * 0.7);
      const p = car.path.at(car.s);
      if (this.cars.some((o) => o !== car && o.path && Math.hypot(o.x - p.x, o.z - p.z) < 14)) continue;
      if (this.body.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 60)) continue;
      car.desired = car.heavy ? rand(9, 11.5) : rand(11, 14);
      car.speed = car.desired * 0.6;
      Object.assign(car, { x: p.x, z: p.z, heading: p.heading, px: p.x, pz: p.z, ph: p.heading, waiting: 0 });
      return;
    }
  }

  reset(truckX: number, truckZ: number): void {
    for (const c of this.cars) this.spawn(c, truckX, truckZ, 40, NEAR);
  }

  /** May this car proceed past its stop line into the intersection now? */
  private mayEnter(car: Car): boolean {
    const n = car.node;
    const light = signalAt(n.i, n.j, axisOf(car.dir), this.time);
    if (light === 'red') return false;
    if (light === 'amber' && car.speed > 2) {
      // Carry on through amber only when too close to stop comfortably.
      return car.path.length - car.s < (car.speed * car.speed) / (2 * 3.5);
    }
    if (light === 'amber') return false;
    // Turning left: give way to oncoming traffic going straight or right.
    if (turnOf(car.dir, car.nextDir) === -1) {
      for (const o of this.cars) {
        if (o === car || o.node.i !== n.i || o.node.j !== n.j || o.dir !== opposite(car.dir)) continue;
        if (turnOf(o.dir, o.nextDir) === -1) continue;
        const remaining = o.phase === 'turn' ? 0 : o.path.length - o.s;
        if (remaining < 45 && o.speed > 1) return false;
        if (o.phase === 'turn') return false;
      }
    }
    // Do not block the box: wait if the exit lane is backed up.
    return true;
  }

  /**
   * `keepClear` are extra points traffic must stop short of: used to hold the street while the
   * rig pulls out of the warehouse gate.
   */
  /** True while the player is far out of town: city cars are parked out of sight. */
  private dormant = false;

  step(dt: number, body: Point[], truckX: number, truckZ: number, keepClear: Point[] = []): void {
    this.time += dt;
    const away = Math.max(Math.abs(truckX), Math.abs(truckZ)) > 900;
    if (away !== this.dormant) {
      this.dormant = away;
      for (const c of this.cars) c.mesh.visible = !away;
      if (!away) { this.body = body; for (const c of this.cars) this.spawn(c, truckX, truckZ, 200, NEAR); }
    }
    if (away) return;
    this.body = body;
    const obstacles = keepClear.length ? [...body, ...keepClear] : body;
    for (const car of this.cars) {
      car.px = car.x; car.pz = car.z; car.ph = car.heading;
      car.lastSpeed = car.speed;
      const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
      const half = car.length / 2;
      let gap = Infinity, leader = car.desired;
      // Vehicles and the rig ahead within a narrow corridor.
      for (const o of this.cars) {
        if (o === car) continue;
        const rx = o.x - car.x, rz = o.z - car.z;
        const ahead = rx * fx + rz * fz;
        if (ahead <= 0 || ahead > 45) continue;
        const lateral = Math.abs(rx * fz - rz * fx);
        if (lateral > 1.9) continue;
        const g = ahead - half - o.length / 2;
        if (g < gap) { gap = g; leader = o.speed * Math.max(0, Math.cos(wrapAngle(o.heading - car.heading))); }
      }
      for (const p of obstacles) {
        const rx = p.x - car.x, rz = p.z - car.z;
        const ahead = rx * fx + rz * fz;
        if (ahead <= 0 || ahead > 45) continue;
        if (Math.abs(rx * fz - rz * fx) > 2.6) continue;
        const g = ahead - half - 1.4;
        if (g < gap) { gap = g; leader = 0; }
      }
      // The stop line.
      if (car.phase === 'lane') {
        const toLine = car.path.length - car.s;
        const g = toLine - half - 0.5;
        if (toLine < 60 && g < gap && !this.mayEnter(car)) { gap = g; leader = 0; }
      }

      const safe = 4 + car.speed * 1.4;
      let target = car.desired * (car.phase === 'turn' ? 0.55 : 1);
      if (gap < safe) target = Math.min(target, leader - (safe - gap) * 0.6);
      if (gap < 1.5) target = 0;
      car.speed += clamp(Math.max(0, target) - car.speed, -9 * dt, 2.4 * dt);
      car.waiting = car.speed < 0.3 ? car.waiting + dt : 0;

      car.s += car.speed * dt;
      if (car.s >= car.path.length) {
        const over = car.s - car.path.length;
        if (car.phase === 'lane') {
          const turn = turnOf(car.dir, car.nextDir);
          const outLane = turn === 1 ? 1 : turn === -1 ? 0 : car.lane;
          car.path = turnPath(car.node, car.dir, car.nextDir, car.lane, outLane);
          car.phase = 'turn';
          car.lane = outLane;
        } else {
          this.enterLane(car, car.node, car.nextDir, car.lane);
        }
        car.s = over;
      }
      const p = car.path.at(car.s);
      car.x = p.x; car.z = p.z; car.heading = p.heading;
      // Keep traffic around the player: recycle cars that are far away.
      if (Math.hypot(car.x - truckX, car.z - truckZ) > NEAR + 120) {
        this.spawn(car, truckX, truckZ, 220, NEAR);
      }
    }
  }

  /** Separates cars that touch the rig. Returns the worst impact speed, m/s. */
  collide(body: Point[], truckSpeed: number): number {
    let worst = 0;
    if (this.dormant) return 0;
    for (const car of this.cars) {
      const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
      for (const off of [car.length * 0.3, -car.length * 0.3]) {
        const cx = car.x + fx * off, cz = car.z + fz * off;
        for (const p of body) {
          const d = Math.hypot(cx - p.x, cz - p.z);
          if (d > 2.4) continue;
          worst = Math.max(worst, Math.abs(car.speed - Math.abs(truckSpeed) * 0.5));
          car.s = Math.max(0, car.s - (2.4 - d));
          car.speed = 0;
          const q = car.path.at(car.s);
          car.x = q.x; car.z = q.z;
        }
      }
    }
    return worst;
  }

  /** Brake lights while slowing or stopped; head and tail halos after dark. */
  sync(alpha: number, night = 0): void {
    for (const c of this.cars) {
      const braking = c.speed < 0.5 || c.speed < c.lastSpeed - 0.01;
      c.lights.brake.emissiveIntensity = braking ? 6 : 1.2 + night * 2.5;
      for (const h of c.lights.head) (h.material as THREE.SpriteMaterial).opacity = night * 0.85;
      for (const h of c.lights.tail) (h.material as THREE.SpriteMaterial).opacity = (braking ? 0.45 : 0.15) * (0.25 + night);
      const x = c.px + (c.x - c.px) * alpha, z = c.pz + (c.z - c.pz) * alpha;
      c.mesh.position.set(x, 0, z);
      c.mesh.rotation.set(0, c.ph + wrapAngle(c.heading - c.ph) * alpha, 0);
    }
  }

  /** Longest time any car has been held up behind the rig. */
  get impatience(): number {
    let m = 0;
    for (const c of this.cars) if (c.waiting > m && this.body.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 30)) m = c.waiting;
    return m;
  }
}
