import * as THREE from 'three';
import { BARRIER_HALF, EDGE, HALF_WIDTH, LANE, MEDIAN } from '../core/config.js';
import { MAT, PaintedTexture, PartBuilder, normalMapFromHeight, registerWetSurface, signMaterial, standard, tileNoise, } from '../core/gfx.js';
import { smoothstep } from '../core/noise.js';
import { fbm } from '../core/noise.js';
import { JUNCTION_HALF, curvatureAt, junctionIndexNear, junctionT, laneCentre, placeOnRoad, roadFrame } from '../core/road.js';
const SEG_LEN = 4;
const SEGS = 25;
const CHUNK_LEN = SEG_LEN * SEGS;
const CHUNK_COUNT = 20;
const TEX_LEN = 24; // metres of road per repeat of the colour texture
const SKIRT = 3; // the road's embankment edge drops this far, hiding terrain seams
/** Jersey-profile concrete median barrier: [lateral offset, height]. */
const JERSEY = [
    [-BARRIER_HALF, 0], [-0.38, 0.08], [-0.17, 0.33], [-0.11, 0.81], [0.11, 0.81], [0.17, 0.33], [0.38, 0.08], [BARRIER_HALF, 0],
];
function paintAsphalt(ctx, w, h) {
    const px = (l) => ((l + HALF_WIDTH) / (2 * HALF_WIDTH)) * w;
    const perMetre = h / TEX_LEN;
    // Base asphalt with aggregate speckle.
    ctx.fillStyle = '#45474a';
    ctx.fillRect(0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const n = (fbm(x * 0.02, y * 0.02, 2) - 0.5) * 26 + (Math.random() - 0.5) * 22;
            img.data[i] += n;
            img.data[i + 1] += n;
            img.data[i + 2] += n * 0.95;
        }
    }
    ctx.putImageData(img, 0, 0);
    // Shoulders are a slightly lighter, older surface; the median is concrete.
    ctx.fillStyle = 'rgba(150,145,135,.16)';
    ctx.fillRect(px(-HALF_WIDTH), 0, px(-EDGE) - px(-HALF_WIDTH), h);
    ctx.fillRect(px(EDGE), 0, px(HALF_WIDTH) - px(EDGE), h);
    ctx.fillStyle = '#9d9a92';
    ctx.fillRect(px(-MEDIAN + 0.1), 0, px(MEDIAN - 0.1) - px(-MEDIAN + 0.1), h);
    for (const side of [-1, 1]) {
        // Polished wheel paths, oil drip line between them.
        for (let lane = 0; lane < 3; lane++) {
            const c = laneCentre(lane) * side;
            for (const o of [-0.95, 0.95]) {
                const g = ctx.createLinearGradient(px(c + o) - 22, 0, px(c + o) + 22, 0);
                g.addColorStop(0, 'rgba(0,0,0,0)');
                g.addColorStop(0.5, 'rgba(20,20,22,.22)');
                g.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = g;
                ctx.fillRect(px(c + o) - 22, 0, 44, h);
            }
            ctx.fillStyle = 'rgba(15,15,15,.12)';
            ctx.fillRect(px(c) - 6, 0, 12, h);
        }
        // Sealed cracks and patches.
        ctx.strokeStyle = 'rgba(18,18,18,.55)';
        ctx.lineWidth = 2;
        for (let k = 0; k < 7; k++) {
            let x = px(side * (MEDIAN + Math.random() * 3 * LANE)), y = Math.random() * h;
            ctx.beginPath();
            ctx.moveTo(x, y);
            for (let s = 0; s < 8; s++) {
                x += (Math.random() - 0.5) * 30;
                y += Math.random() * 40;
                ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
        // Markings: yellow inner edge line, white outer edge line, 3 m dashes every 12 m.
        const line = (l, color, y0 = 0, len = h) => {
            ctx.fillStyle = color;
            for (let y = y0; y < y0 + len; y += 6)
                if (Math.random() > 0.03)
                    ctx.fillRect(px(l) - 4, y, 8, 6.5);
        };
        line(side * (MEDIAN + 0.25), 'rgba(226,190,70,.92)');
        line(side * EDGE, 'rgba(236,236,230,.92)');
        for (const l of [MEDIAN + LANE, MEDIAN + 2 * LANE])
            for (const start of [0, 12])
                line(side * l, 'rgba(236,236,230,.9)', start * perMetre, 3 * perMetre);
    }
}
/**
 * Streams the road surface, embankment skirts, median barrier, lamp posts, delineators and
 * curve chevrons in fixed-size chunks around the truck.
 */
export class RoadMesh {
    constructor(scene) {
        this.chunks = [];
        this.m = new THREE.Matrix4();
        this.dummy = new THREE.Object3D();
        const color = new PaintedTexture(1024, 2048, paintAsphalt).texture;
        color.wrapT = THREE.RepeatWrapping;
        color.wrapS = THREE.ClampToEdgeWrapping;
        const normal = normalMapFromHeight(256, 2.2, (u, v) => tileNoise(u, v, 256, 28) + Math.random() * 0.05);
        normal.repeat.set((2 * HALF_WIDTH) / 3, TEX_LEN / 3);
        const roadMat = registerWetSurface(new THREE.MeshStandardMaterial({ map: color, normalMap: normal, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.86 }));
        const skirtMat = new THREE.MeshStandardMaterial({ color: 0x6b6256, roughness: 1, side: THREE.DoubleSide });
        const barrierMat = new THREE.MeshStandardMaterial({
            color: 0xc9c5bc, roughness: 0.9, side: THREE.DoubleSide,
            normalMap: normalMapFromHeight(128, 1.2, (u, v) => tileNoise(u, v, 128, 20)),
        });
        const rows = SEGS + 1;
        const ribbonIndex = (cols) => {
            const idx = [];
            for (let i = 0; i < SEGS; i++)
                for (let s = 0; s < cols - 1; s++) {
                    const a = i * cols + s, b = a + cols;
                    idx.push(a, a + 1, b, a + 1, b + 1, b);
                }
            return idx;
        };
        const makeRibbon = (cols, mat, shadows, uv) => {
            const pos = new Float32Array(rows * cols * 3);
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            if (uv)
                g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
            g.setIndex(ribbonIndex(cols));
            const mesh = new THREE.Mesh(g, mat);
            [mesh.castShadow, mesh.receiveShadow] = shadows;
            scene.add(mesh);
            return { g, pos };
        };
        for (let c = 0; c < CHUNK_COUNT; c++) {
            const uv = new Float32Array(rows * 2 * 2);
            const road = makeRibbon(2, roadMat, [false, true], uv);
            const left = makeRibbon(2, skirtMat, [false, true]);
            const right = makeRibbon(2, skirtMat, [false, true]);
            const barrier = makeRibbon(JERSEY.length, barrierMat, [true, true]);
            this.chunks.push({ index: Number.NaN, geos: [road.g, left.g, right.g, barrier.g], arrays: [road.pos, left.pos, right.pos, barrier.pos], uv });
        }
        // Lamp posts in the median: one merged pole with twin arms, plus emissive heads.
        const pole = new PartBuilder()
            .cylinder(0.1, 0.17, 11, MAT.galvanised, { y: 5.5 }, 10)
            .box(0.12, 0.12, 2.9, MAT.galvanised, { x: 0, y: 10.85, z: 0, ry: Math.PI / 2 })
            .box(0.5, 0.16, 0.28, MAT.galvanised, { x: -1.5, y: 10.82 }, 0.05)
            .box(0.5, 0.16, 0.28, MAT.galvanised, { x: 1.5, y: 10.82 }, 0.05)
            .build();
        const head = new PartBuilder().box(0.42, 0.04, 0.22, MAT.headLight, { x: -1.5, y: 10.73 }).box(0.42, 0.04, 0.22, MAT.headLight, { x: 1.5, y: 10.73 }).build();
        this.lamps = [...pole.children, ...head.children].map((m) => {
            const mesh = m;
            const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, CHUNK_COUNT * 2);
            inst.castShadow = true;
            inst.frustumCulled = false;
            scene.add(inst);
            return inst;
        });
        // White delineator posts with reflectors along the hard shoulder, every 50 m.
        const post = new PartBuilder()
            .box(0.12, 1.1, 0.12, standard(0xf2f2ee, 0.6), { y: 0.55 }, 0.03)
            .build().children[0];
        this.posts = new THREE.InstancedMesh(post.geometry, post.material, CHUNK_COUNT * 4);
        this.posts.frustumCulled = false;
        this.posts.castShadow = true;
        scene.add(this.posts);
        // Chevron boards on the outside of tight bends.
        const chev = new PaintedTexture(128, 160, (ctx, w, h) => {
            ctx.fillStyle = '#ffcc00';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#111';
            ctx.beginPath();
            ctx.moveTo(30, 20);
            ctx.lineTo(70, 20);
            ctx.lineTo(106, 80);
            ctx.lineTo(70, 140);
            ctx.lineTo(30, 140);
            ctx.lineTo(66, 80);
            ctx.closePath();
            ctx.fill();
        });
        const board = new PartBuilder()
            .add(new THREE.PlaneGeometry(0.9, 1.15), signMaterial(chev.texture), { y: 1.75 })
            .build().children[0];
        const chevGeo = board.geometry.clone();
        const postGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.4, 6).translate(0, 0.7, 0.03);
        this.chevrons = new THREE.InstancedMesh(chevGeo, board.material, CHUNK_COUNT * 6);
        const chevPosts = new THREE.InstancedMesh(postGeo, MAT.pole, CHUNK_COUNT * 6);
        this.chevrons.frustumCulled = chevPosts.frustumCulled = false;
        this.chevrons.castShadow = true;
        this.chevronPosts = chevPosts;
        scene.add(this.chevrons, chevPosts);
    }
    setInstance(mesh, i, t, l, yaw = 0, visible = true, mirror = false) {
        if (visible)
            placeOnRoad(this.dummy, t, l, 0, yaw);
        else
            this.dummy.position.set(0, -1000, 0);
        this.dummy.scale.set(visible ? (mirror ? -1 : 1) : 0, visible ? 1 : 0, visible ? 1 : 0);
        this.dummy.updateMatrix();
        this.m.copy(this.dummy.matrix);
        mesh.setMatrixAt(i, this.m);
        mesh.instanceMatrix.needsUpdate = true;
    }
    build(chunk, slot, index) {
        chunk.index = index;
        const t0 = index * CHUNK_LEN;
        const [road, left, right, barrier] = chunk.arrays;
        for (let i = 0; i <= SEGS; i++) {
            const t = t0 + i * SEG_LEN;
            const f = roadFrame(t);
            const at = (l, y, out, k) => out.set([f.x + l * f.rightX, f.y + y, f.z + l * f.rightZ], k * 3);
            at(-HALF_WIDTH, 0.02, road, i * 2);
            at(HALF_WIDTH, 0.02, road, i * 2 + 1);
            chunk.uv.set([0, t / TEX_LEN, 1, t / TEX_LEN], i * 4);
            at(-HALF_WIDTH - 0.6, -SKIRT, left, i * 2);
            at(-HALF_WIDTH, 0.02, left, i * 2 + 1);
            at(HALF_WIDTH, 0.02, right, i * 2);
            at(HALF_WIDTH + 0.6, -SKIRT, right, i * 2 + 1);
            // The barrier ramps down to nothing across each junction, leaving a gap for turning traffic.
            const gap = smoothstep(JUNCTION_HALF - 3, JUNCTION_HALF + 8, Math.abs(t - junctionT(junctionIndexNear(t))));
            JERSEY.forEach(([l, y], s) => at(l * (0.3 + 0.7 * gap), y * gap - 0.05 * (1 - gap), barrier, i * JERSEY.length + s));
        }
        for (const g of chunk.geos) {
            g.attributes.position.needsUpdate = true;
            if (g.attributes.uv)
                g.attributes.uv.needsUpdate = true;
            if (g.attributes.uv) {
                const n = new Float32Array(g.attributes.position.count * 3);
                for (let i = 0; i < g.attributes.position.count; i++)
                    n[i * 3 + 1] = 1;
                g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
            }
            else
                g.computeVertexNormals();
            g.computeBoundingSphere();
        }
        for (let k = 0; k < 2; k++) {
            const t = t0 + 25 + k * 50;
            const clear = Math.abs(t - junctionT(junctionIndexNear(t))) > JUNCTION_HALF + 6;
            for (const lamp of this.lamps)
                this.setInstance(lamp, slot * 2 + k, t, 0, 0, clear);
        }
        for (let k = 0; k < 2; k++) {
            this.setInstance(this.posts, slot * 4 + k * 2, t0 + k * 50, HALF_WIDTH + 0.4);
            this.setInstance(this.posts, slot * 4 + k * 2 + 1, t0 + k * 50 + 25, -HALF_WIDTH - 0.4, Math.PI);
        }
        // Chevrons only where the bend is tight, on its outside edge.
        for (let k = 0; k < 6; k++) {
            const t = t0 + k * (CHUNK_LEN / 6);
            const curv = curvatureAt(t);
            const show = Math.abs(curv) > 1 / 520;
            // Outside of a left bend is the right verge; outside of a right bend is the median.
            const lat = curv > 0 ? HALF_WIDTH + 1.4 : 0;
            this.setInstance(this.chevrons, slot * 6 + k, t, lat, 0, show, curv > 0);
            this.setInstance(this.chevronPosts, slot * 6 + k, t, lat, 0, show && curv > 0);
        }
    }
    update(t) {
        const first = Math.floor((t - 180) / CHUNK_LEN);
        const wanted = new Set();
        for (let i = 0; i < CHUNK_COUNT; i++)
            wanted.add(first + i);
        const free = [];
        this.chunks.forEach((c, i) => { if (wanted.has(c.index))
            wanted.delete(c.index);
        else
            free.push(i); });
        for (const index of wanted) {
            const slot = free.pop();
            if (slot !== undefined)
                this.build(this.chunks[slot], slot, index);
        }
    }
}
/** A flat paved ribbon that follows the road between two distances and lateral offsets. */
export function pavedArea(t0, t1, l0, l1, material) {
    const rows = Math.max(2, Math.ceil((t1 - t0) / 4) + 1);
    const pos = new Float32Array(rows * 2 * 3);
    const uv = new Float32Array(rows * 2 * 2);
    const nrm = new Float32Array(rows * 2 * 3);
    const idx = [];
    for (let i = 0; i < rows; i++) {
        const t = t0 + ((t1 - t0) * i) / (rows - 1);
        const f = roadFrame(t);
        for (let s = 0; s < 2; s++) {
            const l = s ? l1 : l0;
            pos.set([f.x + l * f.rightX, f.y + 0.03, f.z + l * f.rightZ], (i * 2 + s) * 3);
            uv.set([l / 6, t / 6], (i * 2 + s) * 2);
            nrm[(i * 2 + s) * 3 + 1] = 1;
        }
        if (i < rows - 1) {
            const a = i * 2;
            idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.receiveShadow = true;
    return mesh;
}
