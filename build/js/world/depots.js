import * as THREE from 'three';
import { FONT, MAT, PaintedTexture, PartBuilder, paint, paintSignPanel, registerWetSurface, signMaterial, standard, } from '../core/gfx.js';
import { fbm } from '../core/noise.js';
const yardMaterial = (() => {
    const tex = new PaintedTexture(256, 256, (ctx, w, h) => {
        const img = ctx.createImageData(w, h);
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
                const n = (fbm(x * 0.03, y * 0.03, 3) - 0.5) * 24 + (Math.random() - 0.5) * 18;
                const i = (y * w + x) * 4;
                img.data[i] = 84 + n;
                img.data[i + 1] = 85 + n;
                img.data[i + 2] = 87 + n;
                img.data[i + 3] = 255;
            }
        ctx.putImageData(img, 0, 0);
        ctx.strokeStyle = 'rgba(0,0,0,.25)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, 1);
        ctx.lineTo(w, 1);
        ctx.moveTo(1, 0);
        ctx.lineTo(1, h);
        ctx.stroke();
        ctx.fillStyle = 'rgba(20,20,20,.2)';
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.ellipse(Math.random() * w, Math.random() * h, 20 + Math.random() * 30, 10 + Math.random() * 14, Math.random() * 3, 0, 7);
            ctx.fill();
        }
    }).texture;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1 / 8, 1 / 8);
    return registerWetSurface(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88 }));
})();
const cladding = (() => {
    const tex = new PaintedTexture(512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#c3c9ce';
        ctx.fillRect(0, 0, w, h);
        for (let x = 0; x < w; x += 8) {
            ctx.fillStyle = x % 16 ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.2)';
            ctx.fillRect(x, 0, 4, h);
        }
        ctx.fillStyle = '#13294b';
        ctx.fillRect(0, 0, w, 24);
        ctx.fillStyle = '#f26b1d';
        ctx.fillRect(0, 24, w, 6);
    }).texture;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(10, 1);
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.4 });
})();
const OUT = { south: [0, 1], north: [0, -1], east: [1, 0], west: [-1, 0] };
/** A depot drawn in 3D: paved lot, warehouse with dock doors, bay markings, fence, gate and name board. */
export function buildDepot(d, isHub) {
    const group = new THREE.Group();
    const y = d.y;
    const lot = d.lot;
    // Paving: a flat slab, slightly thick so it hides terrain seams.
    const pave = new THREE.Mesh(new THREE.BoxGeometry(lot.x1 - lot.x0, 0.6, lot.z1 - lot.z0), yardMaterial);
    pave.position.set((lot.x0 + lot.x1) / 2, y - 0.28, (lot.z0 + lot.z1) / 2);
    pave.receiveShadow = true;
    const uv = pave.geometry.attributes.uv;
    // World-scaled UVs on the top face so the slab texture tiles evenly.
    const pos = pave.geometry.attributes.position;
    for (let i = 0; i < uv.count; i++)
        uv.setXY(i, (pos.getX(i) + pave.position.x) / 8, (pos.getZ(i) + pave.position.z) / 8);
    uv.needsUpdate = true;
    group.add(pave);
    const b = new PartBuilder();
    const h = d.house;
    const cx = (h.x0 + h.x1) / 2, cz = (h.z0 + h.z1) / 2;
    b.box(h.x1 - h.x0, 13, h.z1 - h.z0, cladding, { x: cx, y: y + 6.5, z: cz });
    b.box(h.x1 - h.x0 + 0.6, 0.8, h.z1 - h.z0 + 0.6, standard(0x7d8489, 0.5, 0.5), { x: cx, y: y + 13.3, z: cz });
    // Dock doors on the face towards the yard, one per bay, with seals and a lamp.
    const [ox, oz] = OUT[d.gateSide];
    const faceX = ox > 0 ? h.x1 : ox < 0 ? h.x0 : 0, faceZ = oz > 0 ? h.z1 : oz < 0 ? h.z0 : 0;
    const ry = Math.atan2(ox, oz);
    for (const bay of d.bays) {
        const px = ox ? faceX + ox * 0.08 : bay.x, pz = oz ? faceZ + oz * 0.08 : bay.z;
        b.box(3.2, 4.0, 0.25, standard(0x6d747b, 0.4, 0.6), { x: px, y: y + 2.6, z: pz, ry });
        b.box(3.8, 0.4, 0.5, MAT.rubber, { x: px + ox * 0.15, y: y + 4.8, z: pz + oz * 0.15, ry });
        b.box(0.5, 1.0, 0.4, MAT.rubber, { x: px + ox * 0.2 + oz * 1.6, y: y + 1.2, z: pz + oz * 0.2 + ox * 1.6, ry });
        b.box(0.5, 1.0, 0.4, MAT.rubber, { x: px + ox * 0.2 - oz * 1.6, y: y + 1.2, z: pz + oz * 0.2 - ox * 1.6, ry });
        b.box(0.3, 0.3, 0.3, MAT.amber, { x: px + oz * 2.2 + ox * 0.1, y: y + 5.2, z: pz + ox * 2.2 + oz * 0.1, ry });
        // Bay outline on the ground.
        const along = bay.along === 'z';
        const L = bay.length, W = bay.width, line = standard(0xf0c419, 0.6);
        for (const s of [-1, 1]) {
            b.box(along ? 0.15 : L, 0.02, along ? L : 0.15, line, { x: bay.x + (along ? s * W / 2 : 0), y: y + 0.03, z: bay.z + (along ? 0 : s * W / 2) });
        }
    }
    // Fence panels and posts, leaving the gate open.
    const mesh = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.6, metalness: 0.6, transparent: true, opacity: 0.5 });
    for (const f of d.fences) {
        const w = f.x1 - f.x0, dd = f.z1 - f.z0;
        if (w < 0.01 || dd < 0.01)
            continue;
        b.box(Math.max(w, 0.06), 2.2, Math.max(dd, 0.06), mesh, { x: (f.x0 + f.x1) / 2, y: y + 1.1, z: (f.z0 + f.z1) / 2 });
        const len = Math.max(w, dd);
        for (let s = 0; s <= len; s += 3) {
            const t = s / len;
            b.cylinder(0.05, 0.05, 2.3, standard(0x8a9096, 0.5, 0.7), { x: w > dd ? f.x0 + w * t : (f.x0 + f.x1) / 2, y: y + 1.15, z: w > dd ? (f.z0 + f.z1) / 2 : f.z0 + dd * t }, 6);
        }
    }
    const gx = d.gate.x, gz = d.gate.z;
    for (const s of [-1, 1])
        b.box(0.6, 3.2, 0.6, paint(0x13294b, false), { x: gx + oz * s * d.gateHalf + ox * 0, y: y + 1.6, z: gz + ox * s * d.gateHalf });
    group.add(b.build(true, true));
    // Bay numbers painted on the ground at the open end of each bay.
    for (const bay of d.bays) {
        const tex = new PaintedTexture(128, 128, (ctx, w, hh) => {
            ctx.fillStyle = '#f0c419';
            ctx.font = FONT(900, 96);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(bay.n), w / 2, hh / 2 + 6);
        });
        const num = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex.texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
        const end = bay.length / 2 - 2;
        num.position.set(bay.x + ox * end, y + 0.04, bay.z + oz * end);
        num.rotation.y = ry + Math.PI;
        group.add(num);
    }
    // Name board on the warehouse face.
    const sign = new PaintedTexture(1024, 160, (ctx, w, hh) => {
        if (isHub) {
            ctx.fillStyle = '#f6f6f3';
            ctx.fillRect(0, 0, w, hh);
            ctx.fillStyle = '#13294b';
            ctx.font = FONT(900, 92);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('logistmate.uz HUB', w / 2, hh / 2 + 6);
        }
        else {
            paintSignPanel(ctx, w, hh, 8, '#13294b');
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            // Shrink long names to fit the board.
            ctx.font = FONT(900, 70);
            const size = Math.min(70, (70 * w * 0.9) / ctx.measureText(d.name.toUpperCase()).width);
            ctx.font = FONT(900, size);
            ctx.fillText(d.name.toUpperCase(), w / 2, hh / 2 + 4);
        }
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(30, 4.7), signMaterial(sign.texture));
    face.position.set(ox ? faceX + ox * 0.1 : cx, y + 9.2, oz ? faceZ + oz * 0.1 : cz);
    face.rotation.y = ry;
    group.add(face);
    return group;
}
