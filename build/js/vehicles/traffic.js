import { blink, repair, shove, slide, strike } from './wreck.js';
import { DIR_VEC, LINES, axisOf, inBounds, nodePos, opposite, rightOf, signalAt, step, turnOf, } from '../core/city.js';
import { LANE_W, STOP_LINE } from '../core/config.js';
import { clamp, rand, wrapAngle } from '../core/math.js';
import { smoothstep } from '../core/noise.js';
import { buildBoxTruck, buildCar } from './models.js';
/** A path through the streets as a polyline with cumulative distances. */
class Path {
    constructor(points) {
        this.xs = [];
        this.zs = [];
        this.cum = [0];
        for (const [x, z] of points) {
            if (this.xs.length) {
                const i = this.xs.length - 1;
                this.cum.push(this.cum[i] + Math.hypot(x - this.xs[i], z - this.zs[i]));
            }
            this.xs.push(x);
            this.zs.push(z);
        }
    }
    get length() { return this.cum[this.cum.length - 1]; }
    /** Position and heading at distance `s`. */
    at(s) {
        const n = this.xs.length;
        let i = 1;
        while (i < n - 1 && this.cum[i] < s)
            i++;
        const a = i - 1;
        const seg = this.cum[i] - this.cum[a] || 1;
        const f = clamp((s - this.cum[a]) / seg, 0, 1);
        const dx = this.xs[i] - this.xs[a], dz = this.zs[i] - this.zs[a];
        return { x: this.xs[a] + dx * f, z: this.zs[a] + dz * f, heading: Math.atan2(-dx, -dz) };
    }
}
const laneOffset = (lane) => LANE_W / 2 + lane * LANE_W;
/** Straight run from one intersection to the next, changing lane smoothly early on if needed. */
function lanePath(from, d, laneIn, laneOut) {
    const a = nodePos(from), b = nodePos(step(from, d));
    const [dx, dz] = DIR_VEC[d];
    const [rx, rz] = rightOf(d);
    const pts = [];
    const len = Math.hypot(b.x - a.x, b.z - a.z) - 2 * STOP_LINE;
    for (let s = 0; s <= len + 0.01; s += 5) {
        const off = laneOffset(laneIn) + (laneOffset(laneOut) - laneOffset(laneIn)) * smoothstep(12, 50, s);
        pts.push([a.x + dx * (STOP_LINE + s) + rx * off, a.z + dz * (STOP_LINE + s) + rz * off]);
    }
    return new Path(pts);
}
/** A turn (or straight crossing) through an intersection, as a quadratic Bézier curve. */
function turnPath(node, inDir, outDir, laneIn, laneOut) {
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
    const pts = [];
    for (let i = 0; i <= 12; i++) {
        const t = i / 12, u = 1 - t;
        pts.push([u * u * sx + 2 * u * t * cx + t * t * ex, u * u * sz + 2 * u * t * cz + t * t * ez]);
    }
    return new Path(pts);
}
const NEAR = 430;
/**
 * City traffic: cars and vans follow lanes, choose left, right or straight at every
 * intersection, obey the lights, give way when turning left, and queue behind the rig.
 */
