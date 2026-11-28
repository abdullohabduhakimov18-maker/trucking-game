import { clamp, rand, wrapAngle } from '../core/math.js';
import { ROAD_LANE } from '../core/region.js';
import { buildBoxTruck, buildCar, buildRig } from './models.js';
import { blink, repair, shove, slide, strike } from './wreck.js';
const NEAR = 900;
/**
 * Traffic on the country roads: cars, vans and other rigs keep to the right-hand lane at about
 * the limit, slow for the ice and the pass, queue behind the player and stop rather than hit them.
 */
export class RoadTraffic {
    constructor(scene, region, count = 16) {
        this.region = region;
        this.cars = [];
        /** Crashes since the game last looked. */
        this.impacts = [];
        for (let i = 0; i < count; i++) {
            const m = i % 5 === 2 ? buildRig() : i % 5 === 4 ? buildBoxTruck() : buildCar();
            m.mesh.visible = false;
            scene.add(m.mesh);
            this.cars.push({ ...m, road: null, t: 0, dir: 1, speed: 0, keen: 1, x: 0, y: 0, z: 0, heading: 0, px: 0, py: 0, pz: 0, ph: 0, lastSpeed: 0, wreck: null });
        }
    }
    pose(car) {
        const road = car.road;
        const p = road.at(car.t);
        const h = car.dir > 0 ? p.heading : p.heading + Math.PI;
        const off = ROAD_LANE / 2;
        // Right of travel: (cos h, -sin h).
        car.x = p.x + Math.cos(h) * off;
        car.z = p.z - Math.sin(h) * off;
        car.y = p.y;
        car.heading = h;
    }
    spawn(car, tx, tz, min) {
        if (car.wreck) {
            repair(car);
            car.wreck = null;
        }
        car.road = null;
        car.mesh.visible = false;
        for (let tries = 0; tries < 12; tries++) {
            const road = this.region.roads[Math.floor(Math.random() * this.region.roads.length)];
            const t = rand(20, road.length - 20);
            const p = road.at(t);
            const d = Math.hypot(p.x - tx, p.z - tz);
            if (d < min || d > NEAR)
                continue;
            const dir = Math.random() < 0.5 ? 1 : -1;
            if (this.cars.some((o) => o !== car && o.road === road && o.dir === dir && Math.abs(o.t - t) < 40))
                continue;
            Object.assign(car, { road, t, dir, keen: car.heavy ? rand(0.85, 0.95) : rand(0.9, 1.1) });
            car.speed = (Math.min(65, road.limit(t)) * 0.44704) * car.keen * (car.heavy ? 1 : 1.1);
            this.pose(car);
            car.px = car.x;
            car.py = car.y;
            car.pz = car.z;
            car.ph = car.heading;
            car.mesh.visible = true;
            return;
        }
    }
    /** Leave the countryside empty while the player is deep in the city. */
    active(tx, tz) { return Math.max(Math.abs(tx), Math.abs(tz)) > 380; }
    step(dt, body, tx, tz) {
        const on = this.active(tx, tz);
        for (const car of this.cars) {
            if (!car.road) {
                if (on)
                    this.spawn(car, tx, tz, 350);
                continue;
            }
            car.px = car.x;
            car.py = car.y;
            car.pz = car.z;
            car.ph = car.heading;
            car.lastSpeed = car.speed;
            if (car.wreck) {
                const w = car.wreck;
                slide(car, w, dt);
                car.y = this.region.surface(car.x, car.z);
                const far = Math.hypot(car.x - tx, car.z - tz);
                if ((w.age > 30 && far > 80) || w.age > 120 || far > NEAR + 150)
                    this.spawn(car, tx, tz, 450);
                continue;
            }
            const road = car.road;
            // Cars drive a little faster than the truck limit; heavy vehicles keep to it.
            let target = (Math.min(65, road.limit(car.t)) * 0.44704) * car.keen * (car.heavy ? 1 : 1.1);
            // Leader: another vehicle in this lane, or the rig anywhere across our lane.
            let gap = Infinity, leader = target;
            for (const o of this.cars) {
                if (o === car || o.road !== road || o.dir !== car.dir)
                    continue;
                const ahead = (o.t - car.t) * car.dir;
                if (ahead <= 0 || ahead > 80)
                    continue;
                const g = ahead - (car.length + o.length) / 2;
                if (g < gap) {
                    gap = g;
                    leader = o.speed;
                }
            }
            const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
            const wrecks = this.cars.filter((o) => o.wreck && o.road && Math.hypot(o.x - car.x, o.z - car.z) < 90);
            for (const p of wrecks.length ? [...body, ...wrecks] : body) {
                const rx = p.x - car.x, rz = p.z - car.z;
                const ahead = rx * fx + rz * fz;
                if (ahead <= 0 || ahead > 80)
                    continue;
                if (Math.abs(rx * fz - rz * fx) > 2.7)
                    continue;
                const g = ahead - car.length / 2 - 1.4;
                if (g < gap) {
                    gap = g;
                    leader = 0;
                }
            }
            const safe = 5 + car.speed * 1.8;
            if (gap < safe)
                target = Math.min(target, leader - (safe - gap) * 0.5);
            if (gap < 2)
                target = 0;
            car.speed += clamp(Math.max(0, target) - car.speed, -7 * dt, 1.8 * dt);
            car.t += car.speed * dt * car.dir;
            if (car.t < 2 || car.t > road.length - 2) {
                this.spawn(car, tx, tz, 350);
                continue;
            }
            this.pose(car);
            if (Math.hypot(car.x - tx, car.z - tz) > NEAR + 150)
                this.spawn(car, tx, tz, 450);
        }
    }
    /** Contact with the rig: a nudge at walking pace, a crash above it (see wreck.ts). Returns the worst impact speed, m/s. */
    collide(body, truckSpeed, truckHeading = 0) {
        let worst = 0;
        const tvx = -Math.sin(truckHeading) * truckSpeed, tvz = -Math.cos(truckHeading) * truckSpeed;
        for (const car of this.cars) {
            if (!car.road)
                continue;
            const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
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
            const cvx = car.wreck ? car.wreck.vx : fx * car.speed, cvz = car.wreck ? car.wreck.vz : fz * car.speed;
            const rel = Math.hypot(tvx - cvx, tvz - cvz);
            let nx = car.x - hit.x, nz = car.z - hit.z;
            const nl = Math.hypot(nx, nz) || 1;
            nx /= nl;
            nz /= nl;
            if (car.wreck && (rel <= 2 || car.wreck.cool > 0)) {
                shove(car, car.wreck, nx, nz, overlap, tvx, tvz);
                continue;
            }
            if (rel > 2) {
                const r = strike(car, car.wreck, hit.x, hit.z, tvx, tvz, rel);
                car.wreck = r.wreck;
                car.x += nx * overlap;
                car.z += nz * overlap;
                worst = Math.max(worst, rel);
                this.impacts.push(r.impact);
            }
            else {
                car.t -= overlap * car.dir;
                car.speed = 0;
                this.pose(car);
            }
        }
        return worst;
    }
    *steaming() {
        for (const c of this.cars)
            if (c.wreck && c.road && c.wreck.steaming > 0)
                yield c;
    }
    /** The nearest vehicle ahead of (x, z) along `heading` within `range` m and about a lane wide: gap and its speed. */
    ahead(x, z, heading, range) {
        const fx = -Math.sin(heading), fz = -Math.cos(heading);
        let best = null;
        for (const c of this.cars) {
            if (!c.road)
                continue;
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
    sync(alpha, night) {
        for (const c of this.cars) {
            if (!c.road)
                continue;
            if (c.wreck) {
                blink(c, c.wreck);
                c.mesh.position.set(c.px + (c.x - c.px) * alpha, c.py + (c.y - c.py) * alpha, c.pz + (c.z - c.pz) * alpha);
                c.mesh.rotation.set(0, c.ph + wrapAngle(c.heading - c.ph) * alpha, c.wreck.roll);
                continue;
            }
            const braking = c.speed < 0.5 || c.speed < c.lastSpeed - 0.01;
            c.lights.brake.emissiveIntensity = braking ? 6 : 1.2 + night * 2.5;
            for (const h of c.lights.head)
                h.material.opacity = night * 0.85;
            for (const h of c.lights.tail)
                h.material.opacity = (braking ? 0.45 : 0.15) * (0.25 + night);
            c.mesh.position.set(c.px + (c.x - c.px) * alpha, c.py + (c.y - c.py) * alpha, c.pz + (c.z - c.pz) * alpha);
            c.mesh.rotation.set(0, c.ph + wrapAngle(c.heading - c.ph) * alpha, 0);
        }
    }
}
