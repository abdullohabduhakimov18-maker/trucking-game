import * as THREE from 'three';
import { HALF_WIDTH } from '../core/config.js';
import { PaintedTexture, normalMapFromHeight, tileNoise } from '../core/gfx.js';
import { groundHeightFor } from '../core/ground.js';
import { fbm, ridged, smoothstep } from '../core/noise.js';
import { HIGHWAY, LOCAL_EDGE } from '../core/road.js';
const SIZE = 3000;
const CELLS = 200;
const STEP = SIZE / CELLS;
const VERTS = (CELLS + 1) ** 2;
const ROWS_PER_FRAME = 6;
const FAR_LEVEL = -1.5;
/** One double-buffered terrain patch. */
class Patch {
    constructor(material, index) {
        this.pos = new Float32Array(VERTS * 3);
        this.col = new Float32Array(VERTS * 3);
        this.uv = new Float32Array(VERTS * 2);
        this.paved = new Uint8Array(VERTS);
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
 * Rolling farmland around the highway. The heightfield is a world-space grid recentred on the
 * truck; each vertex finds its nearest point on the road so verges stay level with the
 * carriageway while hills rise further out. Rebuilds are spread over several frames and
 * swapped in when complete, so they never cause a hitch.
 */
export class Terrain {
    constructor(scene) {
        this.active = 0;
        this.job = null;
        this.centre = { x: Number.NaN, z: Number.NaN };
        this.dirty = true;
        const detail = new PaintedTexture(256, 256, (ctx, w, h) => {
            const img = ctx.createImageData(w, h);
            for (let y = 0; y < h; y++)
                for (let x = 0; x < w; x++) {
                    const n = tileNoise(x, y, w, 10) * 0.6 + tileNoise(x, y, w, 40) * 0.4;
                    const v = 200 + (n - 0.5) * 120 + (Math.random() - 0.5) * 40;
                    const i = (y * w + x) * 4;
                    img.data[i] = v;
                    img.data[i + 1] = v;
                    img.data[i + 2] = v * 0.92;
                    img.data[i + 3] = 255;
                }
            ctx.putImageData(img, 0, 0);
        }).texture;
        detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
        const normal = normalMapFromHeight(256, 3, (u, v) => tileNoise(u, v, 256, 32));
        const material = new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, normalMap: normal, roughness: 0.97 });
        const idx = [];
        for (let j = 0; j < CELLS; j++)
            for (let i = 0; i < CELLS; i++) {
                const a = j * (CELLS + 1) + i, b = a + CELLS + 1;
                idx.push(a, b, a + 1, a + 1, b, b + 1);
            }
        const index = new THREE.BufferAttribute(new Uint32Array(idx), 1);
        this.patches = [new Patch(material, index), new Patch(material, index)];
        scene.add(this.patches[0].mesh, this.patches[1].mesh);
        this.far = new THREE.Mesh(new THREE.CircleGeometry(9000, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x55703a, roughness: 1 }));
        this.far.position.y = FAR_LEVEL - 0.4;
        scene.add(this.far);
        this.mountains = Terrain.buildMountains();
        scene.add(this.mountains);
    }
    /** Call when levelled sites change (a new depot). */
    invalidate() { this.dirty = true; }
    /** Recentres the terrain on (x, z) when the truck has moved far enough, using `index` to find roads. */
    update(x, z, index, camera) {
        this.far.position.set(x, FAR_LEVEL - 0.4, z);
        this.mountains.position.set(camera.position.x, 0, camera.position.z);
        const moved = Math.hypot(x - this.centre.x, z - this.centre.z);
        if (!this.job && (this.dirty || !(moved < 420))) {
            this.dirty = false;
            this.centre = { x, z };
            this.job = this.rebuild(this.patches[1 - this.active], index, x, z);
        }
        if (this.job) {
            const first = !this.patches[this.active].mesh.visible;
            // On the very first build, finish immediately so the world never appears empty.
            do {
                if (this.job.next().done) {
                    this.job = null;
                    break;
                }
            } while (first);
        }
    }
    *rebuild(p, index, cx, cz) {
        const x0 = cx - SIZE / 2, z0 = cz - SIZE / 2;
        for (let j = 0; j <= CELLS; j++) {
            for (let i = 0; i <= CELLS; i++) {
                const v = j * (CELLS + 1) + i;
                const x = x0 + i * STEP, z = z0 + j * STEP;
                const near = index.nearest(x, z, 420);
                let h;
                if (near) {
                    h = groundHeightFor(near.road, near.t, near.l, x, z);
                    p.paved[v] = near.distance < (near.road.kind === 'highway' ? HALF_WIDTH + 4 : LOCAL_EDGE + 2.5) ? 1 : 0;
                }
                else {
                    h = groundHeightFor(HIGHWAY, 0, 1000, x, z);
                    p.paved[v] = 0;
                }
                const edge = smoothstep(SIZE * 0.34, SIZE * 0.5, Math.max(Math.abs(x - cx), Math.abs(z - cz)));
                h = h + (FAR_LEVEL - h) * edge;
                p.pos[v * 3] = x;
                p.pos[v * 3 + 1] = h;
                p.pos[v * 3 + 2] = z;
                p.uv[v * 2] = x / 7;
                p.uv[v * 2 + 1] = z / 7;
            }
            if (j % ROWS_PER_FRAME === 0)
                yield;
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
    }
    *colourise(p) {
        const n = p.geo.attributes.normal.array;
        const c = new THREE.Color();
        const grass = new THREE.Color(0x5d7a35), lush = new THREE.Color(0x46652a), dry = new THREE.Color(0x9a9450);
        const dirt = new THREE.Color(0x7d6a4f), rock = new THREE.Color(0x7c7a72), gravel = new THREE.Color(0x8a8172);
        for (let v = 0; v < VERTS; v++) {
            const x = p.pos[v * 3], z = p.pos[v * 3 + 2], y = p.pos[v * 3 + 1];
            const field = fbm(x * 0.0035, z * 0.0035, 3);
            c.copy(grass).lerp(lush, smoothstep(0.35, 0.65, fbm(x * 0.011 + 5, z * 0.011, 3)));
            c.lerp(dry, smoothstep(0.55, 0.72, field) * 0.8);
            // Ploughed fields in a few patches.
            const plot = fbm(x * 0.0016 - 40, z * 0.0016 + 12, 2);
            if (plot > 0.62)
                c.lerp(dirt, smoothstep(0.62, 0.66, plot) * 0.75);
            const slope = 1 - n[v * 3 + 1];
            c.lerp(rock, smoothstep(0.12, 0.3, slope));
            if (p.paved[v])
                c.lerp(gravel, 0.7);
            if (y > 55)
                c.lerp(new THREE.Color(0x6f7160), smoothstep(55, 90, y) * 0.5);
            p.col[v * 3] = c.r;
            p.col[v * 3 + 1] = c.g;
            p.col[v * 3 + 2] = c.b;
            if (v % ((CELLS + 1) * ROWS_PER_FRAME * 2) === 0)
                yield;
        }
        p.geo.attributes.color.needsUpdate = true;
    }
    /** A ring of distant mountains with forested foothills, rocky slopes and snowy peaks. */
    static buildMountains() {
        const segs = 320, rings = [3200, 3600, 4100, 4700, 5400, 6200, 7000];
        const pos = [], col = [], idx = [];
        const c = new THREE.Color();
        const forest = new THREE.Color(0x3c5a35), rockC = new THREE.Color(0x77756f), snow = new THREE.Color(0xf4f6f8);
        rings.forEach((r, ri) => {
            for (let s = 0; s <= segs; s++) {
                const a = (s / segs) * Math.PI * 2;
                const dx = Math.cos(a), dz = Math.sin(a);
                const ridge = ridged(dx * 2.4 + 9, dz * 2.4 - 3 + r / 2500, 5);
                const mass = fbm(dx * 1.3 + 4, dz * 1.3 + 1, 3);
                const rise = smoothstep(0, 3, ri);
                const h = rise * (ridge * 900 + mass * 500 - 120) * (ri === rings.length - 1 ? 0.6 : 1);
                pos.push(dx * r, Math.max(-20, h), dz * r);
                c.copy(forest).lerp(rockC, smoothstep(220, 480, h)).lerp(snow, smoothstep(650, 820, h));
                col.push(c.r, c.g, c.b);
            }
        });
        for (let ri = 0; ri < rings.length - 1; ri++)
            for (let s = 0; s < segs; s++) {
                const a = ri * (segs + 1) + s, b = a + segs + 1;
                idx.push(a, a + 1, b, a + 1, b + 1, b);
            }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true, side: THREE.DoubleSide }));
        mesh.frustumCulled = false;
        return mesh;
    }
}
