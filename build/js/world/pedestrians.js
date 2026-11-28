import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { signalAt } from '../core/city.js';
import { CURB_HEIGHT, MOBILE } from '../core/config.js';
import { rand } from '../core/math.js';
const CLOTHES = [0x2b3a55, 0x7a1f1f, 0x2f4f2f, 0x3b3b3b, 0xc9b28a, 0x5b4a7a, 0x1f1f22, 0x8a5a2b, 0xd8d8d8, 0x2e6b8a, 0xb5651d, 0x4a6b3a];
const TROUSERS = [0x22252b, 0x2f3d5c, 0x4a4036, 0x1a1a1a, 0x5d6b7a, 0x6b5a45];
const SKIN = [0xf1c9a5, 0xd9a47c, 0xb07a52, 0x7d5236, 0x4f3322, 0xe8b894];
const HAIR = [0x1a1410, 0x3b2a1c, 0x6b4a2b, 0xb08a4a, 0x8a8a8a, 0x2a1d14];
/** Corner k of a loop: 0 north-west, 1 north-east, 2 south-east, 3 south-west, as signs (sx, sz). */
const CORNER = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
/**
 * People walking the pavements round each block. At a corner some cross the street to the next
 * block on the walk signal (waiting on red); traffic waits for anyone on a crosswalk. Arms and
 * legs swing as they walk, and they step back when a truck mounts the kerb.
 */
