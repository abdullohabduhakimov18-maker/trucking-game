import * as THREE from 'three';
import { CITY_HALF } from '../core/city.js';
import { MOBILE } from '../core/config.js';
import { PaintedTexture, normalMapFromHeight, tileNoise } from '../core/gfx.js';
import { fbm, smoothstep } from '../core/noise.js';
import { LAKE, ROAD_HALF_WIDTH } from '../core/region.js';
const SIZE = 3600;
const CELLS = MOBILE ? 150 : 240;
const STEP = SIZE / CELLS;
const VERTS = (CELLS + 1) ** 2;
/** Milliseconds of each frame the background rebuild may use, so it never causes a stutter. */
const BUDGET_MS = MOBILE ? 2.5 : 3.5;
const FAR_LEVEL = -6;
/** A flat ring in the XZ plane, facing up. */
function ringGeometry(inner, outer, segments) {
    const pos = [], idx = [];
    for (let s = 0; s <= segments; s++) {
        const a = (s / segments) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a);
        pos.push(c * inner, 0, n * inner, c * outer, 0, n * outer);
        if (s < segments) {
            const k = s * 2;
            idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
}
class Patch {
    constructor(material, index) {
        this.pos = new Float32Array(VERTS * 3);
        this.col = new Float32Array(VERTS * 3);
        this.uv = new Float32Array(VERTS * 2);
        this.road = new Uint8Array(VERTS);
        this.geo = new THREE.BufferGeometry();
        this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
        this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
        this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2));
        this.geo.setIndex(index);
        this.mesh = new THREE.Mesh(this.geo, material);
        this.mesh.receiveShadow = true;
        this.mesh.visible = false;
    }
}
/**
 * The landscape beyond the city: farmland, the snowy Rocky Mountain massif, the lake basin. A world-space
 * heightfield recentred on the truck, rebuilt over several frames and swapped in when ready.
 */
