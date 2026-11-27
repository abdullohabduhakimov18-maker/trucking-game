import * as THREE from 'three';
import { TRAILER_BOX_LENGTH } from '../core/config.js';
import { FONT, MAT, PaintedTexture, PartBuilder, standard } from '../core/gfx.js';
import { pick } from '../core/math.js';
import { boxRearParts, drawLogistmateWordmark, paintLogistmateSide, trailerBodyMaterials } from './models.js';
const L = TRAILER_BOX_LENGTH;
const MID = L / 2 - 0.2; // centre of the body, metres behind the kingpin
/** Corrugated steel for containers, with an owner code. */
function containerTexture(colour) {
    const tex = new PaintedTexture(512, 128, (ctx, w, h) => {
        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, w, h);
        for (let x = 0; x < w; x += 8) {
            ctx.fillStyle = 'rgba(0,0,0,.18)';
            ctx.fillRect(x, 0, 3, h);
            ctx.fillStyle = 'rgba(255,255,255,.12)';
            ctx.fillRect(x + 4, 0, 2, h);
        }
        ctx.fillStyle = 'rgba(255,255,255,.9)';
        ctx.font = FONT(800, 20);
        ctx.textAlign = 'right';
        ctx.fillText(`LGMU ${100000 + Math.floor(Math.random() * 899999)} 2`, w - 16, 30);
        ctx.fillStyle = 'rgba(60,40,20,.25)';
        ctx.fillRect(0, h * 0.85, w, h * 0.15); // rust and grime
    });
    return tex.texture;
}
/** The logistmate.uz livery for tanks, as a band around the barrel. */
function tankBand() {
    return new PaintedTexture(1024, 128, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#13294b';
        ctx.fillRect(0, h * 0.86, w, h * 0.1);
        ctx.fillStyle = '#f26b1d';
        ctx.fillRect(0, h * 0.8, w, h * 0.05);
        ctx.save();
        ctx.translate(w / 2 - 240, 0);
        drawLogistmateWordmark(ctx, 0, h * 0.66, 74);
        ctx.restore();
    }).texture;
}
/**
 * Builds the load-carrying body that sits on the trailer chassis, origin at the kingpin and
 * extending along +Z. Box and reefer trailers wear the logistmate.uz livery.
 */
