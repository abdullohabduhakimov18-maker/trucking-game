import { EDGE, HALF_TRUCK_WIDTH } from '../core/config.js';
import { clamp, rand, shuffle } from '../core/math.js';
import { HIGHWAY, JUNCTION_HALF, junctionIndexNear, junctionOf, junctionT, laneCentre, placeOnRoad, roadGrade } from '../core/road.js';
import { buildBoxTruck, buildCar, buildRig } from './models.js';
const CAR_HALF_WIDTH = 0.98;
/** Lateral distance at which a car and a point on the rig's centreline overlap. */
const SIDE_CONTACT = CAR_HALF_WIDTH + HALF_TRUCK_WIDTH;
/** Half the spacing between the rig's body points, plus a little margin. */
const BODY_HALF_STEP = 1.25;
/** Stop lines sit just before the junction box. */
const STOP_OFFSET = JUNCTION_HALF - 2;
const COMFORT_DECEL = 3.5;
function makeModel(i) {
    if (i % 7 === 0)
        return buildRig();
    if (i % 11 === 3)
        return buildBoxTruck();
    return buildCar();
}
/**
 * Same-direction traffic with car-following and gap-checked lane changes, plus visual
 * oncoming traffic on the far carriageway. Traffic sees the whole player rig, cab and trailer,
 * so it slows, queues and steers around it instead of driving through it.
 */