export class Terrain {
    constructor(scene, region) {
        this.region = region;
        this.active = 0;
        this.job = null;
        this.centre = { x: Number.NaN, z: Number.NaN };
        /** When the current slice of rebuilding must hand back to the frame. */
        this.deadline = 0;
        const detail = new PaintedTexture(256, 256, (ctx, w, h) => {
            const img = ctx.createImageData(w, h);
            for (let y = 0; y < h; y++)
                for (let x = 0; x < w; x++) {
                    const n = tileNoise(x, y, w, 10) * 0.6 + tileNoise(x, y, w, 40) * 0.4;
                    const v = 205 + (n - 0.5) * 110 + (Math.random() - 0.5) * 36;
                    const i = (y * w + x) * 4;
                    img.data[i] = v;
                    img.data[i + 1] = v;
                    img.data[i + 2] = v * 0.95;
                    img.data[i + 3] = 255;
                }
            ctx.putImageData(img, 0, 0);
        }).texture;
        detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
        const material = new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, normalMap: normalMapFromHeight(256, 3, (u, v) => tileNoise(u, v, 256, 32)), roughness: 0.96 });
        const idx = [];
        for (let j = 0; j < CELLS; j++)
            for (let i = 0; i < CELLS; i++) {
                const a = j * (CELLS + 1) + i, b = a + CELLS + 1;
                idx.push(a, b, a + 1, a + 1, b, b + 1);
            }
        const index = new THREE.BufferAttribute(new Uint32Array(idx), 1);
        this.patches = [new Patch(material, index), new Patch(material, index)];
        scene.add(this.patches[0].mesh, this.patches[1].mesh);
        // Beyond the streamed patch: a flat ring of land out to the horizon. It must never cover the
        // patch itself, where the ground can lie below FAR_LEVEL (the river valley, the lake basin).
        this.far = new THREE.Mesh(ringGeometry(SIZE * 0.47, 14000, 64), new THREE.MeshStandardMaterial({ color: 0x5f7346, roughness: 1 }));
        this.far.position.y = FAR_LEVEL - 1;
        scene.add(this.far);
    }
    update(x, z) {
        const moved = Math.hypot(x - this.centre.x, z - this.centre.z);
        if (!this.job && !(moved < 380)) {
            this.centre = { x, z };
            this.job = this.rebuild(this.patches[1 - this.active], x, z);
        }
        if (this.job) {
            const first = !this.patches[this.active].mesh.visible;
            this.deadline = first ? Infinity : performance.now() + BUDGET_MS;
            do {
                if (this.job.next().done) {
                    this.job = null;
                    break;
                }
            } while (first);
        }
    }
    height(x, z) {
        // Inside the city the streets and pavements are the ground; keep the terrain just below.
        if (Math.max(Math.abs(x), Math.abs(z)) < CITY_HALF + 14)
            return -0.12;
        return this.region.ground(x, z) - 0.04;
    }
    *rebuild(p, cx, cz) {
        const x0 = Math.round((cx - SIZE / 2) / STEP) * STEP, z0 = Math.round((cz - SIZE / 2) / STEP) * STEP;
        for (let j = 0; j <= CELLS; j++) {
            for (let i = 0; i <= CELLS; i++) {
                const v = j * (CELLS + 1) + i;
                const x = x0 + i * STEP, z = z0 + j * STEP;
                let h = this.height(x, z);
                const edge = smoothstep(SIZE * 0.36, SIZE * 0.5, Math.max(Math.abs(x - cx), Math.abs(z - cz)));
                h += (FAR_LEVEL - h) * edge * (h < 60 ? 1 : 0.2);
                p.pos[v * 3] = x;
                p.pos[v * 3 + 1] = h;
                p.pos[v * 3 + 2] = z;
                p.uv[v * 2] = x / 7;
                p.uv[v * 2 + 1] = z / 7;
                const near = this.region.nearest(x, z, 30);
                p.road[v] = near && near.distance < ROAD_HALF_WIDTH + 3 ? 1 : 0;
                if ((i & 31) === 31 && performance.now() > this.deadline)
                    yield;
            }
        }
        p.geo.attributes.position.needsUpdate = true;
        p.geo.attributes.uv.needsUpdate = true;
        p.geo.computeVertexNormals();
        yield;
        yield* this.colourise(p);
        p.geo.computeBoundingSphere();
        p.mesh.visible = true;
        this.patches[this.active].mesh.visible = false;
        this.active = this.patches.indexOf(p);
        this.far.position.set(cx, FAR_LEVEL - 1, cz);
    }
    *colourise(p) {
        const n = p.geo.attributes.normal.array;
        const c = new THREE.Color();
        const grass = new THREE.Color(0x5d7a35), lush = new THREE.Color(0x46652a), dry = new THREE.Color(0xa39a5c);
        const dirt = new THREE.Color(0x7d6a4f), rock = new THREE.Color(0x7a786f), gravel = new THREE.Color(0x8a8172);
        const snow = new THREE.Color(0xf2f5f8), shore = new THREE.Color(0xb9b3a3);
        for (let v = 0; v < VERTS; v++) {
            const x = p.pos[v * 3], y = p.pos[v * 3 + 1], z = p.pos[v * 3 + 2];
            c.copy(grass).lerp(lush, smoothstep(0.35, 0.65, fbm(x * 0.011 + 5, z * 0.011, 3)));
            c.lerp(dry, smoothstep(0.55, 0.72, fbm(x * 0.0035, z * 0.0035, 3)) * 0.8);
            const plot = fbm(x * 0.0016 - 40, z * 0.0016 + 12, 2);
            if (plot > 0.62)
                c.lerp(dirt, smoothstep(0.62, 0.66, plot) * 0.75);
            const slope = 1 - n[v * 3 + 1];
            c.lerp(rock, smoothstep(0.1, 0.28, slope));
            const dl = Math.hypot(x - LAKE.x, z - LAKE.z);
            if (dl < LAKE.radius + 60)
                c.lerp(shore, smoothstep(LAKE.radius + 60, LAKE.radius, dl));
            if (p.road[v])
                c.lerp(gravel, 0.7);
            // Snow lies on high ground and in the cold country round the lake, thinner on steep rock.
            const s = this.region.snow(x, z, y) * (1 - smoothstep(0.25, 0.5, slope) * 0.6);
            c.lerp(snow, s * 0.92);
            p.col[v * 3] = c.r;
            p.col[v * 3 + 1] = c.g;
            p.col[v * 3 + 2] = c.b;
            if ((v & 127) === 127 && performance.now() > this.deadline)
                yield;
        }
        p.geo.attributes.color.needsUpdate = true;
    }
}
