import { CAMERA_EVERY, CAMERA_FIRST, LANE, MEDIAN, STATION_EVERY, STATION_FIRST, } from './config.js';
import { seededRandom, smoothstep } from './noise.js';
const STEP = 2;
const RAMP = 70;
export class Road {
    constructor(o) {
        this.bends = [];
        this.px = new Float64Array(0);
        this.pz = new Float64Array(0);
        this.ph = new Float64Array(0);
        this.pk = new Float64Array(0);
        this.samples = 0;
        this.o = o;
        this.id = o.id;
        this.kind = o.kind;
        this.length = o.length;
        this.rng = seededRandom(o.seed);
        this.planned = o.firstBend;
    }
    planNextBend(headingNow) {
        const o = this.o;
        const r = this.rng;
        const radius = o.radius[0] + r() * (o.radius[1] - o.radius[0]);
        const angle = o.angle[0] + r() * (o.angle[1] - o.angle[0]);
        const rel = headingNow - o.heading0;
        let dir = r() < 0.5 ? -1 : 1;
        if (rel > o.headingLimit)
            dir = -1;
        else if (rel < -o.headingLimit)
            dir = 1;
        const length = Math.max(2 * RAMP, angle * radius + RAMP);
        let start = this.planned;
        if (o.keepStraight)
            start = o.keepStraight(start, length);
        if (o.bendsUntil !== undefined && start + length > o.bendsUntil) {
            this.planned = Infinity;
            return;
        }
        this.bends.push({ start, length, curvature: dir / radius });
        this.planned = start + length + o.gap[0] + r() * (o.gap[1] - o.gap[0]);
    }
    plannedCurvature(t) {
        for (let i = this.bends.length - 1; i >= 0; i--) {
            const b = this.bends[i];
            if (t < b.start)
                continue;
            const s = t - b.start;
            if (s > b.length)
                return 0;
            return b.curvature * Math.min(1, s / RAMP, (b.length - s) / RAMP);
        }
        return 0;
    }
    ensure(t) {
        const need = Math.ceil((Math.min(t, this.length + 200) - this.o.tStart) / STEP) + 2;
        if (need <= this.samples)
            return;
        if (need > this.px.length) {
            const cap = Math.max(need + 2048, this.px.length * 2);
            const grow = (a) => { const b = new Float64Array(cap); b.set(a); return b; };
            this.px = grow(this.px);
            this.pz = grow(this.pz);
            this.ph = grow(this.ph);
            this.pk = grow(this.pk);
        }
        if (this.samples === 0) {
            // Walk back from the origin so that t = 0 lands exactly on (x0, z0).
            const back = -this.o.tStart;
            this.px[0] = this.o.x0 + Math.sin(this.o.heading0) * back;
            this.pz[0] = this.o.z0 + Math.cos(this.o.heading0) * back;
            this.ph[0] = this.o.heading0;
            this.samples = 1;
        }
        for (let i = this.samples; i < need; i++) {
            const t0 = this.o.tStart + (i - 1) * STEP;
            while (this.planned < t0 + 3000)
                this.planNextBend(this.ph[i - 1]);
            const k = t0 < 0 ? 0 : this.plannedCurvature(t0 + STEP / 2);
            const hMid = this.ph[i - 1] + (k * STEP) / 2;
            this.px[i] = this.px[i - 1] - Math.sin(hMid) * STEP;
            this.pz[i] = this.pz[i - 1] - Math.cos(hMid) * STEP;
            this.ph[i] = this.ph[i - 1] + k * STEP;
            this.pk[i] = t0 < 0 ? 0 : this.plannedCurvature(t0 + STEP);
        }
        this.samples = need;
    }
    y(t) { return this.o.elevation(t); }
    grade(t) { return (this.o.elevation(t + 1) - this.o.elevation(t - 1)) / 2; }
    frame(t) {
        this.ensure(t + 100);
        const f = Math.max(0, (t - this.o.tStart) / STEP);
        const i = Math.min(Math.floor(f), this.samples - 2);
        const a = f - i; // > 1 past the last sample: extrapolate straight on
        const heading = this.ph[i] + (this.ph[i + 1] - this.ph[i]) * a;
        return {
            x: this.px[i] + (this.px[i + 1] - this.px[i]) * a,
            y: this.y(t),
            z: this.pz[i] + (this.pz[i + 1] - this.pz[i]) * a,
            rightX: Math.cos(heading),
            rightZ: -Math.sin(heading),
            heading,
        };
    }
    curvature(t) {
        this.ensure(t + 100);
        const i = Math.max(0, Math.min(this.samples - 1, Math.round((t - this.o.tStart) / STEP)));
        return this.pk[i];
    }
    toWorld(t, l) {
        const f = this.frame(t);
        return { x: f.x + l * f.rightX, y: f.y, z: f.z + l * f.rightZ, heading: f.heading };
    }
    /** Projects a world point onto this road near distance `guess`, returning (t, l). */
    project(x, z, guess) {
        let t = guess;
        for (let i = 0; i < 6; i++) {
            const f = this.frame(t);
            const along = (x - f.x) * f.rightZ - (z - f.z) * f.rightX;
            t += along;
            if (Math.abs(along) < 0.01)
                break;
        }
        const f = this.frame(t);
        return { t, l: (x - f.x) * f.rightX + (z - f.z) * f.rightZ };
    }
    sharpestAhead(t, distance) {
        let best = 0, at = t;
        for (let s = t; s <= t + distance; s += 10) {
            const k = this.curvature(s);
            if (Math.abs(k) > Math.abs(best)) {
                best = k;
                at = s;
            }
        }
        return { curvature: best, at };
    }
}
// ------------------------------------------------------------------ junction layout
const J_FIRST = 2600;
const J_SPACING = 6200;
const junctionCache = new Map();
/** Road distance of crossroads number `k`, kept clear of fuel stops and speed cameras. */
export function junctionT(k) {
    const hit = junctionCache.get(k);
    if (hit !== undefined)
        return hit;
    let t = J_FIRST + k * J_SPACING + ((k * 37) % 5) * 180;
    for (let guard = 0; guard < 40; guard++) {
        const st = STATION_FIRST + STATION_EVERY * Math.round((t - STATION_FIRST) / STATION_EVERY);
        const cam = CAMERA_FIRST + CAMERA_EVERY * Math.round((t - CAMERA_FIRST) / CAMERA_EVERY);
        if (Math.abs(t - st) > 750 && Math.abs(t - cam) > 450)
            break;
        t += 250;
    }
    junctionCache.set(k, t);
    return t;
}
export function junctionIndexNear(t) {
    const k0 = Math.round((t - J_FIRST) / J_SPACING);
    let best = k0, bestD = Infinity;
    for (let k = k0 - 1; k <= k0 + 1; k++) {
        if (k < 0)
            continue;
        const d = Math.abs(junctionT(k) - t);
        if (d < bestD) {
            bestD = d;
            best = k;
        }
    }
    return Math.max(0, best);
}
/** Half the length, along the highway, of the paved junction box and median gap. */
export const JUNCTION_HALF = 26;
/** Bends are kept off the highway this far either side of a junction. */
const JUNCTION_STRAIGHT = 420;
export const highwayY = (t) => 9 * Math.sin(t * 0.0012 + 0.5) + 5 * Math.sin(t * 0.0031 + 2) + 2 * Math.sin(t * 0.0074);
export const HIGHWAY = new Road({
    id: 'highway', kind: 'highway', x0: 0, z0: 0, heading0: 0, tStart: -2500, length: Infinity,
    seed: 20261127, firstBend: 700, gap: [250, 900], radius: [240, 800], angle: [0.35, 1.4], headingLimit: 0.8,
    elevation: highwayY,
    keepStraight: (start, length) => {
        for (let guard = 0; guard < 10; guard++) {
            const k = junctionIndexNear(start + length / 2);
            const j = junctionT(k);
            if (start + length + 60 > j - JUNCTION_STRAIGHT && start - 60 < j + JUNCTION_STRAIGHT) {
                start = j + JUNCTION_STRAIGHT + 60;
                continue;
            }
            const k2 = junctionIndexNear(start + length);
            const j2 = junctionT(k2);
            if (start + length + 60 > j2 - JUNCTION_STRAIGHT && start - 60 < j2 + JUNCTION_STRAIGHT) {
                start = j2 + JUNCTION_STRAIGHT + 60;
                continue;
            }
            break;
        }
        return start;
    },
});
export const LOCAL_HALF = 3.5; // one lane each way
export const LOCAL_EDGE = 5.0; // paved half width incl. shoulder
const TOWNS = [
    'Port Calder', 'Ashford', 'Ridgeview', 'Millbrook', 'Stonehaven', 'Lake Orra', 'Bramwell', 'Eastgate', 'Kestrel Bay',
    'Dunmore', 'Halden', 'Fairmoor', 'Wexley', 'Corran', 'Linwick', 'Thornby', 'Maple Cross', 'Redwater', 'Oakham', 'Silverdale',
];
const junctions = new Map();
export function junction(k) {
    const hit = junctions.get(k);
    if (hit)
        return hit;
    const t = junctionT(k);
    const f = HIGHWAY.frame(t);
    const yJ = f.y;
    const make = (side) => {
        const seed = 9000 + k * 31 + (side > 0 ? 7 : 3);
        const r = seededRandom(seed);
        const length = 1700 + r() * 1800;
        const p1 = r() * 6, p2 = r() * 6;
        const heading0 = f.heading - side * (Math.PI / 2);
        const startL = side * 16.6;
        return new Road({
            id: `j${k}${side > 0 ? 'R' : 'L'}`, kind: 'local',
            x0: f.x + startL * f.rightX, z0: f.z + startL * f.rightZ, heading0, tStart: -40, length,
            seed, firstBend: 260, gap: [150, 500], radius: [110, 420], angle: [0.3, 1.2], headingLimit: 0.75,
            bendsUntil: length - 260,
            // Hills along the way, levelling out at both ends so the junction and depot yard are flat.
            elevation: (s) => {
                const ends = smoothstep(0, 260, s) * (1 - smoothstep(length - 600, length - 280, s));
                const hills = 7 * Math.sin(s * 0.0021 + p1) + 3.5 * Math.sin(s * 0.0052 + p2) - 7 * Math.sin(p1) - 3.5 * Math.sin(p2);
                return yJ + hills * ends;
            },
        });
    };
    const j = {
        index: k, t, roads: [make(1), make(-1)],
        towns: [TOWNS[(k * 2) % TOWNS.length], TOWNS[(k * 2 + 1) % TOWNS.length]],
    };
    junctions.set(k, j);
    return j;
}
/** All local roads whose junction lies within `radius` of highway distance `t`. */
export function localRoadsNear(t, radius) {
    const out = [];
    const k0 = Math.max(0, Math.floor((t - radius - J_FIRST) / J_SPACING) - 1);
    const k1 = Math.ceil((t + radius - J_FIRST) / J_SPACING) + 1;
    for (let k = k0; k <= k1; k++) {
        const j = junction(k);
        if (Math.abs(j.t - t) < radius)
            out.push(...j.roads);
    }
    return out;
}
export function roadById(id) {
    if (id === 'highway')
        return HIGHWAY;
    const m = /^j(\d+)([RL])$/.exec(id);
    if (!m)
        throw new Error(`Unknown road ${id}`);
    return junction(Number(m[1])).roads[m[2] === 'R' ? 0 : 1];
}
export function junctionOf(road) {
    const m = /^j(\d+)([RL])$/.exec(road.id);
    return m ? junction(Number(m[1])) : null;
}
/** Truck speed limit, km/h, at a point on a road. */
export function speedLimitAt(road, t) {
    if (road.kind === 'local')
        return t > road.length - 140 ? 20 : t < 120 ? 50 : 60;
    const j = junctionT(junctionIndexNear(t));
    return Math.abs(t - j) < 450 ? 70 : 90;
}
// ------------------------------------------------------------------ highway shorthands
export const roadY = highwayY;
export const roadGrade = (t) => HIGHWAY.grade(t);
export const roadFrame = (t) => HIGHWAY.frame(t);
export const curvatureAt = (t) => HIGHWAY.curvature(t);
export const toWorld = (t, l) => HIGHWAY.toWorld(t, l);
export const sharpestAhead = (t, distance) => HIGHWAY.sharpestAhead(t, distance);
/** Positions an object on a road surface at (t, l), facing along the road. */
export function placeOnRoad(obj, t, l, y = 0, yaw = 0, pitch = 0, road = HIGHWAY) {
    const w = road.toWorld(t, l);
    obj.position.set(w.x, w.y + y, w.z);
    obj.rotation.order = 'YXZ';
    obj.rotation.set(pitch, w.heading + yaw, 0);
}
export const laneCentre = (lane) => MEDIAN + LANE * (lane + 0.5);
export const nearestStation = (t) => STATION_FIRST + STATION_EVERY * Math.round((t - STATION_FIRST) / STATION_EVERY);
export function nextStation(t) {
    const s = nearestStation(t);
    return s > t ? s : s + STATION_EVERY;
}
export const nearestCamera = (t) => CAMERA_FIRST + CAMERA_EVERY * Math.round((t - CAMERA_FIRST) / CAMERA_EVERY);