export class Traffic {
    constructor(scene, count = 34) {
        this.cars = [];
        this.body = [];
        /** Crashes since the game last looked: it drains this list for sound, debris and damage. */
        this.impacts = [];
        this.time = 0;
        /**
         * `keepClear` are extra points traffic must stop short of: used to hold the street while the
         * rig pulls out of the warehouse gate.
         */
        /** True while the player is far out of town: city cars are parked out of sight. */
        this.dormant = false;
        for (let i = 0; i < count; i++) {
            const m = i % 9 === 4 ? buildBoxTruck() : i === 7 ? buildCar('police') : buildCar();
            scene.add(m.mesh);
            const car = { ...m, s: 0, speed: 0, desired: 0, phase: 'lane', node: { i: 0, j: 0 }, dir: 0, lane: 0, nextDir: 0, x: 0, z: 0, heading: 0, px: 0, pz: 0, ph: 0, waiting: 0, lastSpeed: 0, wreck: null };
            this.cars.push(car);
        }
    }
    options(node, inDir) {
        return [0, 1, 2, 3].filter((d) => d !== opposite(inDir) && inBounds(step(node, d)));
    }
    chooseNext(car) {
        const opts = this.options(car.node, car.dir);
        const weights = opts.map((d) => { const t = turnOf(car.dir, d); return t === 0 ? 0.55 : t === 1 ? 0.25 : 0.2; });
        let r = Math.random() * weights.reduce((a, b) => a + b, 0);
        car.nextDir = opts[opts.length - 1];
        for (let k = 0; k < opts.length; k++) {
            r -= weights[k];
            if (r <= 0) {
                car.nextDir = opts[k];
                break;
            }
        }
    }
    /** Starts a car down the lane leaving `from` in direction `d`. */
    enterLane(car, from, d, laneIn) {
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
    spawn(car, nearX, nearZ, min, max) {
        if (car.wreck) {
            repair(car);
            car.wreck = null;
            car.mesh.visible = true;
        }
        for (let tries = 0; tries < 40; tries++) {
            const from = { i: Math.floor(Math.random() * LINES), j: Math.floor(Math.random() * LINES) };
            const d = Math.floor(Math.random() * 4);
            if (!inBounds(step(from, d)))
                continue;
            const a = nodePos(from), b = nodePos(step(from, d));
            const dist = Math.hypot((a.x + b.x) / 2 - nearX, (a.z + b.z) / 2 - nearZ);
            if (dist < min || dist > max)
                continue;
            this.enterLane(car, from, d, Math.random() < 0.5 ? 0 : 1);
            car.s = rand(0, car.path.length * 0.7);
            const p = car.path.at(car.s);
            if (this.cars.some((o) => o !== car && o.path && Math.hypot(o.x - p.x, o.z - p.z) < 14))
                continue;
            if (this.body.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 60))
                continue;
            car.desired = car.heavy ? rand(9, 11.5) : rand(11, 14);
            car.speed = car.desired * 0.6;
            Object.assign(car, { x: p.x, z: p.z, heading: p.heading, px: p.x, pz: p.z, ph: p.heading, waiting: 0 });
            return;
        }
    }
    reset(truckX, truckZ) {
        for (const c of this.cars)
            this.spawn(c, truckX, truckZ, 40, NEAR);
    }
    /** May this car proceed past its stop line into the intersection now? */
    mayEnter(car) {
        const n = car.node;
        const light = signalAt(n.i, n.j, axisOf(car.dir), this.time);
        if (light === 'red')
            return false;
        if (light === 'amber' && car.speed > 2) {
            // Carry on through amber only when too close to stop comfortably.
            return car.path.length - car.s < (car.speed * car.speed) / (2 * 3.5);
        }
        if (light === 'amber')
            return false;
        // Turning left: give way to oncoming traffic going straight or right.
        if (turnOf(car.dir, car.nextDir) === -1) {
            for (const o of this.cars) {
                if (o === car || o.node.i !== n.i || o.node.j !== n.j || o.dir !== opposite(car.dir))
                    continue;
                if (turnOf(o.dir, o.nextDir) === -1)
                    continue;
                const remaining = o.phase === 'turn' ? 0 : o.path.length - o.s;
                if (remaining < 45 && o.speed > 1)
                    return false;
                if (o.phase === 'turn')
                    return false;
            }
        }
        // Do not block the box: wait if the exit lane is backed up.
        return true;
    }
    step(dt, body, truckX, truckZ, keepClear = []) {
        this.time += dt;
        const away = Math.max(Math.abs(truckX), Math.abs(truckZ)) > 900;
        if (away !== this.dormant) {
            this.dormant = away;
            for (const c of this.cars)
                c.mesh.visible = !away;
            if (!away) {
                this.body = body;
                for (const c of this.cars)
                    this.spawn(c, truckX, truckZ, 200, NEAR);
            }
        }
        if (away)
            return;
        this.body = body;
        const obstacles = keepClear.length ? [...body, ...keepClear] : body;
        for (const car of this.cars) {
            car.px = car.x;
            car.pz = car.z;
            car.ph = car.heading;
            car.lastSpeed = car.speed;
            if (car.wreck) {
                this.stepWreck(car, car.wreck, dt, truckX, truckZ);
                continue;
            }
            const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
            const half = car.length / 2;
            let gap = Infinity, leader = car.desired;
            // Vehicles and the rig ahead within a narrow corridor.
            for (const o of this.cars) {
                if (o === car)
                    continue;
                const rx = o.x - car.x, rz = o.z - car.z;
                const ahead = rx * fx + rz * fz;
                if (ahead <= 0 || ahead > 45)
                    continue;
                const lateral = Math.abs(rx * fz - rz * fx);
                if (lateral > 1.9)
                    continue;
                const g = ahead - half - o.length / 2;
                if (g < gap) {
                    gap = g;
                    leader = o.speed * Math.max(0, Math.cos(wrapAngle(o.heading - car.heading)));
                }
            }
            for (const p of obstacles) {
                const rx = p.x - car.x, rz = p.z - car.z;
                const ahead = rx * fx + rz * fz;
                if (ahead <= 0 || ahead > 45)
                    continue;
                if (Math.abs(rx * fz - rz * fx) > 2.6)
                    continue;
                const g = ahead - half - 1.4;
                if (g < gap) {
                    gap = g;
                    leader = 0;
                }
            }
            // The stop line.
            if (car.phase === 'lane') {
                const toLine = car.path.length - car.s;
                const g = toLine - half - 0.5;
                if (toLine < 60 && g < gap && !this.mayEnter(car)) {
                    gap = g;
                    leader = 0;
                }
            }
            const safe = 4 + car.speed * 1.4;
            let target = car.desired * (car.phase === 'turn' ? 0.55 : 1);
            if (gap < safe)
                target = Math.min(target, leader - (safe - gap) * 0.6);
            if (gap < 1.5)
                target = 0;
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
                }
                else {
                    this.enterLane(car, car.node, car.nextDir, car.lane);
                }
                car.s = over;
            }
            const p = car.path.at(car.s);
            car.x = p.x;
            car.z = p.z;
            car.heading = p.heading;
            // Keep traffic around the player: recycle cars that are far away.
            if (Math.hypot(car.x - truckX, car.z - truckZ) > NEAR + 120) {
                this.spawn(car, truckX, truckZ, 220, NEAR);
            }
        }
    }
    /** A wreck slides to rest, can knock into other cars, and is towed away once out of the way. */
    stepWreck(car, w, dt, truckX, truckZ) {
        const moving = slide(car, w, dt);
        if (moving && car.speed > 1.5) {
            for (const o of this.cars) {
                if (o === car || Math.hypot(o.x - car.x, o.z - car.z) > (o.length + car.length) * 0.35 + 0.9)
                    continue;
                // Chain reaction: the wreck shunts whatever it slides into.
                if (o.wreck && o.wreck.cool > 0)
                    continue;
                const r = strike(o, o.wreck, (o.x + car.x) / 2, (o.z + car.z) / 2, w.vx, w.vz, car.speed * 0.8);
                o.wreck = r.wreck;
                this.impacts.push({ ...r.impact, speed: r.impact.speed * 0.6 });
                w.vx *= 0.4;
                w.vz *= 0.4;
                w.cool = 0.5;
            }
        }
        car.waiting = 0;
        const far = Math.hypot(car.x - truckX, car.z - truckZ);
        // The tow truck comes once the player has moved on, or after a long while anyway.
        if ((w.age > 30 && far > 70) || w.age > 120 || far > NEAR + 200)
            this.spawn(car, truckX, truckZ, 220, NEAR);
    }
    /**
     * Contact between the rig and traffic. A touch at walking pace just nudges a car back; anything
     * harder is a crash: the car is thrown, spun and crumpled (see wreck.ts) and reported in `impacts`.
     * Returns the worst impact speed, m/s.
     */
    collide(body, truckSpeed, truckHeading = 0) {
        let worst = 0;
        if (this.dormant)
            return 0;
        const tvx = -Math.sin(truckHeading) * truckSpeed, tvz = -Math.cos(truckHeading) * truckSpeed;
        for (const car of this.cars) {
            const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
            const cvx = car.wreck ? car.wreck.vx : fx * car.speed, cvz = car.wreck ? car.wreck.vz : fz * car.speed;
            let hit = null, overlap = 0;
            for (const off of [car.length * 0.3, -car.length * 0.3]) {
                const cx = car.x + fx * off, cz = car.z + fz * off;
                for (const p of body) {
                    const d = Math.hypot(cx - p.x, cz - p.z);
                    if (d > 2.4 || 2.4 - d < overlap)
                        continue;
                    overlap = 2.4 - d;
                    hit = p;
                }
            }
            if (!hit)
                continue;
            const rel = Math.hypot(tvx - cvx, tvz - cvz);
            if (car.wreck && (rel <= 2 || car.wreck.cool > 0)) {
                let nx = car.x - hit.x, nz = car.z - hit.z;
                const nl = Math.hypot(nx, nz) || 1;
                nx /= nl;
                nz /= nl;
                shove(car, car.wreck, nx, nz, overlap, tvx, tvz);
            }
            else if (rel > 2 || car.wreck) {
                const r = strike(car, car.wreck, hit.x, hit.z, tvx, tvz, rel);
                const fresh = !car.wreck && rel > 2;
                car.wreck = r.wreck;
                // Keep it clear of the rig.
                car.x += r.impact.dx * overlap;
                car.z += r.impact.dz * overlap;
                if (rel > 2) {
                    worst = Math.max(worst, rel);
                    this.impacts.push(r.impact);
                }
                if (fresh)
                    car.speed = Math.hypot(r.wreck.vx, r.wreck.vz);
            }
            else {
                car.s = Math.max(0, car.s - overlap);
                car.speed = 0;
                const q = car.path.at(car.s);
                car.x = q.x;
                car.z = q.z;
            }
        }
        return worst;
    }
    /** Wrecks with a steaming radiator, for the game to puff steam from. */
    *steaming() {
        for (const c of this.cars)
            if (c.wreck && c.wreck.steaming > 0 && !this.dormant)
                yield c;
    }
    /** Brake lights while slowing or stopped; head and tail halos after dark. */
    sync(alpha, night = 0) {
        for (const c of this.cars) {
            if (c.wreck) {
                blink(c, c.wreck);
                c.mesh.position.set(c.px + (c.x - c.px) * alpha, 0, c.pz + (c.z - c.pz) * alpha);
                c.mesh.rotation.set(0, c.ph + wrapAngle(c.heading - c.ph) * alpha, c.wreck.roll);
                continue;
            }
            const braking = c.speed < 0.5 || c.speed < c.lastSpeed - 0.01;
            c.lights.brake.emissiveIntensity = braking ? 6 : 1.2 + night * 2.5;
            for (const h of c.lights.head)
                h.material.opacity = night * 0.85;
            for (const h of c.lights.tail)
                h.material.opacity = (braking ? 0.45 : 0.15) * (0.25 + night);
            const x = c.px + (c.x - c.px) * alpha, z = c.pz + (c.z - c.pz) * alpha;
            c.mesh.position.set(x, 0, z);
            c.mesh.rotation.set(0, c.ph + wrapAngle(c.heading - c.ph) * alpha, 0);
        }
    }
    /** The nearest vehicle ahead of (x, z) along `heading` within `range` m and about a lane wide: gap and its speed. */
    ahead(x, z, heading, range) {
        if (this.dormant)
            return null;
        const fx = -Math.sin(heading), fz = -Math.cos(heading);
        let best = null;
        for (const c of this.cars) {
            const rx = c.x - x, rz = c.z - z;
            const along = rx * fx + rz * fz;
            if (along <= 0 || along > range || Math.abs(rx * fz - rz * fx) > 2.4)
                continue;
            const gap = along - c.length / 2;
            if (!best || gap < best.gap)
                best = { gap, speed: c.speed * Math.max(0, Math.cos(c.heading - heading)) };
        }
        return best;
    }
    /** Longest time any car has been held up behind the rig. */
    get impatience() {
        let m = 0;
        for (const c of this.cars)
            if (c.waiting > m && this.body.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 30))
                m = c.waiting;
        return m;
    }
}