export class Pedestrians {
    constructor(scene, city, count = MOBILE ? 200 : 360) {
        this.city = city;
        this.walkers = [];
        this.parts = [];
        this.m = new THREE.Matrix4();
        this.local = new THREE.Matrix4();
        this.q = new THREE.Quaternion();
        this.p = new THREE.Vector3();
        this.s = new THREE.Vector3(1, 1, 1);
        this.up = new THREE.Vector3(0, 1, 0);
        this.side = new THREE.Vector3(1, 0, 0);
        this.move = new THREE.Matrix4();
        this.turn = new THREE.Matrix4();
        const cloth = new THREE.MeshStandardMaterial({ roughness: 0.85 });
        const skin = new THREE.MeshStandardMaterial({ roughness: 0.6 });
        const torso = mergeGeometries([
            new THREE.CylinderGeometry(0.2, 0.16, 0.62, 10).translate(0, 1.2, 0).toNonIndexed(),
            new THREE.SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.1, 0.6, 0.8).translate(0, 1.5, 0).toNonIndexed(),
            new THREE.CylinderGeometry(0.17, 0.17, 0.14, 10).translate(0, 0.88, 0).toNonIndexed(),
        ]);
        if (!torso)
            throw new Error('pedestrian merge failed');
        // Limbs hang from their pivot (hip or shoulder) at the origin.
        const leg = new THREE.CylinderGeometry(0.075, 0.06, 0.86, 7).translate(0, -0.43, 0);
        const arm = new THREE.CylinderGeometry(0.05, 0.04, 0.6, 6).translate(0, -0.3, 0);
        const head = new THREE.SphereGeometry(0.115, 12, 8).scale(0.92, 1.05, 1);
        const hair = new THREE.SphereGeometry(0.122, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(0.95, 1, 1.02);
        const add = (geo, mat, pivot, swing) => {
            const mesh = new THREE.InstancedMesh(geo, mat.clone(), count);
            mesh.castShadow = swing === 0 && pivot[1] === 0; // only the body: limbs and heads add little
            mesh.frustumCulled = false;
            scene.add(mesh);
            this.parts.push({ mesh, pivot: new THREE.Vector3(...pivot), swing });
            return mesh;
        };
        const body = add(torso, cloth, [0, 0, 0], 0);
        const legL = add(leg, cloth, [-0.09, 0.88, 0], 1), legR = add(leg, cloth, [0.09, 0.88, 0], -1);
        const armL = add(arm, cloth, [-0.25, 1.48, 0], -0.8), armR = add(arm, cloth, [0.25, 1.48, 0], 0.8);
        const heads = add(head, skin, [0, 1.68, 0], 0), hairs = add(hair, skin, [0, 1.7, 0], 0);
        const blocks = city.blocks.filter((b) => b.kind !== 'depot');
        const c = new THREE.Color();
        for (let i = 0; i < count; i++) {
            const b = blocks[Math.floor(Math.random() * blocks.length)];
            const off = rand(1.2, 2.6);
            const w = {
                bi: b.bi, bj: b.bj, path: b.curb, perimeter: 0, s: 0, dir: Math.random() < 0.5 ? 1 : -1, speed: rand(1.1, 1.6), phase: rand(0, 6),
                dodge: 0, mode: 'walk', cross: null, x: 0, z: 0, heading: 0, off,
            };
            this.setBlock(w, b.bi, b.bj);
            w.s = rand(0, w.perimeter);
            this.walkers.push(w);
            const top = CLOTHES[Math.floor(Math.random() * CLOTHES.length)], trousers = TROUSERS[Math.floor(Math.random() * TROUSERS.length)];
            body.setColorAt(i, c.setHex(top));
            armL.setColorAt(i, c.setHex(top));
            armR.setColorAt(i, c.setHex(top));
            legL.setColorAt(i, c.setHex(trousers));
            legR.setColorAt(i, c.setHex(trousers));
            const sk = SKIN[Math.floor(Math.random() * SKIN.length)];
            heads.setColorAt(i, c.setHex(sk));
            hairs.setColorAt(i, c.setHex(HAIR[Math.floor(Math.random() * HAIR.length)]));
        }
    }
    setBlock(w, bi, bj) {
        const b = this.city.blocks.find((k) => k.bi === bi && k.bj === bj);
        w.bi = bi;
        w.bj = bj;
        w.path = { x0: b.curb.x0 + w.off, z0: b.curb.z0 + w.off, x1: b.curb.x1 - w.off, z1: b.curb.z1 - w.off };
        w.perimeter = 2 * (w.path.x1 - w.path.x0 + w.path.z1 - w.path.z0);
    }
    /** Perimeter distance of corner k. */
    cornerS(w, k) {
        const W = w.path.x1 - w.path.x0, H = w.path.z1 - w.path.z0;
        return [0, W, W + H, 2 * W + H][k];
    }
    /** Position and walking heading at perimeter distance `s`. */
    at(w) {
        const r = w.path;
        const W = r.x1 - r.x0, H = r.z1 - r.z0;
        let s = ((w.s % w.perimeter) + w.perimeter) % w.perimeter;
        let x, z, h;
        if (s < W) {
            x = r.x0 + s;
            z = r.z0;
            h = -Math.PI / 2;
        }
        else if ((s -= W) < H) {
            x = r.x1;
            z = r.z0 + s;
            h = Math.PI;
        }
        else if ((s -= H) < W) {
            x = r.x1 - s;
            z = r.z1;
            h = Math.PI / 2;
        }
        else {
            s -= W;
            x = r.x0;
            z = r.z1 - s;
            h = 0;
        }
        if (w.dir < 0)
            h += Math.PI;
        const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
        const dx = cx - x, dz = cz - z, d = Math.hypot(dx, dz) || 1;
        return { x: x + (dx / d) * w.dodge, z: z + (dz / d) * w.dodge, heading: h };
    }
    /** At corner k, maybe set off across one of the two streets meeting there. */
    planCrossing(w, k) {
        const [sx, sz] = CORNER[k];
        const i = w.bi + (sx > 0 ? 1 : 0), j = w.bj + (sz > 0 ? 1 : 0);
        const options = [];
        const target = (nbi, nbj, csx, csz, axis) => {
            const b = this.city.blocks.find((q) => q.bi === nbi && q.bj === nbj);
            if (b && b.kind !== 'depot')
                options.push({ nbi, nbj, corner: CORNER.findIndex(([a, c]) => a === csx && c === csz), axis });
        };
        target(w.bi + sx, w.bj, -sx, sz, 'ew');
        target(w.bi, w.bj + sz, sx, -sz, 'ns');
        if (!options.length)
            return;
        const o = options[Math.floor(Math.random() * options.length)];
        const here = this.at({ ...w, s: this.cornerS(w, k), dodge: 0 });
        const tmp = { ...w };
        this.setBlock(tmp, o.nbi, o.nbj);
        const there = this.at({ ...tmp, s: this.cornerS(tmp, o.corner), dodge: 0 });
        w.mode = 'wait';
        w.cross = {
            ax: here.x, az: here.z, bx: there.x, bz: there.z, t: 0, len: Math.hypot(there.x - here.x, there.z - here.z),
            axis: o.axis, i, j, nbi: o.nbi, nbj: o.nbj, corner: o.corner, tox: there.x, toz: there.z,
        };
        w.x = here.x;
        w.z = here.z;
        w.heading = Math.atan2(-(there.x - here.x), -(there.z - here.z));
    }
    /** People on a crosswalk right now: traffic must stop short of them. */
    crossing(out) {
        for (const w of this.walkers)
            if (w.mode === 'cross')
                out.push({ x: w.x, z: w.z });
    }
    update(dt, time, signalTime, truck) {
        this.walkers.forEach((w, idx) => {
            let moving = true;
            if (w.mode === 'walk') {
                const p0 = this.at(w);
                const threatened = truck.some((t) => Math.abs(t.x - p0.x) < 4 && Math.abs(t.z - p0.z) < 4);
                w.dodge += ((threatened ? 2.2 : 0) - w.dodge) * Math.min(1, dt * (threatened ? 6 : 1));
                if (threatened)
                    moving = false;
                else {
                    const before = w.s;
                    w.s += w.dir * w.speed * dt;
                    // Passing a corner?
                    for (let k = 0; k < 4; k++) {
                        const c = this.cornerS(w, k);
                        const a = ((before % w.perimeter) + w.perimeter) % w.perimeter, b = ((w.s % w.perimeter) + w.perimeter) % w.perimeter;
                        const passed = w.dir > 0 ? (a < c && b >= c) || (a > b && (c > a || c <= b)) : (a > c && b <= c) || (a < b && (c < a || c >= b));
                        if (passed && Math.random() < 0.4) {
                            w.s = c;
                            this.planCrossing(w, k);
                            break;
                        }
                    }
                }
                if (w.mode === 'walk') {
                    const p = this.at(w);
                    w.x = p.x;
                    w.z = p.z;
                    w.heading = p.heading;
                }
            }
            if (w.mode === 'wait' && w.cross) {
                moving = false;
                const light = signalAt(w.cross.i, w.cross.j, w.cross.axis, signalTime);
                if (light === 'green')
                    w.mode = 'cross';
            }
            if (w.mode === 'cross' && w.cross) {
                const c = w.cross;
                // Stop for a truck in the way; otherwise keep going (hurrying if the light changes).
                const blocked = truck.some((t) => Math.hypot(t.x - w.x, t.z - w.z) < 3.5);
                if (blocked)
                    moving = false;
                else {
                    const hurry = signalAt(c.i, c.j, c.axis, signalTime) === 'green' ? 1 : 1.6;
                    c.t = Math.min(c.len, c.t + w.speed * hurry * dt);
                }
                const f = c.len ? c.t / c.len : 1;
                w.x = c.ax + (c.bx - c.ax) * f;
                w.z = c.az + (c.bz - c.az) * f;
                if (c.t >= c.len) {
                    this.setBlock(w, c.nbi, c.nbj);
                    w.s = this.cornerS(w, c.corner);
                    w.mode = 'walk';
                    w.cross = null;
                    w.dir = Math.random() < 0.5 ? 1 : -1;
                }
            }
            // On the kerb the pavement is raised; on the crosswalk they are down at road level.
            const y = w.mode === 'cross' ? 0.02 : CURB_HEIGHT;
            const stride = moving ? Math.sin(time * w.speed * 4.2 + w.phase) : 0;
            const bob = moving ? Math.abs(stride) * 0.035 : 0;
            this.q.setFromAxisAngle(this.up, w.heading);
            this.m.compose(this.p.set(w.x, y + bob, w.z), this.q, this.s);
            for (const part of this.parts) {
                this.local.copy(this.m).multiply(this.move.makeTranslation(part.pivot.x, part.pivot.y, part.pivot.z));
                if (part.swing !== 0)
                    this.local.multiply(this.turn.makeRotationAxis(this.side, stride * 0.45 * part.swing));
                part.mesh.setMatrixAt(idx, this.local);
            }
        });
        for (const part of this.parts)
            part.mesh.instanceMatrix.needsUpdate = true;
    }
}
