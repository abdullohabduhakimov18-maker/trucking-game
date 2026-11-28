import * as THREE from 'three';
import { MOBILE } from '../core/config.js';
import { glowTexture } from '../core/gfx.js';
const SHARDS = MOBILE ? 260 : 600;
const PUFFS = MOBILE ? 24 : 48;
/**
 * Crash debris: glass, plastic and paint shards that fly, bounce and settle on the road,
 * and steam or smoke puffs that rise, spread and fade.
 */
export class Debris {
    constructor(scene, ground) {
        this.ground = ground;
        this.pos = new Float32Array(SHARDS * 3);
        this.col = new Float32Array(SHARDS * 3);
        this.vel = new Float32Array(SHARDS * 3);
        this.life = new Float32Array(SHARDS);
        this.next = 0;
        this.puffs = [];
        this.nextPuff = 0;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
        g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
        this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.09, vertexColors: true, sizeAttenuation: true }));
        this.points.frustumCulled = false;
        this.pos.fill(-9999);
        scene.add(this.points);
        for (let i = 0; i < PUFFS; i++) {
            const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xd8d8d4, transparent: true, opacity: 0, depthWrite: false }));
            s.visible = false;
            scene.add(s);
            this.puffs.push({ s, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 1 });
        }
    }
    /** A spray of shards from an impact at (x, y, z), thrown along (dx, dz). */
    burst(x, y, z, dx, dz, speed, paint, count) {
        const n = Math.min(count, SHARDS / 3);
        const c = new THREE.Color();
        for (let k = 0; k < n; k++) {
            const i = this.next;
            this.next = (this.next + 1) % SHARDS;
            const kind = Math.random();
            // Mostly glass (pale blue-green), some black plastic, some body paint.
            if (kind < 0.5)
                c.setRGB(0.75, 0.85, 0.88);
            else if (kind < 0.75)
                c.setRGB(0.05, 0.05, 0.05);
            else
                c.copy(paint);
            this.col.set([c.r, c.g, c.b], i * 3);
            this.pos.set([x + (Math.random() - 0.5) * 0.8, y + Math.random() * 0.6, z + (Math.random() - 0.5) * 0.8], i * 3);
            const s = speed * (0.3 + Math.random() * 0.7);
            this.vel.set([dx * s + (Math.random() - 0.5) * 4, 1 + Math.random() * 3.5, dz * s + (Math.random() - 0.5) * 4], i * 3);
            this.life[i] = 25 + Math.random() * 10;
        }
        this.points.geometry.attributes.color.needsUpdate = true;
    }
    /** A puff of steam (radiator) or dark smoke rising from (x, y, z). */
    puff(x, y, z, dark = false) {
        const p = this.puffs[this.nextPuff];
        this.nextPuff = (this.nextPuff + 1) % PUFFS;
        p.s.position.set(x + (Math.random() - 0.5) * 0.4, y, z + (Math.random() - 0.5) * 0.4);
        p.vx = (Math.random() - 0.5) * 0.6;
        p.vz = (Math.random() - 0.5) * 0.6;
        p.vy = 0.8 + Math.random() * 0.6;
        p.age = 0;
        p.life = 2.5 + Math.random() * 1.5;
        p.size = 0.8 + Math.random() * 0.5;
        p.s.material.color.setHex(dark ? 0x3a3a3a : 0xe4e4e0);
        p.s.visible = true;
    }
    update(dt) {
        for (let i = 0; i < SHARDS; i++) {
            if (this.life[i] <= 0)
                continue;
            this.life[i] -= dt;
            const k = i * 3;
            if (this.life[i] <= 0) {
                this.pos[k + 1] = -9999;
                continue;
            }
            const floor = this.ground(this.pos[k], this.pos[k + 2]) + 0.03;
            if (this.pos[k + 1] > floor || this.vel[k + 1] > 0) {
                this.vel[k + 1] -= 9.8 * dt;
                this.pos[k] += this.vel[k] * dt;
                this.pos[k + 1] += this.vel[k + 1] * dt;
                this.pos[k + 2] += this.vel[k + 2] * dt;
                if (this.pos[k + 1] < floor) {
                    // Bounce a little, then skitter to a stop.
                    this.pos[k + 1] = floor;
                    this.vel[k + 1] = Math.abs(this.vel[k + 1]) > 1.5 ? -this.vel[k + 1] * 0.25 : 0;
                    this.vel[k] *= 0.45;
                    this.vel[k + 2] *= 0.45;
                }
            }
        }
        this.points.geometry.attributes.position.needsUpdate = true;
        for (const p of this.puffs) {
            if (!p.s.visible)
                continue;
            p.age += dt;
            const t = p.age / p.life;
            if (t >= 1) {
                p.s.visible = false;
                continue;
            }
            p.s.position.x += p.vx * dt;
            p.s.position.y += p.vy * dt;
            p.s.position.z += p.vz * dt;
            p.s.scale.setScalar(p.size * (1 + t * 3));
            p.s.material.opacity = 0.5 * (1 - t) * Math.min(1, t * 6);
        }
    }
}
