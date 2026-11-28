import { CITY_HALF, lineAt } from './city.js';
import { makeDepot } from './depot.js';
import { seededRandom } from './noise.js';
import { fbm, ridged, smoothstep } from './noise.js';
/**
 * The countryside around the city: two-lane roads from the city's edges to the town of
 * Commerce City, the village of Fort Lupton, up into the Loveland mountains and across the frozen
 * Lake Dillon lake, with a depot at the end of each. Provides terrain height, grip, speed limits
 * and nearest-road queries for everything outside the city grid.
 */
export const LAKE = { x: -3500, z: -2200, radius: 800, level: 18 };
const MOUNTAIN = { x: 3300, z: -5700, radius: 3200, height: 650 };
export const ROAD_LANE = 4.0;
export const ROAD_HALF_WIDTH = ROAD_LANE + 1.2; // lane plus shoulder each side of the centreline
const SAMPLE = 4;
/** Raw landscape: rolling farmland, the Loveland massif, and a plateau around the lake. */
export function natural(x, z) {
    const fromCity = Math.max(Math.abs(x), Math.abs(z)) - CITY_HALF;
    const amp = smoothstep(0, 1500, fromCity) * 35;
    let h = (fbm(x * 0.0012 + 7, z * 0.0012 - 3, 4) - 0.45) * 2 * amp + (fbm(x * 0.005, z * 0.005, 3) - 0.5) * amp * 0.35;
    const dm = Math.hypot(x - MOUNTAIN.x, z - MOUNTAIN.z);
    const m = Math.max(0, 1 - dm / MOUNTAIN.radius);
    h += MOUNTAIN.height * m ** 1.6 * (0.75 + 0.5 * ridged(x * 0.0011, z * 0.0011, 4));
    const dl = Math.hypot(x - LAKE.x, z - LAKE.z);
    h += 26 * Math.max(0, 1 - dl / 2300);
    return h;
}
/** A two-lane country road through control points, resampled every 4 m, with an elevation profile. */
export class RegionalRoad {
    constructor(id, name, controls) {
        this.id = id;
        this.name = name;
        this.xs = [];
        this.zs = [];
        this.ys = [];
        this.hs = [];
        this.sections = [];
        this.length = 0;
        // Centripetal Catmull-Rom through the control points, sampled densely, then evenly resampled.
        const dense = [];
        const P = [controls[0], ...controls, controls[controls.length - 1]];
        for (let i = 1; i < P.length - 2; i++) {
            const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
            for (let k = 0; k < 40; k++) {
                const t = k / 40, t2 = t * t, t3 = t2 * t;
                const c = (a, b, cc, d) => 0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
                dense.push([c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])]);
            }
        }
        dense.push(controls[controls.length - 1]);
        let acc = 0, next = 0;
        this.xs.push(dense[0][0]);
        this.zs.push(dense[0][1]);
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
    profile(startY, endY, maxGrade = 0.075) {
        const n = this.xs.length;
        const raw = this.xs.map((x, i) => (this.onIce(i * SAMPLE) ? LAKE.level : natural(x, this.zs[i])));
        const smooth = [];
        const W = 40;
        for (let i = 0; i < n; i++) {
            let s = 0, c = 0;
            for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) {
                s += raw[k];
                c++;
            }
            smooth.push(s / c);
        }
        for (let i = 0; i < n; i++) {
            const f = i / (n - 1);
            this.ys[i] = smooth[i] + (startY - smooth[0]) * (1 - f) + (endY - smooth[n - 1]) * f;
            if (this.onIce(i * SAMPLE))
                this.ys[i] = LAKE.level;
        }
        const step = maxGrade * SAMPLE;
        for (let pass = 0; pass < 3; pass++) {
            for (let i = 1; i < n; i++)
                this.ys[i] = Math.max(this.ys[i - 1] - step, Math.min(this.ys[i - 1] + step, this.ys[i]));
            for (let i = n - 2; i >= 0; i--)
                this.ys[i] = Math.max(this.ys[i + 1] - step, Math.min(this.ys[i + 1] + step, this.ys[i]));
        }
        this.ys[0] = startY;
        this.ys[n - 1] = endY;
    }
    onIce(t) { return this.sections.some((s) => s.kind === 'ice' && t >= s.from && t <= s.to); }
    section(t) { return this.sections.find((s) => t >= s.from && t <= s.to) ?? null; }
    at(t) {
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
    limit(t) {
        const s = this.section(t);
        if (!s)
            return 55;
        return s.kind === 'ice' ? 20 : 35;
    }
    /** Index of the distance `t` along the road closest to the length where the section with `kind` starts. */
    findSection(kind) { return this.sections.find((s) => s.kind === kind); }
}
export class Region {
    constructor() {
        this.roads = [];
        this.depots = [];
        this.settlements = [];
        this.structures = [];
        /** Everything solid outside the city: buildings, depot warehouses and fences. */
        this.solids = [];
        this.solidBuckets = new Map();
        /** Where roads meet outside the city (a T-junction). */
        this.junction = { x: 0, z: -2000, y: 0 };
        this.buckets = new Map();
        const east = new RegionalRoad('chirchiq', 'Highway 85', [
            [lineAt(8), 0], [700, 0], [1300, 120], [2000, -150], [2700, -300], [3100, -300], [3400, -300], [3700, -300], [3800, -300], [3895, -300],
        ]);
        const north = new RegionalRoad('north', 'I-25 North', [[0, lineAt(0)], [0, -700], [150, -1300], [40, -1800], [0, -2000]]);
        const village = new RegionalRoad('bostanliq', 'County Road 14', [[0, -2000], [-200, -2500], [-300, -3000], [-300, -3200], [-300, -3400], [-300, -3505]]);
        const mountain = new RegionalRoad('chimgan', 'US-6 Loveland Pass', [
            [0, -2000], [400, -2200], [900, -2600], [1300, -3300], [1100, -3800], [1600, -4200], [2200, -4300], [2500, -4800], [2500, -5000], [2500, -5205],
        ]);
        const lake = new RegionalRoad('charvak', 'Lake Dillon Ice Road', [
            [lineAt(0), 0], [-700, 0], [-1400, -250], [-2200, -900], [-2850, -1550], [-3500, -2200], [-4150, -2850], [-4500, -2960], [-4500, -3060], [-4500, -3155],
        ]);
        this.roads.push(east, north, village, mountain, lake);
        // Sections: where the road is a town street, a village lane, a mountain pass or an ice road.
        const along = (road, test) => {
            let from = -1, to = -1;
            road.xs.forEach((x, i) => { if (test(x, road.zs[i])) {
                if (from < 0)
                    from = i * SAMPLE;
                to = i * SAMPLE;
            } });
            return [from, to];
        };
        const town = along(east, (x) => x > 3100 && x < 3720);
        east.sections.push({ from: town[0], to: town[1], kind: 'town', name: 'Commerce City' });
        const vil = along(village, (_, z) => z < -3000 && z > -3420);
        village.sections.push({ from: vil[0], to: vil[1], kind: 'village', name: 'Fort Lupton' });
        const pass = along(mountain, (x, z) => Math.hypot(x - MOUNTAIN.x, z - MOUNTAIN.z) < 3100);
        mountain.sections.push({ from: pass[0], to: pass[1], kind: 'mountain', name: 'US-6 Loveland Pass' });
        const ice = along(lake, (x, z) => Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.radius - 15);
        lake.sections.push({ from: ice[0], to: ice[1], kind: 'ice', name: 'Lake Dillon ice road' });
        this.settlements.push({ name: 'Commerce City', kind: 'town', road: east, from: town[0], to: town[1] });
        this.settlements.push({ name: 'Fort Lupton', kind: 'village', road: village, from: vil[0], to: vil[1] });
        // Elevations: the city is at 0; the junction and destinations sit on the smoothed landscape.
        this.junction.y = Math.round(natural(0, -2000) * 0.5);
        const endY = (r) => Math.round(natural(r.xs[r.xs.length - 1], r.zs[r.zs.length - 1]));
        east.profile(0, Math.max(4, endY(east)));
        north.profile(0, this.junction.y);
        village.profile(this.junction.y, endY(village));
        mountain.profile(this.junction.y, endY(mountain), 0.085);
        lake.profile(0, Math.max(LAKE.level + 6, endY(lake)));
        // A depot at the end of each road.
        const end = (r) => r.at(r.length);
        const e = end(east), v = end(village), m = end(mountain), l = end(lake);
        this.depots.push(makeDepot('chirchiq', 'Commerce City Logistics Park', 'Commerce City', { x0: e.x, z0: e.z - 55, x1: e.x + 110, z1: e.z + 55 }, 'west', e.y), makeDepot('bostanliq', 'Fort Lupton Farm Co-op', 'Fort Lupton', { x0: v.x - 55, z0: v.z - 100, x1: v.x + 55, z1: v.z }, 'south', v.y), makeDepot('chimgan', 'Loveland Ski Area Stores', 'Loveland Pass', { x0: m.x - 55, z0: m.z - 100, x1: m.x + 55, z1: m.z }, 'south', m.y), makeDepot('charvak', 'Lake Dillon Marina', 'Lake Dillon', { x0: l.x - 55, z0: l.z - 100, x1: l.x + 55, z1: l.z }, 'south', l.y));
        this.buildSettlements();
        for (const d of this.depots) {
            this.addSolid(d.house);
            d.fences.forEach((f) => this.addSolid(f));
        }
        for (const road of this.roads) {
            road.xs.forEach((x, i) => {
                const k = Math.floor(x / 50) * 100003 + Math.floor(road.zs[i] / 50);
                const b = this.buckets.get(k);
                if (b)
                    b.push([road, i]);
                else
                    this.buckets.set(k, [[road, i]]);
            });
        }
    }
    addSolid(r) {
        this.solids.push(r);
        for (let bx = Math.floor(r.x0 / 100); bx <= Math.floor(r.x1 / 100); bx++) {
            for (let bz = Math.floor(r.z0 / 100); bz <= Math.floor(r.z1 / 100); bz++) {
                const k = bx * 100003 + bz;
                const list = this.solidBuckets.get(k);
                if (list)
                    list.push(r);
                else
                    this.solidBuckets.set(k, [r]);
            }
        }
    }
    /** Solids within about 100 m of a point. */
    solidsNear(x, z) {
        const out = new Set();
        const bx = Math.floor(x / 100), bz = Math.floor(z / 100);
        for (let dx = -1; dx <= 1; dx++)
            for (let dz = -1; dz <= 1; dz++)
                for (const r of this.solidBuckets.get((bx + dx) * 100003 + (bz + dz)) ?? [])
                    out.add(r);
        return [...out];
    }
    /** Shops and flats line Commerce City's main street; houses with gardens line Fort Lupton's lane. */
    buildSettlements() {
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
                    const rect = alongX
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
    nearest(x, z, max = 200) {
        const hx = Math.floor(x / 50), hz = Math.floor(z / 50);
        const rings = Math.ceil(max / 50);
        let bestRoad = null, bestI = 0, bestD = Infinity;
        for (let r = 0; r <= rings; r++) {
            for (let dz = -r; dz <= r; dz++)
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r)
                        continue;
                    const bucket = this.buckets.get((hx + dx) * 100003 + (hz + dz));
                    if (!bucket)
                        continue;
                    for (const [road, i] of bucket) {
                        const d = (road.xs[i] - x) ** 2 + (road.zs[i] - z) ** 2;
                        if (d < bestD) {
                            bestD = d;
                            bestRoad = road;
                            bestI = i;
                        }
                    }
                }
            if (bestRoad && Math.sqrt(bestD) < (r - 0.5) * 50)
                break;
        }
        if (!bestRoad || Math.sqrt(bestD) > max)
            return null;
        const road = bestRoad, i = bestI;
        const h = road.hs[i];
        const rx = Math.cos(h), rz = -Math.sin(h), fx = -Math.sin(h), fz = -Math.cos(h);
        const along = (x - road.xs[i]) * fx + (z - road.zs[i]) * fz;
        const l = (x - road.xs[i]) * rx + (z - road.zs[i]) * rz;
        const t = Math.max(0, Math.min(road.length, i * SAMPLE + along));
        return { road, t, l, distance: Math.abs(l) };
    }
    depotAt(x, z, margin = 0) {
        return this.depots.find((d) => x > d.lot.x0 - margin && x < d.lot.x1 + margin && z > d.lot.z0 - margin && z < d.lot.z1 + margin) ?? null;
    }
    /** Width either side of a road that is levelled. */
    corridor(road, t) {
        const s = road.section(t);
        if (s && (s.kind === 'town' || s.kind === 'village'))
            return 70;
        if (t < 60 || t > road.length - 60)
            return 60;
        return 24;
    }
    /**
     * Driving surface height outside the city: the road where there is one, levelled corridors and
     * depot lots, the frozen lake's ice, otherwise the landscape.
     */
    surface(x, z) { return this.height(x, z, false); }
    /** Terrain mesh height: as {@link surface}, but the lake bed instead of its ice. */
    ground(x, z) { return this.height(x, z, true); }
    height(x, z, bed) {
        const fromCity = Math.max(Math.abs(x), Math.abs(z)) - CITY_HALF;
        let h = natural(x, z);
        const dl = Math.hypot(x - LAKE.x, z - LAKE.z);
        if (dl < LAKE.radius + 300) {
            const lakeBed = LAKE.level - (bed ? 5 * Math.max(0, 1 - dl / LAKE.radius) + 0.6 : 0);
            h = lakeBed + (h - lakeBed) * smoothstep(LAKE.radius, LAKE.radius + 300, dl);
            if (!bed && dl < LAKE.radius)
                h = Math.max(h, LAKE.level);
        }
        for (const d of this.depots) {
            const ox = Math.max(d.lot.x0 - x, 0, x - d.lot.x1), oz = Math.max(d.lot.z0 - z, 0, z - d.lot.z1);
            h = d.y + (h - d.y) * smoothstep(8, 90, Math.hypot(ox, oz));
        }
        // The road corridor comes last so nothing (a depot's levelled ground included) can bury the road.
        const near = this.nearest(x, z, 200);
        if (near) {
            const p = near.road.at(near.t);
            const w = this.corridor(near.road, near.t);
            h = p.y + (h - p.y) * smoothstep(w, w + 90, near.distance);
            if (bed && near.road.onIce(near.t) && near.distance > 7)
                h = Math.min(h, LAKE.level - 0.6);
        }
        // The city and its edge are flat at 0.
        return h * smoothstep(20, 260, fromCity);
    }
    onIce(x, z) { return Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.radius; }
    /** 0..1: how snowy the ground is (high ground, and the cold country around the lake). */
    snow(x, z, y) {
        return Math.max(smoothstep(170, 260, y), smoothstep(1900, 1200, Math.hypot(x - LAKE.x, z - LAKE.z)));
    }
    /** Tyre grip here, given whether winter tyres are fitted. */
    grip(x, z, y, winterTyres) {
        if (this.onIce(x, z))
            return winterTyres ? 0.5 : 0.2;
        const s = this.snow(x, z, y);
        return 1 - s * (winterTyres ? 0.15 : 0.45);
    }
    /** Truck speed limit, mph, at a point on (or near) a country road. */
    limit(x, z) {
        const n = this.nearest(x, z, 40);
        return n ? n.road.limit(n.t) : 55;
    }
}
