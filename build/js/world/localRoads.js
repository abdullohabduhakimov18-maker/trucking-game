import * as THREE from 'three';
import { DEPOT, dockT } from '../core/depot.js';
import { FONT, MAT, PaintedTexture, PartBuilder, normalMapFromHeight, paintSignPanel, registerWetSurface, signMaterial, standard, tileNoise, } from '../core/gfx.js';
import { fbm } from '../core/noise.js';
import { LOCAL_EDGE, LOCAL_HALF, junctionOf } from '../core/road.js';
const TEX_LEN = 24;
const STEP = 4;
function paintLocalAsphalt(ctx, w, h) {
    const px = (l) => ((l + LOCAL_EDGE) / (2 * LOCAL_EDGE)) * w;
    const perMetre = h / TEX_LEN;
    ctx.fillStyle = '#4a4b4c';
    ctx.fillRect(0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const n = (fbm(x * 0.03, y * 0.015, 2) - 0.5) * 30 + (Math.random() - 0.5) * 24;
            img.data[i] += n;
            img.data[i + 1] += n;
            img.data[i + 2] += n * 0.95;
        }
    ctx.putImageData(img, 0, 0);
    ctx.fillStyle = 'rgba(160,150,130,.18)';
    ctx.fillRect(0, 0, px(-LOCAL_HALF), h);
    ctx.fillRect(px(LOCAL_HALF), 0, w - px(LOCAL_HALF), h);
    for (const c of [-1.75, 1.75])
        for (const o of [-0.9, 0.9]) {
            const g = ctx.createLinearGradient(px(c + o) - 14, 0, px(c + o) + 14, 0);
            g.addColorStop(0, 'rgba(0,0,0,0)');
            g.addColorStop(0.5, 'rgba(15,15,15,.2)');
            g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g;
            ctx.fillRect(px(c + o) - 14, 0, 28, h);
        }
    // Patch repairs.
    for (let k = 0; k < 3; k++) {
        ctx.fillStyle = `rgba(${Math.random() < 0.5 ? '30,30,30' : '90,90,88'},.25)`;
        ctx.fillRect(px(-3 + Math.random() * 5), Math.random() * h, 30 + Math.random() * 60, 40 + Math.random() * 80);
    }
    const paintLine = (l, y0, len) => {
        ctx.fillStyle = 'rgba(236,236,230,.9)';
        for (let y = y0; y < y0 + len; y += 5)
            if (Math.random() > 0.04)
                ctx.fillRect(px(l) - 3, y, 6, 5.5);
    };
    paintLine(-LOCAL_HALF, 0, h);
    paintLine(LOCAL_HALF, 0, h);
    for (const start of [0, 12])
        paintLine(0, start * perMetre, 3 * perMetre);
}
const surfaceMat = (() => {
    const color = new PaintedTexture(256, 1024, paintLocalAsphalt).texture;
    color.wrapT = THREE.RepeatWrapping;
    color.wrapS = THREE.ClampToEdgeWrapping;
    const normal = normalMapFromHeight(256, 2.2, (u, v) => tileNoise(u, v, 256, 28));
    normal.repeat.set((2 * LOCAL_EDGE) / 3, TEX_LEN / 3);
    return registerWetSurface(new THREE.MeshStandardMaterial({ map: color, normalMap: normal, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.88 }));
})();
const yardMat = (() => {
    const color = new PaintedTexture(512, 512, (ctx, w, h) => {
        ctx.fillStyle = '#5c5e61';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 9000; i++) {
            ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.08)';
            ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
        }
        ctx.fillStyle = 'rgba(20,20,20,.16)';
        for (let i = 0; i < 6; i++) {
            ctx.beginPath();
            ctx.ellipse(Math.random() * w, Math.random() * h, 20 + Math.random() * 40, 10 + Math.random() * 20, Math.random() * 3, 0, 7);
            ctx.fill();
        }
        ctx.strokeStyle = 'rgba(0,0,0,.35)';
        ctx.lineWidth = 2;
        for (let x = 0; x <= w; x += 128) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
            ctx.stroke();
        }
        for (let y = 0; y <= h; y += 128) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
        }
    }).texture;
    color.wrapS = color.wrapT = THREE.RepeatWrapping;
    return registerWetSurface(new THREE.MeshStandardMaterial({ map: color, roughness: 0.9 }));
})();
const skirtMat = new THREE.MeshStandardMaterial({ color: 0x6b6256, roughness: 1, side: THREE.DoubleSide });
/** A ribbon that follows a road between two distances, with cross-section points [l, height]. */
export function roadRibbon(road, t0, t1, section, uvScale, yOffset = 0) {
    const rows = Math.max(2, Math.ceil((t1 - t0) / STEP) + 1);
    const cols = section.length;
    const pos = new Float32Array(rows * cols * 3);
    const uv = new Float32Array(rows * cols * 2);
    const idx = [];
    for (let i = 0; i < rows; i++) {
        const t = t0 + ((t1 - t0) * i) / (rows - 1);
        const f = road.frame(t);
        section.forEach(([l, y], c) => {
            const k = i * cols + c;
            pos.set([f.x + l * f.rightX, f.y + y + yOffset, f.z + l * f.rightZ], k * 3);
            if (uvScale)
                uv.set([l / uvScale[0], t / uvScale[1]], k * 2);
            else
                uv.set([c / (cols - 1), t / TEX_LEN], k * 2);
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
function speedSign(kmh) {
    return new PaintedTexture(128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 62, 0, 7);
        ctx.fill();
        ctx.strokeStyle = '#d7141a';
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 54, 0, 7);
        ctx.stroke();
        ctx.fillStyle = '#111';
        ctx.font = FONT(900, kmh >= 100 ? 44 : 54);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(kmh), w / 2, h / 2 + 3);
    });
}
const SPEED_SIGNS = new Map();
export function speedSignMaterial(kmh) {
    let m = SPEED_SIGNS.get(kmh);
    if (!m) {
        const tex = speedSign(kmh).texture;
        m = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.5, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.15 });
        SPEED_SIGNS.set(kmh, m);
    }
    return m;
}
/** World placement on a road, for PartBuilder. */
function at(road, t, l, y = 0, yaw = 0) {
    const w = road.toWorld(t, l);
    return { x: w.x, y: w.y + y, z: w.z, ry: w.heading + yaw };
}
/** Builds everything that belongs to one side road: surface, furniture, signs and its depot. */
function buildRoad(road, town) {
    const group = new THREE.Group();
    const L = road.length;
    const surface = new THREE.Mesh(roadRibbon(road, -6, L + 2, [[-LOCAL_EDGE, 0.02], [LOCAL_EDGE, 0.02]]), surfaceMat);
    surface.receiveShadow = true;
    const skirt = new THREE.Mesh(roadRibbon(road, -6, L + 2, [[-LOCAL_EDGE - 0.8, -2.5], [-LOCAL_EDGE, 0.02], [LOCAL_EDGE, 0.02], [LOCAL_EDGE + 0.8, -2.5]]), skirtMat);
    skirt.position.y = -0.01;
    skirt.receiveShadow = true;
    // Depot yard and turning space past the road's end.
    const yard = new THREE.Mesh(roadRibbon(road, L - DEPOT.yardFrom, L + DEPOT.beyondEnd, [[LOCAL_EDGE - 0.2, 0.03], [DEPOT.wall + 2, 0.03]], [7, 7]), yardMat);
    const turn = new THREE.Mesh(roadRibbon(road, L - 12, L + DEPOT.beyondEnd, [[-DEPOT.turnLeft, 0.035], [LOCAL_EDGE, 0.035]], [7, 7]), yardMat);
    yard.receiveShadow = turn.receiveShadow = true;
    group.add(surface, skirt, yard, turn);
    const b = new PartBuilder();
    const white = standard(0xf2f2ee, 0.6);
    // Delineator posts.
    for (let t = 40; t < L - DEPOT.yardFrom; t += 50) {
        b.box(0.12, 1.0, 0.12, white, at(road, t, LOCAL_EDGE + 0.5, 0.5), 0.03);
        b.box(0.12, 1.0, 0.12, white, at(road, t + 25, -LOCAL_EDGE - 0.5, 0.5), 0.03);
    }
    // Stop line for traffic heading back to the highway.
    b.box(LOCAL_HALF, 0.02, 0.4, standard(0xf2f2ee, 0.5), { ...at(road, 9, -LOCAL_HALF / 2, 0.035) });
    // Marker posts on the outside of tight bends.
    for (let t = 60; t < L - 200; t += 22) {
        const k = road.curvature(t);
        if (Math.abs(k) < 1 / 230)
            continue;
        const side = k > 0 ? 1 : -1; // left bend: outside is the right verge
        b.cylinder(0.04, 0.04, 1.6, MAT.pole, at(road, t, side * (LOCAL_EDGE + 1.2), 0.8), 6);
    }
    // Speed limit signs, both directions.
    const signPost = (t, l, yaw, kmh) => {
        b.cylinder(0.05, 0.05, 2.2, MAT.galvanised, at(road, t, l, 1.1, yaw), 8);
        const face = new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), speedSignMaterial(kmh));
        const p = at(road, t, l, 2.3, yaw);
        face.position.set(p.x, p.y, p.z);
        face.rotation.set(0, p.ry, 0);
        face.translateZ(0.06);
        group.add(face);
    };
    signPost(30, LOCAL_EDGE + 1.2, 0, 50);
    signPost(130, LOCAL_EDGE + 1.2, 0, 60);
    signPost(L - DEPOT.yardFrom - 20, LOCAL_EDGE + 1.2, 0, 20);
    signPost(L - DEPOT.yardFrom - 40, -LOCAL_EDGE - 1.2, Math.PI, 60);
    signPost(140, -LOCAL_EDGE - 1.2, Math.PI, 50);
    // Warehouse with dock doors facing the yard.
    const cladding = new PaintedTexture(512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#b9c0c6';
        ctx.fillRect(0, 0, w, h);
        for (let x = 0; x < w; x += 8) {
            ctx.fillStyle = x % 16 ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.18)';
            ctx.fillRect(x, 0, 4, h);
        }
        ctx.fillStyle = '#00693e';
        ctx.fillRect(0, 0, w, 26);
    });
    cladding.texture.wrapS = THREE.RepeatWrapping;
    cladding.texture.repeat.set(8, 1);
    const wall = new THREE.MeshStandardMaterial({ map: cladding.texture, roughness: 0.5, metalness: 0.4 });
    const houseMid = L - (DEPOT.houseFrom + DEPOT.houseTo) / 2;
    const houseLen = DEPOT.houseFrom - DEPOT.houseTo;
    b.box(28, 12, houseLen, wall, at(road, houseMid, DEPOT.wall + 14, 6));
    b.box(28.6, 0.8, houseLen + 0.6, standard(0x7d8489, 0.5, 0.5), at(road, houseMid, DEPOT.wall + 14, 12.3));
    for (let n = 1; n <= DEPOT.docks; n++) {
        const t = dockT(road, n);
        b.box(0.25, 4.0, 3.2, standard(0x6d747b, 0.4, 0.6), at(road, t, DEPOT.wall - 0.05, 2.6));
        b.box(0.5, 0.6, 0.35, MAT.rubber, at(road, t - 1.4, DEPOT.wall - 0.3, 1.2));
        b.box(0.5, 0.6, 0.35, MAT.rubber, at(road, t + 1.4, DEPOT.wall - 0.3, 1.2));
        b.box(0.35, 0.35, 0.3, MAT.amber, at(road, t - 2.1, DEPOT.wall - 0.1, 5.0));
        // Guide lines on the ground.
        for (const o of [-1.85, 1.85])
            b.box(0.15, 0.02, 18, standard(0xf0c419, 0.6), at(road, t + o, DEPOT.wall - 9.5, 0.04, Math.PI / 2));
    }
    // Fence around the yard edge beyond the road end.
    for (let l = -DEPOT.turnLeft; l < DEPOT.wall; l += 3)
        b.box(0.06, 1.8, 3, MAT.galvanised, at(road, L + DEPOT.beyondEnd, l + 1.5, 0.9, Math.PI / 2));
    group.add(b.build(true, true));
    // Dock numbers and the gate sign.
    for (let n = 1; n <= DEPOT.docks; n++) {
        const tex = new PaintedTexture(128, 128, (ctx, w, h) => {
            ctx.fillStyle = '#1f2a24';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#ffcc00';
            ctx.font = FONT(900, 80);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(n), w / 2, h / 2 + 4);
        });
        const face = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), signMaterial(tex.texture));
        const p = at(road, dockT(road, n), DEPOT.wall - 0.12, 5.4, -Math.PI / 2);
        face.position.set(p.x, p.y, p.z);
        face.rotation.set(0, p.ry, 0);
        group.add(face);
    }
    const gate = new PaintedTexture(512, 256, (ctx, w, h) => {
        paintSignPanel(ctx, w, h, 10);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fff';
        ctx.font = FONT(800, 40);
        ctx.fillText('FREIGHT DEPOT', w / 2, 92);
        ctx.fillStyle = '#ffcc00';
        ctx.font = FONT(900, 56);
        ctx.fillText(town.toUpperCase(), w / 2, 172);
    });
    const gp = new PartBuilder();
    gp.cylinder(0.12, 0.12, 6, MAT.galvanised, at(road, L - DEPOT.yardFrom - 5, LOCAL_EDGE + 3, 3));
    gp.cylinder(0.12, 0.12, 6, MAT.galvanised, at(road, L - DEPOT.yardFrom - 5, LOCAL_EDGE + 11, 3));
    group.add(gp.build());
    const gface = new THREE.Mesh(new THREE.PlaneGeometry(8, 4), signMaterial(gate.texture));
    const g = at(road, L - DEPOT.yardFrom - 5, LOCAL_EDGE + 7, 5.4);
    gface.position.set(g.x, g.y, g.z);
    gface.rotation.set(0, g.ry, 0);
    gface.translateZ(0.15);
    group.add(gface);
    return group;
}
/** Builds and caches side roads near the truck, and frees the ones left far behind. */
export class LocalRoads {
    constructor(scene) {
        this.scene = scene;
        this.built = new Map();
    }
    update(roads) {
        const keep = new Set();
        for (const road of roads) {
            if (road.kind !== 'local')
                continue;
            keep.add(road.id);
            if (this.built.has(road.id))
                continue;
            const j = junctionOf(road);
            const town = j ? j.towns[j.roads[0] === road ? 0 : 1] : 'Depot';
            const group = buildRoad(road, town);
            this.scene.add(group);
            this.built.set(road.id, group);
        }
        for (const [id, group] of this.built) {
            if (keep.has(id))
                continue;
            this.scene.remove(group);
            group.traverse((o) => { if (o instanceof THREE.Mesh)
                o.geometry.dispose(); });
            this.built.delete(id);
        }
    }
}
