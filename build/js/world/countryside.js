import * as THREE from 'three';
import { CITY_HALF } from '../core/city.js';
import { FONT, MAT, PaintedTexture, PartBuilder, normalMapFromHeight, paintSignPanel, registerWetSurface, signMaterial, standard, tileNoise, } from '../core/gfx.js';
import { fbm, smoothstep } from '../core/noise.js';
import { LAKE, RIVERS, ROAD_HALF_WIDTH, ROAD_LANE, waterLevel } from '../core/region.js';
import { buildDepot } from './depots.js';
import { speedSignMaterial } from './signs.js';
import { aspenGeometry, broadleafGeometry, bushGeometry, pineGeometry } from './vegetation.js';
import { MOBILE } from '../core/config.js';
const TEX_LEN = 12;
function roadTexture() {
    const tex = new PaintedTexture(256, 256, (ctx, w, h) => {
        const img = ctx.createImageData(w, h);
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
                const n = (fbm(x * 0.03, y * 0.015, 3) - 0.5) * 26 + (Math.random() - 0.5) * 22;
                const i = (y * w + x) * 4;
                img.data[i] = 74 + n;
                img.data[i + 1] = 75 + n;
                img.data[i + 2] = 78 + n;
                img.data[i + 3] = 255;
            }
        ctx.putImageData(img, 0, 0);
        const px = (l) => ((l + ROAD_HALF_WIDTH) / (2 * ROAD_HALF_WIDTH)) * w;
        ctx.fillStyle = 'rgba(150,140,120,.22)';
        ctx.fillRect(0, 0, px(-ROAD_LANE), h);
        ctx.fillRect(px(ROAD_LANE), 0, w - px(ROAD_LANE), h);
        for (const c of [-ROAD_LANE / 2, ROAD_LANE / 2])
            for (const o of [-0.9, 0.9]) {
                const g = ctx.createLinearGradient(px(c + o) - 8, 0, px(c + o) + 8, 0);
                g.addColorStop(0, 'rgba(0,0,0,0)');
                g.addColorStop(0.5, 'rgba(10,10,10,.22)');
                g.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = g;
                ctx.fillRect(px(c + o) - 8, 0, 16, h);
            }
        ctx.fillStyle = 'rgba(236,236,230,.92)';
        ctx.fillRect(px(-ROAD_LANE) - 2, 0, 4, h);
        ctx.fillRect(px(ROAD_LANE) - 2, 0, 4, h);
        ctx.fillRect(px(0) - 2, 0, 4, h * 0.4);
    });
    tex.texture.wrapT = THREE.RepeatWrapping;
    return tex.texture;
}
function iceTexture(scale, plowed) {
    const tex = new PaintedTexture(512, 512, (ctx, w, h) => {
        const img = ctx.createImageData(w, h);
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
                const drift = plowed ? 0 : Math.max(0, fbm(x * 0.012, y * 0.012, 4) - 0.5) * 2;
                const n = tileNoise(x, y, w, 6);
                const i = (y * w + x) * 4;
                const base = plowed ? [170, 196, 214] : [150, 186, 210];
                img.data[i] = base[0] + n * 30 + drift * 80;
                img.data[i + 1] = base[1] + n * 25 + drift * 55;
                img.data[i + 2] = base[2] + n * 20 + drift * 40;
                img.data[i + 3] = 255;
            }
        ctx.putImageData(img, 0, 0);
        // Pressure cracks.
        ctx.strokeStyle = 'rgba(255,255,255,.55)';
        ctx.lineWidth = 1.5;
        for (let k = 0; k < (plowed ? 8 : 18); k++) {
            let x = Math.random() * w, y = Math.random() * h;
            ctx.beginPath();
            ctx.moveTo(x, y);
            for (let s = 0; s < 10; s++) {
                x += (Math.random() - 0.5) * 70;
                y += (Math.random() - 0.5) * 70;
                ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
        if (plowed) {
            ctx.fillStyle = 'rgba(255,255,255,.35)';
            for (const x of [w * 0.28, w * 0.72])
                ctx.fillRect(x - 10, 0, 20, h);
        }
    });
    tex.texture.wrapS = tex.texture.wrapT = THREE.RepeatWrapping;
    tex.texture.repeat.set(scale, scale);
    return tex.texture;
}
/** A ribbon following a country road between two distances, cross-section points [l, dy]. */
function ribbon(road, t0, t1, section, uvMode = 'road') {
    const rows = Math.max(2, Math.ceil((t1 - t0) / 4) + 1);
    const cols = section.length;
    const pos = new Float32Array(rows * cols * 3), uv = new Float32Array(rows * cols * 2);
    const idx = [];
    for (let i = 0; i < rows; i++) {
        const t = t0 + ((t1 - t0) * i) / (rows - 1);
        const p = road.at(t);
        const rx = Math.cos(p.heading), rz = -Math.sin(p.heading);
        section.forEach(([l, dy], c) => {
            const k = i * cols + c;
            const x = p.x + rx * l, z = p.z + rz * l;
            pos.set([x, p.y + dy, z], k * 3);
            uv.set(uvMode === 'world' ? [x / 20, z / 20] : [c / (cols - 1), t / TEX_LEN], k * 2);
        });
        if (i < rows - 1)
            for (let c = 0; c < cols - 1; c++) {
                const a = i * cols + c, b = a + cols;
                idx.push(a, a + 1, b, a + 1, b + 1, b);
            }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
}
function textSign(lines, fill, ink, w = 512, h = 256) {
    const tex = new PaintedTexture(w, h, (ctx) => {
        if (fill === 'green')
            paintSignPanel(ctx, w, h, 8);
        else {
            ctx.fillStyle = fill;
            ctx.fillRect(0, 0, w, h);
            ctx.strokeStyle = ink;
            ctx.lineWidth = 10;
            ctx.strokeRect(12, 12, w - 24, h - 24);
        }
        ctx.fillStyle = fill === 'green' ? '#fff' : ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const size = lines.length > 1 ? 50 : 76;
        lines.forEach((line, i) => { ctx.font = FONT(900, size); ctx.fillText(line, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.25); });
    });
    return signMaterial(tex.texture);
}
export class Countryside {
    constructor(scene, region, nightMaterials) {
        this.region = region;
        this.group = new THREE.Group();
        this.trees = [];
        this.m = new THREE.Matrix4();
        this.q = new THREE.Quaternion();
        this.s = new THREE.Vector3();
        this.p = new THREE.Vector3();
        this.c = new THREE.Color();
        this.up = new THREE.Vector3(0, 1, 0);
        const asphalt = registerWetSurface(new THREE.MeshStandardMaterial({ map: roadTexture(), normalMap: normalMapFromHeight(128, 2, (u, v) => tileNoise(u, v, 128, 24)), roughness: 0.86 }));
        const plowed = new THREE.MeshStandardMaterial({ map: iceTexture(1, true), roughness: 0.22, metalness: 0.05 });
        const skirt = new THREE.MeshStandardMaterial({ color: 0x6b6256, roughness: 1, side: THREE.DoubleSide });
        const bank = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.9 });
        const W = ROAD_HALF_WIDTH;
        const furniture = new PartBuilder();
        const white = standard(0xf2f2ee, 0.6), orange = standard(0xf26b1d, 0.5);
        for (const road of region.roads) {
            const ice = road.findSection('ice');
            const start = road.exit ? 9 : 0;
            const spans = ice ? [[start, ice.from, false], [ice.from, ice.to, true], [ice.to, road.length, false]] : [[start, road.length, false]];
            for (const [a, b, onIce] of spans) {
                if (b - a < 4)
                    continue;
                const surface = new THREE.Mesh(ribbon(road, a, b, [[-W, 0.05], [W, 0.05]]), onIce ? plowed : asphalt);
                surface.receiveShadow = true;
                this.group.add(surface);
                if (onIce) {
                    // Ploughed snow banks either side of the ice road.
                    for (const sgn of [-1, 1])
                        this.group.add(new THREE.Mesh(ribbon(road, a, b, [[sgn * (W + 0.2), 0.02], [sgn * (W + 1.1), 0.75], [sgn * (W + 2.2), 0.02]].sort((p, q) => p[0] - q[0])), bank));
                }
                else {
                    const sk = new THREE.Mesh(ribbon(road, a, b, [[-W - 1.2, -2.5], [-W, 0.05], [W, 0.05], [W + 1.2, -2.5]]), skirt);
                    sk.visible = !road.bridges.some((br) => br.from <= a && br.to >= b);
                    sk.position.y = -0.02;
                    this.group.add(sk);
                }
            }
            // Marker posts: white delineators, orange snow poles in the cold, flags on the ice.
            for (let t = 30; t < road.length - 30; t += 50) {
                const p = road.at(t);
                const sec = road.section(t);
                if (sec && (sec.kind === 'town' || sec.kind === 'village'))
                    continue;
                const cold = region.snow(p.x, p.z, p.y) > 0.3 || sec?.kind === 'ice';
                for (const sgn of [-1, 1]) {
                    const rx = Math.cos(p.heading) * sgn * (W + (sec?.kind === 'ice' ? 2.6 : 0.6)), rz = -Math.sin(p.heading) * sgn * (W + (sec?.kind === 'ice' ? 2.6 : 0.6));
                    if (cold)
                        furniture.cylinder(0.04, 0.04, 2.2, orange, { x: p.x + rx, y: p.y + 1.1, z: p.z + rz }, 6);
                    else
                        furniture.box(0.12, 1.0, 0.12, white, { x: p.x + rx, y: p.y + 0.5, z: p.z + rz, ry: p.heading }, 0.03);
                }
            }
            // Speed-limit signs at the start of each section.
            for (const sec of road.sections) {
                const p = road.at(sec.from + 5);
                const rx = Math.cos(p.heading), rz = -Math.sin(p.heading);
                const at = { x: p.x + rx * (W + 1.5), y: p.y, z: p.z + rz * (W + 1.5) };
                furniture.cylinder(0.05, 0.05, 2.6, MAT.galvanised, { x: at.x, y: at.y + 1.3, z: at.z }, 8);
                const face = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.0), speedSignMaterial(road.limit(sec.from + 5)));
                face.position.set(at.x, at.y + 2.75, at.z);
                face.rotation.y = p.heading;
                face.translateZ(0.06);
                this.group.add(face);
                if (sec.name)
                    this.placeSign([sec.name], sec.kind === 'ice' ? '#ffcc00' : '#f4f4f0', '#111', road, sec.from + 14, W + 2.5, 3.2, 1.6);
            }
        }
        // Direction signs: leaving town, and before every junction, one panel per road leaving it.
        for (const road of region.roads) {
            if (road.exit)
                this.placeSign([road.name, road.towards, `${(road.length / 1609.344).toFixed(0)} mi to junction`].slice(0, road.to.startsWith('j') ? 3 : 2), 'green', '', road, 60, W + 3, 5.2, 2.4);
            if (road.to.startsWith('j')) {
                const leaving = region.roads.filter((r) => r.from === road.to);
                leaving.forEach((r, k) => this.placeSign([`${r.name} →`, r.towards], 'green', '', road, road.length - 260 - k * 70, W + 3, 5.2, 2.2));
            }
            if (road.from.startsWith('j') && region.depots.some((d) => d.id === road.id)) {
                this.placeSign([road.towards, `${(road.length / 1609.344).toFixed(1)} mi`], 'green', '', road, 40, W + 3, 4.4, 2.0);
            }
        }
        // "Welcome to ..." at every state line.
        for (const sl of region.stateLines) {
            if (sl.t < 0 || sl.t > sl.road.length)
                continue;
            this.placeSign(['WELCOME TO', sl.state.toUpperCase()], sl.state === 'Colorado' ? '#1b4d8c' : '#1d5f3a', '', sl.road, sl.t, sl.dir > 0 ? W + 3 : -(W + 3), 4.6, 2.0, sl.dir < 0);
        }
        this.buildBridges(furniture);
        this.buildRivers();
        this.buildStations(furniture);
        this.group.add(furniture.build(true, false));
        // The frozen lake.
        const lake = new THREE.Mesh(new THREE.CircleGeometry(LAKE.radius + 6, 96).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({
            map: iceTexture(14, false), roughness: 0.12, metalness: 0.08, envMapIntensity: 1.4,
        }));
        lake.position.set(LAKE.x, LAKE.level - 0.02, LAKE.z);
        lake.receiveShadow = true;
        this.group.add(lake);
        this.buildSettlements(nightMaterials);
        for (const d of region.depots)
            this.group.add(buildDepot(d, false));
        // Woods: spruce and fir on the cold high ground, cottonwoods in the valleys, aspen groves
        // between, and undergrowth close by. Each species keeps a pool of instances around the camera.
        const scale = MOBILE ? 0.5 : 1;
        const species = [
            ['spruce', pineGeometry(false), 1200, 1500], ['fir', pineGeometry(true), 700, 1500], ['broadleaf', broadleafGeometry(), 700, 1300],
            ['aspen', aspenGeometry(), 650, 1100], ['bush', bushGeometry(), 900, 500],
        ];
        for (const [kind, geo, count, reach] of species) {
            const n = Math.round(count * scale);
            const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), n);
            // Thousands of instances: casting shadows would draw them all a second time every frame.
            mesh.castShadow = false;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;
            this.group.add(mesh);
            this.trees.push({ mesh, x: new Float32Array(n).fill(1e9), z: new Float32Array(n).fill(1e9), kind, reach });
        }
        scene.add(this.group);
    }
    /** A sign board on two posts beside a road, facing traffic travelling along it. */
    placeSign(lines, fill, ink, road, t, l, w, h, reverse = false) {
        const p = road.at(t);
        const rx = Math.cos(p.heading), rz = -Math.sin(p.heading);
        const x = p.x + rx * l, z = p.z + rz * l;
        const posts = new PartBuilder();
        for (const o of [-w / 2 + 0.2, w / 2 - 0.2])
            posts.cylinder(0.07, 0.07, 2.2 + h, MAT.galvanised, { x: x + rx * o, y: p.y + (2.2 + h) / 2, z: z + rz * o }, 8);
        this.group.add(posts.build());
        const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), textSign(lines, fill, ink));
        face.position.set(x, p.y + 1.6 + h / 2, z);
        face.rotation.y = p.heading + (reverse ? Math.PI : 0);
        face.translateZ(0.08);
        this.group.add(face);
    }
    /**
     * Bridges: a concrete deck with Jersey barriers each side, carried on twin columns and cap beams
     * down to the valley floor every 30 m; longer crossings get a steel truss on the outside.
     */
    buildBridges(furniture) {
        const W = ROAD_HALF_WIDTH;
        const concrete = new THREE.MeshStandardMaterial({ color: 0xb8b4ab, roughness: 0.85, side: THREE.DoubleSide });
        const steel = standard(0x3f6b8a, 0.5, 0.6);
        for (const road of this.region.roads) {
            for (const br of road.bridges) {
                const a = br.from, b = br.to;
                this.group.add(new THREE.Mesh(ribbon(road, a, b, [[-W - 0.6, 0.0], [-W - 0.6, -1.5], [W + 0.6, -1.5], [W + 0.6, 0.0]]), concrete));
                for (const s of [-1, 1]) {
                    this.group.add(new THREE.Mesh(ribbon(road, a, b, s < 0
                        ? [[-W - 0.6, 0.0], [-W - 0.6, 1.0], [-W - 0.2, 1.0], [-W + 0.05, 0.25], [-W + 0.05, 0.04]]
                        : [[W - 0.05, 0.04], [W - 0.05, 0.25], [W + 0.2, 1.0], [W + 0.6, 1.0], [W + 0.6, 0.0]]), concrete));
                }
                for (let t = a + 15; t < b - 10; t += 30) {
                    const p = road.at(t);
                    const g = this.region.ground(p.x, p.z);
                    const h = p.y - 1.5 - g;
                    if (h < 1)
                        continue;
                    const rx = Math.cos(p.heading), rz = -Math.sin(p.heading);
                    for (const s of [-1, 1])
                        furniture.box(1.3, h + 2, 1.3, concrete, { x: p.x + rx * s * W * 0.55, y: g + h / 2 - 1, z: p.z + rz * s * W * 0.55, ry: p.heading });
                    furniture.box(W * 2 + 1.4, 1.0, 1.6, concrete, { x: p.x, y: p.y - 2.0, z: p.z, ry: p.heading });
                }
                if (b - a > 140) {
                    // Through truss: top chords and diagonals each side.
                    for (const s of [-1, 1]) {
                        for (let t = a + 6; t < b - 6; t += 8) {
                            const p = road.at(t), q = road.at(t + 8);
                            const ox = Math.cos(p.heading) * s * (W + 0.9), oz = -Math.sin(p.heading) * s * (W + 0.9);
                            const mx = (p.x + q.x) / 2 + ox, mz = (p.z + q.z) / 2 + oz;
                            furniture.box(0.35, 0.35, 8.2, steel, { x: mx, y: (p.y + q.y) / 2 + 6.5, z: mz, ry: p.heading });
                            furniture.box(0.3, 7.5, 0.3, steel, { x: p.x + ox, y: p.y + 3.2, z: p.z + oz });
                            furniture.box(0.22, 9.6, 0.22, steel, { x: mx, y: (p.y + q.y) / 2 + 3.2, z: mz, ry: p.heading, rx: ((t / 8) % 2 < 1 ? 1 : -1) * 0.82 });
                        }
                    }
                }
            }
        }
    }
    /** Rivers and creeks: open water down in their valleys, following the course every 10 m. */
    buildRivers() {
        const water = new THREE.MeshStandardMaterial({ color: 0x2e5868, roughness: 0.06, metalness: 0.3, envMapIntensity: 1.5 });
        for (const r of RIVERS) {
            const pts = [];
            for (let i = 0; i < r.points.length - 1; i++) {
                const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
                const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 10));
                for (let k = 0; k < n; k++)
                    pts.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
            }
            pts.push(r.points[r.points.length - 1]);
            const pos = [], idx = [];
            pts.forEach(([x, z], i) => {
                const [nx, nz] = pts[Math.min(pts.length - 1, i + 1)], [px, pz] = pts[Math.max(0, i - 1)];
                const dx = nx - px, dz = nz - pz, len = Math.hypot(dx, dz) || 1;
                const ox = (-dz / len) * r.water, oz = (dx / len) * r.water;
                const fade = smoothstep(CITY_HALF + 20, CITY_HALF + 260, Math.max(Math.abs(x), Math.abs(z)));
                const y = waterLevel(r, x, z) * fade - 0.3;
                pos.push(x - ox, y, z - oz, x + ox, y, z + oz);
                if (i < pts.length - 1) {
                    const k = i * 2;
                    idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
                }
            });
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
            g.setIndex(idx);
            g.computeVertexNormals();
            const m = new THREE.Mesh(g, water);
            m.receiveShadow = true;
            this.group.add(m);
        }
    }
    /** Truck stops: concrete forecourt, pump islands under a lit canopy, a store and a tall price sign. */
    buildStations(furniture) {
        const slab = new THREE.MeshStandardMaterial({ color: 0xa9a59c, roughness: 0.9 });
        const canopy = standard(0xf2f2ee, 0.5), trim = standard(0xc8102e, 0.5), pump = standard(0xe9e9e4, 0.4);
        const store = standard(0xd9cdb4, 0.85);
        for (const st of this.region.stations) {
            const pad = new THREE.Mesh(new THREE.PlaneGeometry(st.pad.x1 - st.pad.x0, st.pad.z1 - st.pad.z0).rotateX(-Math.PI / 2), slab);
            pad.position.set((st.pad.x0 + st.pad.x1) / 2, st.y + 0.04, (st.pad.z0 + st.pad.z1) / 2);
            pad.receiveShadow = true;
            this.group.add(pad);
            const ry = st.heading;
            const fx = -Math.sin(ry), fz = -Math.cos(ry), rx = Math.cos(ry), rz = -Math.sin(ry);
            const mx = st.pumps[1].x, mz = st.pumps[1].z;
            furniture.box(16, 0.7, 40, canopy, { x: mx, y: st.y + 6.2, z: mz, ry }, 0.05);
            furniture.box(16.1, 0.35, 40.1, trim, { x: mx, y: st.y + 5.9, z: mz, ry });
            for (const k of [-16, 0, 16])
                for (const s of [-1, 1])
                    furniture.box(0.45, 5.9, 0.45, canopy, { x: mx + fx * k + rx * s * 6, y: st.y + 2.95, z: mz + fz * k + rz * s * 6, ry });
            for (const p of st.pumps) {
                furniture.box(1.4, 0.25, 7, standard(0xbdb8ad, 0.8), { x: p.x, y: st.y + 0.16, z: p.z, ry });
                for (const s of [-1.6, 1.6]) {
                    furniture.box(0.7, 1.9, 1.0, pump, { x: p.x + fx * s, y: st.y + 1.2, z: p.z + fz * s, ry }, 0.04);
                    furniture.box(0.72, 0.3, 1.02, trim, { x: p.x + fx * s, y: st.y + 1.95, z: p.z + fz * s, ry });
                }
            }
            const sx = st.x + rx * 22, sz = st.z + rz * 22;
            furniture.box(18, 5, 18, store, { x: sx, y: st.y + 2.5, z: sz }, 0.05);
            furniture.box(18.4, 0.5, 18.4, trim, { x: sx, y: st.y + 5.1, z: sz });
            // Price sign on a tall pole, readable from the road.
            const px = st.x - rx * 22 + fx * 30, pz = st.z - rz * 22 + fz * 30;
            furniture.cylinder(0.25, 0.3, 12, MAT.galvanised, { x: px, y: st.y + 6, z: pz }, 10);
            const face = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 3.6), textSign([st.name.split(' ')[0].toUpperCase(), 'DIESEL', `$${st.price.toFixed(2)}`], '#c8102e', '#fff', 512, 400));
            face.position.set(px, st.y + 12.5, pz);
            face.rotation.y = ry;
            face.translateZ(0.3);
            this.group.add(face);
            const back = face.clone();
            back.rotation.y = ry + Math.PI;
            back.position.set(px, st.y + 12.5, pz);
            back.translateZ(0.3);
            this.group.add(back);
        }
    }
    buildSettlements(nightMaterials) {
        const region = this.region;
        const b = new PartBuilder();
        const roofTile = standard(0x8a3b2a, 0.8), roofMetal = standard(0x6d747b, 0.5, 0.5);
        const walls = [0xe9dcc3, 0xd8c7a6, 0xf2efe6, 0xc9b28a, 0xb7c4c9].map((c) => standard(c, 0.85));
        const glass = MAT.glass;
        const shop = new PaintedTexture(512, 192, (ctx, _w, h) => {
            const colours = ['#b5302a', '#1f5fa8', '#2d7a3e', '#d9a400', '#5b2a86'];
            const words = ['DINER', 'PHARMACY', 'HARDWARE', 'BAR & GRILL', 'FEED & SEED', 'BANK', 'MOTEL', 'BAKERY'];
            for (let k = 0; k < 4; k++) {
                const x = k * 128;
                ctx.fillStyle = '#d8d2c6';
                ctx.fillRect(x, 0, 128, h);
                ctx.fillStyle = colours[k % colours.length];
                ctx.fillRect(x + 4, 8, 120, 30);
                ctx.fillStyle = '#fff';
                ctx.font = FONT(800, 20);
                ctx.textAlign = 'center';
                ctx.fillText(words[(k * 7) % words.length], x + 64, 30);
                ctx.fillStyle = '#3a4650';
                ctx.fillRect(x + 10, 50, 108, h - 54);
                ctx.fillStyle = '#20262b';
                ctx.fillRect(x + 80, 70, 26, h - 72);
            }
        });
        shop.texture.wrapS = THREE.RepeatWrapping;
        const shopMat = new THREE.MeshStandardMaterial({ map: shop.texture, roughness: 0.6, emissive: 0xffe2b0, emissiveIntensity: 0 });
        nightMaterials.push(shopMat);
        for (const s of region.structures) {
            const w = s.x1 - s.x0, d = s.z1 - s.z0, cx = (s.x0 + s.x1) / 2, cz = (s.z0 + s.z1) / 2;
            const wall = walls[s.style % walls.length];
            b.box(w, s.height, d, wall, { x: cx, y: s.y + s.height / 2 - 0.3, z: cz });
            if (s.kind === 'house') {
                // Pitched roof along the longer side, chimney, door and windows.
                const long = w > d ? 'x' : 'z';
                const span = long === 'x' ? d : w, run = long === 'x' ? w : d;
                const gable = new THREE.Shape();
                gable.moveTo(-span / 2 - 0.4, 0);
                gable.lineTo(span / 2 + 0.4, 0);
                gable.lineTo(0, span * 0.42);
                gable.closePath();
                const roof = new THREE.ExtrudeGeometry(gable, { depth: run + 0.6, bevelEnabled: false }).translate(0, 0, -(run + 0.6) / 2);
                if (long === 'x')
                    roof.rotateY(Math.PI / 2);
                b.add(roof, s.style % 2 ? roofTile : roofMetal, { x: cx, y: s.y + s.height - 0.3, z: cz });
                b.box(0.6, 1.4, 0.6, standard(0x8a5a40, 0.9), { x: cx + w * 0.2, y: s.y + s.height + 1.0, z: cz + d * 0.15 });
                for (const sgn of [-1, 1]) {
                    if (s.faces === 'x')
                        b.box(0.05, 1.1, 1.2, glass, { x: sgn < 0 ? s.x0 - 0.02 : s.x1 + 0.02, y: s.y + 2.4, z: cz + sgn * d * 0.2 });
                    else
                        b.box(1.2, 1.1, 0.05, glass, { x: cx + sgn * w * 0.2, y: s.y + 2.4, z: sgn < 0 ? s.z0 - 0.02 : s.z1 + 0.02 });
                }
            }
            else {
                // Shopfronts on the street faces and upper-floor windows.
                const floors = Math.max(1, Math.floor((s.height - 4) / 3.2));
                for (const sgn of [-1, 1]) {
                    if (s.faces === 'z') {
                        b.box(w - 0.4, 3.6, 0.06, shopMat, { x: cx, y: s.y + 1.9, z: sgn < 0 ? s.z0 - 0.03 : s.z1 + 0.03 });
                        for (let f = 0; f < floors; f++)
                            for (let k = 0; k < Math.floor(w / 3.5); k++)
                                b.box(1.4, 1.5, 0.05, glass, { x: s.x0 + 1.8 + k * 3.5, y: s.y + 5 + f * 3.2, z: sgn < 0 ? s.z0 - 0.03 : s.z1 + 0.03 });
                    }
                    else {
                        b.box(0.06, 3.6, d - 0.4, shopMat, { x: sgn < 0 ? s.x0 - 0.03 : s.x1 + 0.03, y: s.y + 1.9, z: cz, ry: Math.PI / 2 });
                    }
                }
                b.box(w + 0.3, 0.5, d + 0.3, standard(0x7d7871, 0.8), { x: cx, y: s.y + s.height, z: cz });
            }
        }
        // Town street lamps and pavements.
        for (const st of region.settlements) {
            for (let t = st.from; t < st.to; t += 30) {
                const p = st.road.at(t);
                for (const sgn of [-1, 1]) {
                    const rx = Math.cos(p.heading) * sgn, rz = -Math.sin(p.heading) * sgn;
                    b.cylinder(0.08, 0.12, 7, MAT.galvanised, { x: p.x + rx * (ROAD_HALF_WIDTH + 1.8), y: p.y + 3.5, z: p.z + rz * (ROAD_HALF_WIDTH + 1.8) }, 8);
                    b.box(0.5, 0.14, 0.9, MAT.headLight, { x: p.x + rx * (ROAD_HALF_WIDTH + 1.0), y: p.y + 6.9, z: p.z + rz * (ROAD_HALF_WIDTH + 1.0), ry: p.heading }, 0.04);
                }
            }
            const pave = new THREE.Mesh(ribbon(st.road, st.from - 10, st.to + 10, [[-10, 0.04], [-ROAD_HALF_WIDTH, 0.04]], 'world'), standard(0xa7a39b, 0.9));
            const pave2 = new THREE.Mesh(ribbon(st.road, st.from - 10, st.to + 10, [[ROAD_HALF_WIDTH, 0.04], [10, 0.04]], 'world'), standard(0xa7a39b, 0.9));
            pave.receiveShadow = pave2.receiveShadow = true;
            this.group.add(pave, pave2);
        }
        this.group.add(b.build(true, true));
    }
    /** Trunks within `r` of (x, z): trees are solid, bushes are not. */
    trunksNear(x, z, r, out) {
        for (const sp of this.trees) {
            if (sp.kind === 'bush')
                continue;
            for (let i = 0; i < sp.x.length; i++) {
                const dx = sp.x[i] - x, dz = sp.z[i] - z;
                if (dx * dx + dz * dz < r * r)
                    out.push({ x: sp.x[i], z: sp.z[i] });
            }
        }
    }
    /** Plants and recycles trees around the truck. */
    update(x, z, all = false) {
        // A small slice of each frame (planting tests the terrain, which is not cheap).
        const deadline = all ? Infinity : performance.now() + (MOBILE ? 1 : 1.5);
        for (const sp of this.trees) {
            let budget = all ? Infinity : 30, dirty = false;
            for (let i = 0; i < sp.x.length && budget > 0 && performance.now() < deadline; i++) {
                if ((sp.x[i] - x) ** 2 + (sp.z[i] - z) ** 2 < sp.reach * sp.reach)
                    continue;
                this.plant(sp, i, x, z);
                dirty = true;
                budget--;
            }
            if (dirty) {
                sp.mesh.instanceMatrix.needsUpdate = true;
                if (sp.mesh.instanceColor)
                    sp.mesh.instanceColor.needsUpdate = true;
            }
        }
    }
    plant(sp, i, cx, cz) {
        const region = this.region;
        for (let attempt = 0; attempt < 16; attempt++) {
            const a = Math.random() * Math.PI * 2, r = 30 + Math.sqrt(Math.random()) * (sp.reach - 40);
            const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
            if (Math.max(Math.abs(x), Math.abs(z)) < CITY_HALF + 60)
                continue;
            if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.radius + 25)
                continue;
            // Woods grow in patches; open meadows between them.
            const wood = fbm(x * 0.003 + 50, z * 0.003, 3);
            if (attempt < 14 && wood < (sp.kind === 'bush' ? 0.4 : 0.45) + Math.random() * 0.1)
                continue;
            const near = region.nearest(x, z, 40);
            if (near && near.distance < (sp.kind === 'bush' ? 9 : 13))
                continue;
            if (region.depotAt(x, z, 25))
                continue;
            if (region.solidsNear(x, z).some((s) => x > s.x0 - 8 && x < s.x1 + 8 && z > s.z0 - 8 && z < s.z1 + 8))
                continue;
            const y = region.ground(x, z);
            const snowy = region.snow(x, z, y);
            // Each species where it grows in the Colorado high country.
            const grove = fbm(x * 0.01 - 20, z * 0.01 + 7, 2);
            const ok = sp.kind === 'spruce' ? y > 30 || snowy > 0.2 || Math.random() < 0.3
                : sp.kind === 'fir' ? y > 110 || snowy > 0.45
                    : sp.kind === 'broadleaf' ? y < 70 && snowy < 0.3
                        : sp.kind === 'aspen' ? y > 20 && y < 230 && grove > 0.52
                            : snowy < 0.7;
            if (!ok)
                continue;
            const k = sp.kind === 'bush' ? 0.6 + Math.random() * 0.9 : 0.75 + Math.random() * 0.75;
            this.m.compose(this.p.set(x, y - 0.2, z), this.q.setFromAxisAngle(this.up, Math.random() * 6.28), this.s.set(k, k * (0.85 + Math.random() * 0.4), k));
            sp.mesh.setMatrixAt(i, this.m);
            this.c.setHSL(0.2 + Math.random() * 0.1, 0.3, 0.78 + Math.random() * 0.18).lerp(new THREE.Color(2.2, 2.2, 2.3), snowy * 0.35);
            sp.mesh.setColorAt(i, this.c);
            sp.x[i] = x;
            sp.z[i] = z;
            return;
        }
        this.m.makeScale(0, 0, 0);
        sp.mesh.setMatrixAt(i, this.m);
        sp.x[i] = cx + 1e5;
        sp.z[i] = cz;
    }
}