export function buildTrailerBody(kind, cargo) {
    const group = new THREE.Group();
    const add = (o) => { o.traverse((c) => { if (c instanceof THREE.Mesh) {
        c.castShadow = true;
        c.receiveShadow = true;
    } }); group.add(o); };
    if (kind === 'box' || kind === 'reefer') {
        const side = new PaintedTexture(924, 256);
        paintLogistmateSide(side, kind === 'reefer' ? `Refrigerated · ${cargo}` : cargo);
        const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.95, L), trailerBodyMaterials(side.texture));
        box.position.set(0, 2.92, MID);
        add(box);
        if (kind === 'reefer') {
            const b = new PartBuilder();
            b.box(2.2, 1.55, 0.55, standard(0xe9ebec, 0.5, 0.2), { y: 3.3, z: -0.48 }, 0.08);
            for (let i = 0; i < 6; i++)
                b.box(1.8, 0.04, 0.02, MAT.plastic, { y: 2.85 + i * 0.16, z: -0.77 });
            b.box(0.6, 0.3, 0.03, MAT.plastic, { x: 0.6, y: 3.85, z: -0.77 });
            add(b.build());
        }
        add(boxRearParts(new PartBuilder()).build());
        return group;
    }
    if (kind === 'tanker') {
        // Polished stainless barrel; the livery is a decal on each flank.
        const steel = new THREE.MeshPhysicalMaterial({ color: 0xdfe3e6, roughness: 0.22, metalness: 0.85, clearcoat: 0.6, clearcoatRoughness: 0.2 });
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, L - 0.6, 48, 1, true).rotateX(Math.PI / 2), steel);
        tank.position.set(0, 2.75, MID);
        add(tank);
        const b = new PartBuilder();
        for (const z of [0.1, L - 0.5])
            b.add(new THREE.SphereGeometry(1.2, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1, 0.3).rotateX(z < 1 ? -Math.PI / 2 : Math.PI / 2), steel, { y: 2.75, z });
        b.box(0.6, 0.06, L - 1.2, MAT.aluminium, { y: 3.98, z: MID }); // walkway
        for (const z of [2.0, MID, L - 2.4])
            b.cylinder(0.32, 0.32, 0.15, MAT.steel, { y: 3.97, z }, 16); // manholes
        for (let y = 1.6; y < 3.9; y += 0.3)
            b.box(0.4, 0.04, 0.04, MAT.chrome, { x: 0, y, z: L - 0.12 }); // ladder rungs
        for (const x of [-0.2, 0.2])
            b.box(0.04, 2.4, 0.04, MAT.chrome, { x, y: 2.75, z: L - 0.12 });
        b.box(0.4, 0.3, 0.02, standard(0xf28c1d, 0.5), { x: 0.9, y: 2.0, z: L - 0.15 }); // hazard plate
        for (const z of [1.2, MID, L - 1.6])
            b.box(2.1, 0.4, 0.3, MAT.chassis, { y: 1.55, z }); // cradles
        for (let z = 0.9; z < L - 0.6; z += (L - 1.5) / 4)
            b.box(2.46, 0.05, 0.08, MAT.steel, { y: 2.75, z }); // girth bands seen at the sides
        add(b.build());
        const decal = new THREE.MeshStandardMaterial({ map: tankBand(), transparent: true, roughness: 0.4, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 });
        for (const sgn of [-1, 1]) {
            const plane = new THREE.Mesh(new THREE.PlaneGeometry(L - 2.2, (L - 2.2) / 8), decal);
            plane.position.set(sgn * 1.215, 2.75, MID);
            plane.rotation.y = sgn > 0 ? Math.PI / 2 : -Math.PI / 2;
            add(plane);
        }
        return group;
    }
    if (kind === 'container') {
        const colour = pick(['#1f5fa8', '#b5302a', '#2d6b3e', '#d9741c', '#6b6f75', '#0f7d7d']);
        const tex = containerTexture(colour);
        tex.wrapS = THREE.RepeatWrapping;
        const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0.4 });
        const ends = standard(new THREE.Color(colour).getHex(), 0.6, 0.4);
        const box = new THREE.Mesh(new THREE.BoxGeometry(2.44, 2.59, L - 0.3), [mat, mat, ends, ends, ends, ends]);
        box.position.set(0, 2.75, MID + 0.1);
        add(box);
        const b = new PartBuilder();
        for (const x of [-1.2, 1.2])
            for (const z of [-0.1, L - 0.4])
                b.box(0.12, 2.6, 0.12, MAT.steel, { x, y: 2.75, z });
        for (const x of [-0.9, -0.3, 0.3, 0.9])
            b.cylinder(0.025, 0.025, 2.4, MAT.steel, { x, y: 2.75, z: L - 0.28 }, 6);
        add(b.build());
        add(boxRearParts(new PartBuilder()).build());
        return group;
    }
    // Flatbeds: deck, headboard, stakes, and the visible load strapped down.
    const b = new PartBuilder();
    const deck = standard(0x6b5640, 0.85);
    b.box(2.55, 0.16, L, deck, { y: 1.5, z: MID });
    b.box(2.5, 1.6, 0.12, MAT.aluminium, { y: 2.4, z: -0.12 }); // headboard
    for (let z = 0.6; z < L - 0.3; z += 1.6)
        for (const x of [-1.24, 1.24])
            b.box(0.06, 0.5, 0.08, MAT.steel, { x, y: 1.8, z });
    const strap = standard(0xf2b01e, 0.6);
    if (kind === 'flatbed-timber') {
        const bark = standard(0x6a4a30, 0.95), cut = standard(0xd9b98a, 0.8);
        for (const zc of [L * 0.27, L * 0.72]) {
            for (let row = 0; row < 4; row++)
                for (let i = 0; i < 6 - row; i++) {
                    const x = (i - (5 - row) / 2) * 0.42, y = 1.8 + row * 0.38;
                    b.cylinder(0.2, 0.2, L * 0.43, bark, { x, y, z: zc, rx: Math.PI / 2 }, 10);
                    for (const s of [-1, 1])
                        b.cylinder(0.19, 0.19, 0.02, cut, { x, y, z: zc + s * L * 0.215, rx: Math.PI / 2 }, 10);
                }
        }
        for (let z = 1.2; z < L - 0.5; z += 2.2)
            b.box(2.6, 0.04, 0.08, strap, { y: 3.4, z });
    }
    else if (kind === 'flatbed-steel') {
        const steel = standard(0x9aa1a8, 0.35, 0.85);
        for (let k = 0; k < 3; k++) {
            const z = 1.6 + k * ((L - 3) / 2);
            b.add(new THREE.TorusGeometry(0.62, 0.42, 14, 28), steel, { y: 2.66, z, ry: Math.PI / 2 });
            b.box(1.6, 0.3, 1.6, standard(0x6b5640, 0.9), { y: 1.73, z });
            b.box(0.06, 2.3, 0.08, strap, { y: 2.6, z });
        }
    }
    else {
        const pipe = standard(0x4a4f55, 0.45, 0.7);
        for (let row = 0; row < 3; row++)
            for (let i = 0; i < 5; i++)
                b.cylinder(0.22, 0.22, L - 0.4, pipe, { x: (i - 2) * 0.47, y: 1.8 + row * 0.42, z: MID, rx: Math.PI / 2 }, 12);
        for (let z = 1.0; z < L - 0.5; z += 2.4)
            b.box(2.6, 0.04, 0.08, strap, { y: 3.1, z });
    }
    add(b.build(true, true));
    return group;
}