export class Traffic {
    constructor(scene, truck, signal) {
        this.truck = truck;
        this.signal = signal;
        this.cars = [];
        this.oncoming = [];
        this.body = [];
        for (let i = 0; i < 26; i++) {
            const m = makeModel(i);
            scene.add(m.mesh);
            this.cars.push({ ...m, t: 0, l: 0, prevT: 0, prevL: 0, speed: 0, lane: 0, desired: 0, cooldown: 0, lateralRate: 0, waiting: 0, smoothYaw: 0 });
        }
        for (let i = 0; i < 14; i++) {
            const m = makeModel(i + 3);
            scene.add(m.mesh);
            this.oncoming.push({ ...m, t: 0, l: 0, prevT: 0, prevL: 0, speed: 0, desiredSpeed: 0 });
        }
    }
    /** The rig's centreline in highway coordinates, or nothing when it is away up a side road. */
    truckOnHighway() {
        const tr = this.truck;
        if (tr.road === HIGHWAY)
            return tr.bodyPoints();
        const j = junctionOf(tr.road);
        if (!j || tr.t > 60)
            return [];
        return tr.bodyPoints(HIGHWAY, j.t);
    }
    /** Where the truck is along the highway, for spawning traffic around it. */
    get anchorT() {
        const tr = this.truck;
        if (tr.road === HIGHWAY)
            return tr.t;
        return junctionOf(tr.road)?.t ?? tr.t;
    }
    /** Distance to a stop line a vehicle must stop at, or Infinity. `dir` is +1 for our carriageway. */
    redLightGap(front, speed, dir) {
        const k = junctionIndexNear(front + dir * 200);
        const line = junctionT(k) - dir * STOP_OFFSET;
        const gap = (line - front) * dir;
        if (gap < -0.5 || gap > 220)
            return Infinity;
        const state = this.signal(k, 'highway');
        if (state === 'green')
            return Infinity;
        // On amber, carry on if stopping would need hard braking.
        if (state === 'amber' && gap < (speed * speed) / (2 * COMFORT_DECEL))
            return Infinity;
        return Math.max(0, gap);
    }
    reset() {
        this.body = this.truckOnHighway();
        const t = this.anchorT;
        for (const c of this.cars)
            this.spawn(c, t + rand(-200, 1000));
        for (const o of this.oncoming)
            this.spawnOncoming(o, t + rand(-150, 1500));
    }
    laneFree(lane, t, behind, ahead, self) {
        const centre = laneCentre(lane);
        return !this.cars.some((o) => o !== self && (o.lane === lane || Math.abs(o.l - centre) < 2.6)
            && o.t + o.length / 2 > t - behind && o.t - o.length / 2 < t + ahead);
    }
    /** Whether any part of the rig is in `lane` between `t - behind` and `t + ahead`. */
    truckInLane(lane, t, behind, ahead) {
        const centre = laneCentre(lane);
        return this.body.some((p) => Math.abs(p.l - centre) < SIDE_CONTACT + 0.6 && p.t > t - behind && p.t < t + ahead);
    }
    spawn(c, t) {
        for (let tries = 0; tries < 8; tries++) {
            const lane = Math.floor(Math.random() * 3);
            if (this.laneFree(lane, t, 25, 25, c) && !this.truckInLane(lane, t, 40, 40)) {
                c.lane = lane;
                break;
            }
            t += rand(20, 45);
        }
        c.t = t;
        c.l = laneCentre(c.lane);
        c.desired = (c.heavy ? rand(22, 25) : rand(25, 33)) - (c.lane === 2 ? 3 : 0);
        c.speed = c.desired;
        c.cooldown = rand(1, 4);
        c.lateralRate = 0;
        c.waiting = 0;
        c.prevT = c.t;
        c.prevL = c.l;
    }
    spawnOncoming(o, t) {
        const lane = Math.floor(Math.random() * 3);
        for (let tries = 0; tries < 6 && this.oncoming.some((q) => q !== o && Math.abs(q.l + laneCentre(lane)) < 1 && Math.abs(q.t - t) < 30); tries++)
            t += 40;
        o.t = t;
        o.l = -laneCentre(lane);
        o.desiredSpeed = o.heavy ? rand(22, 25) : rand(26, 33) - (lane === 2 ? 3 : 0);
        o.speed = o.desiredSpeed;
        o.prevT = o.t;
        o.prevL = o.l;
    }
    step(dt) {
        const tr = this.truck;
        const anchor = this.anchorT;
        this.body = this.truckOnHighway();
        for (const c of this.cars) {
            c.prevT = c.t;
            c.prevL = c.l;
        }
        for (const o of this.oncoming) {
            o.prevT = o.t;
            o.prevL = o.l;
        }
        for (const c of this.cars) {
            const front = c.t + c.length / 2;
            // Nearest obstacle ahead in this car's path: other traffic, or any part of the rig.
            let gap = Infinity;
            let leaderSpeed = 0;
            for (const o of this.cars) {
                if (o === c || Math.abs(o.l - c.l) > 2.4 || o.t < c.t)
                    continue;
                const g = o.t - o.length / 2 - front;
                if (g < gap) {
                    gap = g;
                    leaderSpeed = o.speed;
                }
            }
            for (const p of this.body) {
                if (Math.abs(p.l - c.l) > SIDE_CONTACT + 0.35 || p.t < c.t - c.length / 2)
                    continue;
                const g = p.t - BODY_HALF_STEP - front;
                if (g < gap) {
                    gap = g;
                    leaderSpeed = Math.max(0, tr.speed);
                }
            }
            const red = this.redLightGap(front, c.speed, 1);
            if (red < gap) {
                gap = red;
                leaderSpeed = 0;
            }
            const safe = 6 + c.speed * 1.3;
            let target = c.desired;
            if (gap < safe)
                target = Math.min(target, leaderSpeed - (safe - gap) * 0.45);
            if (gap < 2.5)
                target = 0; // full stop rather than nudge into the obstacle
            target = Math.max(0, target);
            // Hard braking is allowed so traffic can always stop in time.
            c.speed += clamp(target - c.speed, -11 * dt, 2.6 * dt);
            if (gap < 0.3)
                c.speed = Math.min(c.speed, leaderSpeed);
            const blockedByTruck = gap < safe * 1.5 && leaderSpeed < 3 && this.body.some((p) => Math.abs(p.l - c.l) < SIDE_CONTACT + 0.35 && p.t > c.t);
            c.waiting = blockedByTruck ? c.waiting + dt : 0;
            c.cooldown -= dt;
            if (c.cooldown <= 0 && gap < safe * 1.6 && leaderSpeed < c.desired - 2.5) {
                for (const lane of shuffle([c.lane - 1, c.lane + 1])) {
                    if (lane < 0 || lane > 2)
                        continue;
                    if (!this.truckInLane(lane, c.t, 20, 45) && this.laneFree(lane, c.t, 20, 35, c)) {
                        c.lane = lane;
                        c.cooldown = rand(4, 7);
                        break;
                    }
                }
                if (c.cooldown <= 0)
                    c.cooldown = 0.6;
            }
            else if (c.cooldown <= 0 && c.lane < 2 && Math.random() < 0.003) {
                // Keep right unless overtaking.
                const lane = c.lane + 1;
                if (!this.truckInLane(lane, c.t, 30, 45) && this.laneFree(lane, c.t, 25, 40, c)) {
                    c.lane = lane;
                    c.cooldown = rand(5, 9);
                }
            }
            // Steer toward the lane centre, but never sideways into the rig.
            // Ease into and out of lane changes rather than sliding sideways at a constant rate.
            const wantRate = clamp((laneCentre(c.lane) - c.l) * 1.1, -1.8, 1.8);
            c.lateralRate += (wantRate - c.lateralRate) * (1 - Math.exp(-dt * 3));
            let dl = c.lateralRate * dt;
            if (dl !== 0 && this.body.some((p) => Math.abs(p.t - c.t) < c.length / 2 + BODY_HALF_STEP && Math.abs(p.l - (c.l + dl)) < SIDE_CONTACT + 0.2 && Math.abs(p.l - (c.l + dl)) < Math.abs(p.l - c.l)))
                dl = 0;
            if (dl === 0)
                c.lateralRate = 0;
            c.l += dl;
            c.t += c.speed * dt;
            if (c.t < anchor - 280)
                this.spawn(c, anchor + rand(650, 1000));
            else if (c.t > anchor + 1150)
                this.spawn(c, anchor - rand(230, 320));
        }
        for (const o of this.oncoming) {
            // Oncoming traffic follows the car ahead, stops at red lights and for the rig.
            const front = o.t - o.length / 2;
            let gap = Infinity, leader = o.desiredSpeed;
            for (const q of this.oncoming) {
                if (q === o || Math.abs(q.l - o.l) > 2 || q.t > o.t)
                    continue;
                const g = front - (q.t + q.length / 2);
                if (g < gap) {
                    gap = g;
                    leader = q.speed;
                }
            }
            for (const p of this.body) {
                if (Math.abs(p.l - o.l) > SIDE_CONTACT + 0.35 || p.t > o.t + o.length / 2)
                    continue;
                const g = front - (p.t + BODY_HALF_STEP);
                if (g < gap) {
                    gap = g;
                    leader = 0;
                }
            }
            const red = this.redLightGap(front, o.speed, -1);
            if (red < gap) {
                gap = red;
                leader = 0;
            }
            const safe = 6 + o.speed * 1.3;
            let target = o.desiredSpeed;
            if (gap < safe)
                target = Math.min(target, leader - (safe - gap) * 0.45);
            if (gap < 2.5)
                target = 0;
            o.speed += clamp(Math.max(0, target) - o.speed, -11 * dt, 2.6 * dt);
            o.t -= o.speed * dt;
            if (o.t < anchor - 260 || o.t > anchor + 1800)
                this.spawnOncoming(o, anchor + rand(900, 1500));
        }
    }
    /** Separates any car that still overlaps the rig, reporting damage through `onHit`. */
    collide(onHit) {
        const tr = this.truck;
        const cab = this.body[0];
        for (const c of this.cars) {
            for (const p of this.body) {
                if (Math.abs(c.l - p.l) > SIDE_CONTACT || Math.abs(c.t - p.t) > c.length / 2 + BODY_HALF_STEP)
                    continue;
                const rel = Math.abs(c.speed - tr.speed);
                if (p === cab && c.t > p.t) {
                    // The rig ran into a car ahead: shove it forward and slow down.
                    c.t = p.t + c.length / 2 + BODY_HALF_STEP + 0.05;
                    const shared = (c.speed + Math.max(0, tr.speed)) / 2;
                    c.speed = Math.max(c.speed, shared);
                    tr.speed = Math.min(tr.speed, shared);
                    onHit(rel * 1.8 + 1, 'Rear-ended a car!');
                }
                else if (c.t < p.t) {
                    // A car caught the rig from behind or alongside: it stops against it.
                    c.t = p.t - c.length / 2 - BODY_HALF_STEP - 0.05;
                    c.speed = Math.min(c.speed, Math.max(0, tr.speed) * 0.9);
                    onHit(rel * 0.6 + 0.4, 'A car hit your trailer');
                }
                else {
                    const side = Math.sign(c.l - p.l) || 1;
                    c.l = clamp(p.l + side * (SIDE_CONTACT + 0.05), 2.6, EDGE - 0.8);
                    tr.speed *= 0.97;
                    onHit(2 + rel, 'Sideswipe!');
                }
                break;
            }
        }
        for (const o of this.oncoming) {
            for (const p of this.body) {
                if (Math.abs(o.l - p.l) > SIDE_CONTACT || Math.abs(o.t - p.t) > o.length / 2 + BODY_HALF_STEP)
                    continue;
                const rel = o.speed + Math.abs(tr.speed);
                o.t = o.t > p.t ? p.t + o.length / 2 + BODY_HALF_STEP + 0.05 : p.t - o.length / 2 - BODY_HALF_STEP - 0.05;
                o.speed = 0;
                tr.speed *= 0.8;
                onHit(rel * 1.5 + 2, 'Collision with oncoming traffic!');
                break;
            }
        }
    }
    /** Places every vehicle, interpolated `alpha` of the way between the last two simulation steps. */
    sync(alpha = 1) {
        const at = (v) => ({ t: v.prevT + (v.t - v.prevT) * alpha, l: v.prevL + (v.l - v.prevL) * alpha });
        for (const c of this.cars) {
            const p = at(c);
            c.smoothYaw += (-Math.atan2(c.lateralRate, Math.max(c.speed, 3)) - c.smoothYaw) * 0.15;
            placeOnRoad(c.mesh, p.t, p.l, 0, c.smoothYaw, Math.atan(roadGrade(p.t)));
        }
        for (const o of this.oncoming) {
            const p = at(o);
            placeOnRoad(o.mesh, p.t, p.l, 0, Math.PI, -Math.atan(roadGrade(p.t)));
        }
    }
    /** Horns from drivers who have been stuck behind the rig for a while. */
    get impatience() {
        return this.cars.reduce((m, c) => Math.max(m, c.waiting), 0);
    }
}
