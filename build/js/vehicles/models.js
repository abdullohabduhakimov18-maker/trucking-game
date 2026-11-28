import * as THREE from 'three';
import { TRAILER_BOX_LENGTH } from '../core/config.js';
import { FONT, MAT, PaintedTexture, PartBuilder, emissive, halo, paint, sideProfile, standard, wheelArch, wheelParts } from '../core/gfx.js';
import { pick } from '../core/math.js';
/** Showroom colours, weighted like American roads: lots of white, black, grey and silver. */
export const CAR_PAINT = [0xf4f4f2, 0xf4f4f2, 0xe8e8e8, 0x16181b, 0x16181b, 0xa7acb2, 0xa7acb2, 0x5b6067, 0x4a4f55, 0x8e1414, 0xb31e1e, 0x1f3f75, 0x2b5aa0, 0x2d4f3a, 0xc9c2b2, 0x6b4a2f, 0x5a6f86, 0xd96a1a];
// ------------------------------------------------------------------ articulated rig
/** Geometry of a cab-over tractor unit, origin on the ground at the cab's centre of motion; faces -Z. */
export function tractorBody(color) {
    const body = paint(color);
    const b = new PartBuilder();
    // Cab shell: a side profile with a slightly raked windscreen, extruded across the width.
    b.add(sideProfile([[0.7, 1.05], [3.02, 1.05], [3.1, 1.45], [3.06, 2.25], [2.98, 3.62], [2.86, 3.93], [0.7, 3.93]], 2.48, 0.07), body, { z: 0 });
    // Roof deflector.
    b.add(sideProfile([[0.72, 3.9], [2.72, 3.9], [2.35, 4.22], [1.1, 4.42], [0.72, 4.4]], 2.4, 0.06), body);
    // Windscreen and side glass.
    b.box(2.24, 1.18, 0.04, MAT.glass, { y: 2.98, z: -3.03, rx: 0.05 }, 0.02);
    for (const s of [-1, 1]) {
        b.box(0.03, 0.82, 1.05, MAT.glass, { x: s * 1.245, y: 3.05, z: -2.35 });
        b.box(0.03, 0.5, 0.38, MAT.glass, { x: s * 1.245, y: 2.95, z: -1.35 });
        // Mirror arm and housing.
        b.box(0.32, 0.05, 0.05, MAT.plastic, { x: s * 1.38, y: 3.35, z: -2.86 });
        b.box(0.12, 0.62, 0.3, MAT.plastic, { x: s * 1.56, y: 3.05, z: -2.84 }, 0.04);
        b.box(0.02, 0.52, 0.22, MAT.chrome, { x: s * 1.56, y: 3.05, z: -2.67 });
        // Steps, fuel tank, side skirt.
        b.box(0.5, 0.06, 0.55, MAT.aluminium, { x: s * 1.05, y: 0.62, z: -2.05 });
        b.box(0.5, 0.06, 0.55, MAT.aluminium, { x: s * 1.05, y: 0.95, z: -2.05 });
        b.cylinder(0.33, 0.33, 1.4, MAT.aluminium, { x: s * 1.0, y: 0.82, z: -0.55, rx: Math.PI / 2 }, 20);
        b.box(0.08, 0.5, 1.5, body, { x: s * 1.22, y: 0.82, z: 0.8 }, 0.03);
        // Headlamp clusters and indicators.
        b.box(0.5, 0.2, 0.05, MAT.headLight, { x: s * 0.92, y: 1.27, z: -3.13 }, 0.02);
        b.box(0.14, 0.12, 0.05, MAT.amber, { x: s * 1.2, y: 1.27, z: -3.12 });
        // Drive-axle mudguards.
        b.box(0.7, 0.08, 2.5, MAT.plastic, { x: s * 1.0, y: 1.18, z: 1.5 });
        b.box(0.6, 0.55, 0.03, MAT.rubber, { x: s * 1.0, y: 0.6, z: 2.85 });
        // Exhaust stack and air intake.
        b.cylinder(0.11, 0.11, 2.4, MAT.chrome, { x: s * 1.08, y: 3.0, z: -0.55 }, 14);
    }
    // Grille with chrome slats, bumper and sun visor.
    b.box(1.76, 1.0, 0.05, MAT.plastic, { y: 1.78, z: -3.12 });
    for (let i = 0; i < 5; i++)
        b.box(1.66, 0.04, 0.04, MAT.chrome, { y: 1.4 + i * 0.19, z: -3.15 });
    b.box(2.56, 0.46, 0.34, standard(0x3a3d42, 0.55, 0.2), { y: 0.84, z: -3.06 }, 0.08);
    b.box(2.36, 0.08, 0.42, MAT.plastic, { y: 3.68, z: -3.02, rx: -0.25 });
    for (let i = -2; i <= 2; i++)
        b.box(0.1, 0.06, 0.04, MAT.amber, { x: i * 0.4, y: 3.98, z: -2.88 });
    // Chassis frame, fifth wheel and air tanks.
    b.box(1.0, 0.3, 7.2, MAT.chassis, { y: 0.92, z: 0.55 });
    b.box(1.5, 0.14, 1.5, MAT.chassis, { y: 1.22, z: 2.2 });
    b.cylinder(0.14, 0.14, 1.1, MAT.steel, { x: 0, y: 0.75, z: 0.2, rz: Math.PI / 2 }, 12);
    // Front wheel arches.
    for (const s of [-1, 1])
        b.add(wheelArch(0.53, 0.46), MAT.arch, { x: s * 1.08, y: 0.53, z: -2.25 });
    // Doors: shut lines, handles and grab rails.
    for (const s of [-1, 1]) {
        for (const z of [-2.96, -0.88])
            b.box(0.012, 2.05, 0.03, MAT.plastic, { x: s * 1.252, y: 2.4, z });
        b.box(0.012, 0.03, 2.05, MAT.plastic, { x: s * 1.252, y: 1.4, z: -1.92 });
        b.box(0.04, 0.05, 0.22, MAT.chrome, { x: s * 1.27, y: 2.35, z: -1.1 }, 0.02);
        b.cylinder(0.022, 0.022, 1.1, MAT.chrome, { x: s * 1.28, y: 2.25, z: -0.72 }, 8);
        // Cab side extenders that close the gap to the trailer.
        b.box(0.06, 1.7, 0.95, body, { x: s * 1.22, y: 3.2, z: -0.25 }, 0.02);
        // Fuel tank straps.
        for (const z of [-1.05, -0.05])
            b.cylinder(0.345, 0.345, 0.05, MAT.chassis, { x: s * 1.0, y: 0.82, z, rx: Math.PI / 2 }, 20);
        // Battery box and air tank on the frame.
        if (s > 0)
            b.box(0.5, 0.45, 0.6, MAT.chassis, { x: 1.0, y: 0.85, z: 0.75 }, 0.03);
        else
            b.cylinder(0.16, 0.16, 0.8, MAT.aluminium, { x: -0.95, y: 0.85, z: 0.75, rx: Math.PI / 2 }, 14);
    }
    // Windscreen surround, wipers, roof horns and lamp bar.
    b.box(2.38, 1.3, 0.03, MAT.plastic, { y: 2.98, z: -3.0, rx: 0.05 }, 0.04);
    for (const x of [-0.55, 0.45])
        b.box(0.9, 0.03, 0.03, MAT.plastic, { x, y: 2.47, z: -3.07, rz: x < 0 ? 0.12 : -0.12 });
    for (const s of [-1, 1])
        b.cylinder(0.05, 0.11, 0.6, MAT.chrome, { x: s * 0.35, y: 4.5, z: -1.3, rx: Math.PI / 2 }, 12);
    b.box(1.3, 0.14, 0.18, MAT.plastic, { y: 4.48, z: -2.4 }, 0.03);
    for (const x of [-0.45, -0.15, 0.15, 0.45])
        b.cylinder(0.07, 0.07, 0.06, MAT.headLight, { x, y: 4.48, z: -2.5, rx: Math.PI / 2 }, 12);
    // Badge and number plate.
    b.cylinder(0.12, 0.12, 0.03, MAT.chrome, { y: 2.38, z: -3.08, rx: Math.PI / 2 }, 20);
    b.add(new THREE.PlaneGeometry(0.31, 0.155), plateMaterial('LGM-777'), { y: 0.84, z: -3.24, ry: Math.PI });
    // Catwalk plate behind the cab.
    b.box(1.4, 0.04, 0.6, MAT.aluminium, { y: 1.4, z: 0.95 });
    return b;
}
/** Wheel positions of the tractor: [x, z, isSteered]. */
export const TRACTOR_WHEELS = [
    [-1.08, -2.25, true], [1.08, -2.25, true], [-0.98, 0.85, false], [0.98, 0.85, false], [-0.98, 2.2, false], [0.98, 2.2, false],
];
/** Rear face of the trailer box, metres behind the kingpin. */
export const TRAILER_REAR_Z = TRAILER_BOX_LENGTH - 0.2;
export const TRAILER_WHEELS = [
    [-1.0, TRAILER_REAR_Z - 2.35], [1.0, TRAILER_REAR_Z - 2.35], [-1.0, TRAILER_REAR_Z - 1.05], [1.0, TRAILER_REAR_Z - 1.05],
];
/** The livery printed on a trailer's sides, with panel seams. */
export function paintTrailerSide(tex, brand, line, accent) {
    tex.paint((ctx, w, h) => {
        ctx.fillStyle = '#f1f0ec';
        ctx.fillRect(0, 0, w, h);
        for (let x = 0; x < w; x += w / 22) {
            ctx.fillStyle = 'rgba(0,0,0,.07)';
            ctx.fillRect(x, 0, 2, h);
            ctx.fillStyle = 'rgba(255,255,255,.5)';
            ctx.fillRect(x + 2, 0, 1, h);
        }
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, 'rgba(255,255,255,.25)');
        g.addColorStop(1, 'rgba(0,0,0,.12)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = accent;
        ctx.fillRect(0, h * 0.7, w, h * 0.13);
        ctx.fillStyle = '#1f2a24';
        ctx.font = FONT(900, 92);
        ctx.fillText(brand, 60, h * 0.44);
        ctx.font = FONT(600, 34);
        ctx.fillText(line, 64, h * 0.6);
        ctx.fillStyle = 'rgba(40,30,20,.12)';
        ctx.fillRect(0, h * 0.92, w, h * 0.08); // road grime
    });
}
/** Draws the logistmate.uz wordmark: dark "logist", accent "mate", and the ".uz" domain. */
export function drawLogistmateWordmark(ctx, x, baseline, size) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = FONT(900, size);
    const parts = [['logist', '#13294b'], ['mate', '#f26b1d'], ['.uz', '#13294b']];
    let cx = x;
    // A forward chevron mark ahead of the name.
    ctx.fillStyle = '#f26b1d';
    const m = size * 0.62;
    ctx.beginPath();
    ctx.moveTo(cx, baseline - m * 1.05);
    ctx.lineTo(cx + m * 0.55, baseline - m * 1.05);
    ctx.lineTo(cx + m * 1.05, baseline - m * 0.52);
    ctx.lineTo(cx + m * 0.55, baseline);
    ctx.lineTo(cx, baseline);
    ctx.lineTo(cx + m * 0.5, baseline - m * 0.52);
    ctx.closePath();
    ctx.fill();
    cx += m * 1.35;
    for (const [text, colour] of parts) {
        ctx.fillStyle = colour;
        ctx.font = FONT(text === '.uz' ? 700 : 900, text === '.uz' ? size * 0.8 : size);
        ctx.fillText(text, cx, baseline);
        cx += ctx.measureText(text).width;
    }
}
/** Trailer sides in logistmate.uz livery. */
export function paintLogistmateSide(tex, cargo) {
    tex.paint((ctx, w, h) => {
        ctx.fillStyle = '#f6f6f3';
        ctx.fillRect(0, 0, w, h);
        for (let x = 0; x < w; x += w / 22) {
            ctx.fillStyle = 'rgba(0,0,0,.06)';
            ctx.fillRect(x, 0, 2, h);
            ctx.fillStyle = 'rgba(255,255,255,.5)';
            ctx.fillRect(x + 2, 0, 1, h);
        }
        // Orange and navy sweep along the lower edge.
        ctx.fillStyle = '#13294b';
        ctx.beginPath();
        ctx.moveTo(0, h * 0.8);
        ctx.lineTo(w, h * 0.66);
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#f26b1d';
        ctx.beginPath();
        ctx.moveTo(0, h * 0.76);
        ctx.lineTo(w, h * 0.62);
        ctx.lineTo(w, h * 0.66);
        ctx.lineTo(0, h * 0.8);
        ctx.closePath();
        ctx.fill();
        drawLogistmateWordmark(ctx, 56, h * 0.52, 100);
        if (cargo) {
            ctx.fillStyle = '#fff';
            ctx.font = FONT(700, 26);
            ctx.textAlign = 'right';
            ctx.fillText(cargo.toUpperCase(), w - 40, h * 0.93);
        }
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, 'rgba(255,255,255,.18)');
        g.addColorStop(1, 'rgba(0,0,0,.08)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
    });
}
/** A Colorado number plate: white over a green mountain band, "COLORADO" across the top. */
export function plateMaterial(text) {
    const tex = new PaintedTexture(256, 128, (ctx, w, h) => {
        ctx.fillStyle = '#f4f6f2';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#1f6b3a';
        ctx.beginPath();
        ctx.moveTo(0, 30);
        for (let x = 0; x <= w; x += 16)
            ctx.lineTo(x, 30 - (Math.sin(x * 0.07) * 0.5 + 0.5) * 16 - (x % 48 === 0 ? 6 : 0));
        ctx.lineTo(w, 0);
        ctx.lineTo(0, 0);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = FONT(800, 18);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('COLORADO', w / 2, 13);
        ctx.fillStyle = '#1f6b3a';
        ctx.font = FONT(800, 62);
        ctx.fillText(text, w / 2, 80);
        ctx.strokeStyle = '#1f6b3a';
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, w - 4, h - 4);
    });
    return new THREE.MeshStandardMaterial({ map: tex.texture, roughness: 0.4, metalness: 0.2 });
}
/** Parts that belong only on a box-bodied trailer: corner tape, roof rails, door hinges and locking bars. */
export function boxRearParts(b) {
    const R = TRAILER_REAR_Z;
    const red = standard(0xd01b1b, 0.35, 0.1), white = standard(0xf3f3f3, 0.35, 0.1);
    for (const s of [-1, 1]) {
        for (let y = 1.6, k = 0; y < 4.1; y += 0.5, k++)
            b.box(0.06, 0.48, 0.012, k % 2 ? red : white, { x: s * 1.24, y: y + 0.25, z: R + 0.015 });
        b.box(0.06, 0.08, R + 0.2, MAT.aluminium, { x: s * 1.29, y: 4.39, z: R / 2 - 0.1 });
        for (const y of [1.9, 2.9, 3.9])
            b.box(0.12, 0.16, 0.06, MAT.steel, { x: s * 1.23, y, z: R + 0.03 });
    }
    for (const x of [-0.95, -0.35, 0.35, 0.95]) {
        b.cylinder(0.025, 0.025, 2.6, MAT.chrome, { x, y: 2.9, z: R + 0.05 }, 8);
        b.box(0.08, 0.22, 0.05, MAT.steel, { x, y: 2.5, z: R + 0.06 });
    }
    return b;
}
/** Trailer geometry minus its box body, origin at the kingpin; extends along +Z. */
export function trailerChassis() {
    const b = new PartBuilder();
    const R = TRAILER_REAR_Z;
    const red = standard(0xd01b1b, 0.35, 0.1), white = standard(0xf3f3f3, 0.35, 0.1);
    b.box(2.5, 0.28, R - 0.1, MAT.chassis, { y: 1.28, z: (R - 0.1) / 2 });
    for (const x of [-0.45, 0.45])
        b.box(0.14, 0.32, R - 0.4, MAT.chassis, { x, y: 1.08, z: R / 2 }); // main rails
    for (const s of [-1, 1]) {
        b.box(0.04, 0.55, 4.6, standard(0xdedede, 0.6), { x: s * 1.27, y: 1.0, z: 4.6 }); // side skirt
        b.box(0.09, 1.0, 0.09, MAT.steel, { x: s * 0.9, y: 0.72, z: 2.2 }); // landing legs
        b.box(0.28, 0.06, 0.28, MAT.steel, { x: s * 0.9, y: 0.22, z: 2.2 });
        b.box(0.55, 0.5, 0.03, MAT.rubber, { x: s * 1.0, y: 0.55, z: R + 0.05 }); // mud flaps
        b.box(0.32, 0.16, 0.05, MAT.tailLight, { x: s * 0.95, y: 1.05, z: R + 0.06 }, 0.02);
        b.box(0.14, 0.14, 0.05, MAT.amber, { x: s * 1.18, y: 1.05, z: R + 0.06 });
        for (let z = 0.8; z < R - 0.5; z += 1.9)
            b.box(0.05, 0.07, 0.05, MAT.amber, { x: s * 1.31, y: 1.47, z }); // side markers
        // Red and white reflective contour tape along the lower edge and up the rear corners.
        for (let z = 0.2, k = 0; z < R - 0.4; z += 0.5, k++)
            b.box(0.012, 0.06, 0.48, k % 2 ? red : white, { x: s * 1.306, y: 1.6, z: z + 0.25 });
    }
    b.box(2.4, 0.14, 0.14, standard(0xd0a000, 0.5, 0.3), { y: 0.62, z: R - 0.05 }); // underride bar
    b.box(2.2, 0.12, 0.08, MAT.chassis, { y: 0.98, z: R + 0.03 }); // light bar
    b.add(new THREE.PlaneGeometry(0.31, 0.155), plateMaterial('LGM-777'), { y: 0.8, z: R + 0.09 });
    return b;
}
export function trailerBodyMaterials(side) {
    const sideMat = new THREE.MeshStandardMaterial({ map: side, roughness: 0.42, metalness: 0.15 });
    const plain = standard(0xeeeeea, 0.45, 0.15);
    const back = new PaintedTexture(256, 256, (ctx, w, h) => {
        ctx.fillStyle = '#e9e8e3';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(0,0,0,.25)';
        ctx.fillRect(w / 2 - 2, 0, 4, h);
        for (const x of [w * 0.25, w * 0.75]) {
            ctx.fillStyle = '#8b8e92';
            ctx.fillRect(x - 4, 10, 8, h - 20);
        }
        for (let x = 0; x < w; x += 16) {
            ctx.fillStyle = x % 32 ? '#d71f1f' : '#f4f4f4';
            ctx.fillRect(x, h - 18, 16, 18);
        }
    });
    return [sideMat, sideMat, plain, plain, plain, new THREE.MeshStandardMaterial({ map: back.texture, roughness: 0.5 })];
}
const PROFILES = {
    sedan: {
        lower: [[-2.3, 0.3], [2.25, 0.3], [2.33, 0.55], [2.25, 0.78], [1.2, 0.9], [-1.65, 0.95], [-2.28, 0.9], [-2.35, 0.55]],
        cabin: [[1.18, 0.88], [0.25, 1.4], [-0.95, 1.43], [-1.65, 0.93]], width: 1.82, wheelbase: 2.75, r: 0.33, front: 2.33,
    },
    hatch: {
        lower: [[-1.95, 0.3], [1.95, 0.3], [2.03, 0.55], [1.95, 0.8], [1.0, 0.92], [-1.9, 0.98], [-2.02, 0.55]],
        cabin: [[1.0, 0.9], [0.15, 1.42], [-1.75, 1.42], [-1.92, 0.96]], width: 1.76, wheelbase: 2.5, r: 0.31, front: 2.03,
    },
    suv: {
        lower: [[-2.35, 0.38], [2.3, 0.38], [2.4, 0.7], [2.3, 1.02], [1.35, 1.12], [-2.3, 1.15], [-2.42, 0.7]],
        cabin: [[1.33, 1.1], [0.6, 1.72], [-2.1, 1.75], [-2.32, 1.13]], width: 1.95, wheelbase: 2.85, r: 0.38, front: 2.4,
    },
    pickup: {
        lower: [[-2.85, 0.45], [2.75, 0.45], [2.86, 0.78], [2.78, 1.14], [1.65, 1.24], [-2.82, 1.24], [-2.9, 0.78]],
        cabin: [[1.6, 1.2], [0.9, 1.9], [-0.55, 1.92], [-0.72, 1.22]], width: 2.02, wheelbase: 3.65, r: 0.42, front: 2.86,
    },
    taxi: {
        lower: [[-2.3, 0.3], [2.25, 0.3], [2.33, 0.55], [2.25, 0.78], [1.2, 0.9], [-1.65, 0.95], [-2.28, 0.9], [-2.35, 0.55]],
        cabin: [[1.18, 0.88], [0.25, 1.4], [-0.95, 1.43], [-1.65, 0.93]], width: 1.82, wheelbase: 2.75, r: 0.33, front: 2.33,
    },
    police: {
        lower: [[-2.45, 0.32], [2.4, 0.32], [2.48, 0.58], [2.4, 0.82], [1.3, 0.94], [-1.75, 0.98], [-2.42, 0.93], [-2.5, 0.58]],
        cabin: [[1.25, 0.92], [0.3, 1.45], [-1.0, 1.48], [-1.75, 0.96]], width: 1.88, wheelbase: 2.95, r: 0.34, front: 2.48,
    },
    van: {
        lower: [[-2.6, 0.38], [2.55, 0.38], [2.65, 0.7], [2.6, 1.05], [2.0, 1.15], [-2.6, 1.15], [-2.66, 0.7]],
        cabin: [[2.0, 1.12], [1.25, 1.9], [-2.6, 2.05], [-2.6, 1.13]], width: 1.98, wheelbase: 3.3, r: 0.36, front: 2.65,
    },
};
const PLATE_LETTERS = 'ABCDEFGHKLMNPSTXYZ';
const randomPlate = () => { const L = () => PLATE_LETTERS[Math.floor(Math.random() * PLATE_LETTERS.length)]; return `${L()}${L()}${L()}-${100 + Math.floor(Math.random() * 899)}`; };
/** Adds halos at given positions and returns them. */
function halos(group, color, size, points) {
    return points.map(([x, y, z]) => { const h = halo(color, size); h.position.set(x, y, z); group.add(h); return h; });
}
let alloy = null, dish = null;
/**
 * A passenger vehicle: sedan, hatchback, SUV, pickup, cargo van, yellow cab or police cruiser.
 * Extruded, smoothed body sides; body-coloured pillars and roof so the glass reads as windows;
 * belt-line trim, door shuts, handles and mirrors; shaped light clusters; five-spoke alloys;
 * bumpers, plates and underbody.
 */
export function buildCar(kind = pick(['sedan', 'sedan', 'sedan', 'hatch', 'suv', 'suv', 'suv', 'pickup', 'pickup', 'van', 'taxi']), lite = false) {
    const p = PROFILES[kind];
    const colour = kind === 'van' ? pick([0xf4f4f2, 0xe8e8e8, 0x1f3f75, 0xa7acb2]) : kind === 'taxi' ? 0xf2b705 : kind === 'police' ? 0x111214 : pick(CAR_PAINT);
    const body = paint(colour);
    const brake = MAT.tailLight.clone();
    alloy ?? (alloy = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, roughness: 0.25, metalness: 0.9 }));
    dish ?? (dish = new THREE.MeshStandardMaterial({ color: 0x2a2c2f, roughness: 0.5, metalness: 0.6 }));
    const b = new PartBuilder();
    b.plain = lite;
    b.add(sideProfile(p.lower, p.width, 0.14, lite ? 1 : 2), body);
    b.add(sideProfile(p.cabin, p.width - 0.2, 0.08, lite ? 0 : 1), MAT.glass);
    const roofTop = Math.max(...p.cabin.map(([, y]) => y));
    const roofFront = p.cabin[1][0], roofBack = p.cabin[2][0];
    b.box(p.width - 0.22, 0.08, roofFront - roofBack - 0.1, body, { y: roofTop - 0.01, z: -(roofFront + roofBack) / 2 }, 0.035);
    const f = p.front, back = Math.min(...p.lower.map(([x]) => x));
    const beltY = p.cabin[0][1];
    const lightY = p.lower[3][1] - 0.1;
    const half = p.width / 2;
    /** A strut along the glasshouse from profile point a to b (x forward, y up). */
    const strut = (a, c, x, thick, mat) => {
        const dy = c[1] - a[1], dz = -(c[0] - a[0]);
        const len = Math.hypot(dy, dz);
        b.box(0.08, thick, len, mat, { x, y: (a[1] + c[1]) / 2, z: -(a[0] + c[0]) / 2, rx: Math.atan2(-dy, dz) }, 0.02);
    };
    for (const s of [-1, 1]) {
        const px = s * (half - 0.1);
        // Pillars: A at the windscreen, B mid-door, C at the back (a broad panel on sedans and SUVs).
        strut(p.cabin[0], p.cabin[1], px, 0.09, body);
        strut(p.cabin[2], p.cabin[3], px, kind === 'hatch' ? 0.2 : kind === 'pickup' ? 0.1 : 0.32, body);
        if (kind === 'van') {
            // Cargo van: steel sides behind the front doors.
            const z0 = -(p.cabin[1][0] - 0.75), z1 = -p.cabin[3][0];
            b.box(0.05, roofTop - beltY - 0.06, z1 - z0, body, { x: s * (half - 0.06), y: (roofTop + beltY) / 2, z: (z0 + z1) / 2 }, 0.02);
        }
        else {
            b.box(0.07, roofTop - beltY - 0.04, 0.1, body, { x: px, y: (roofTop + beltY) / 2, z: -((roofFront + roofBack) / 2 - 0.1) });
        }
        // Belt-line trim under the side windows.
        b.box(0.03, 0.035, p.cabin[0][0] - p.cabin[3][0], kind === 'police' || kind === 'taxi' ? MAT.plastic : MAT.chrome, { x: s * (half - 0.02), y: beltY + 0.01, z: -(p.cabin[0][0] + p.cabin[3][0]) / 2 });
        // Door shuts, handles and mirrors.
        const doors = kind === 'hatch' ? [0.85, -0.45] : kind === 'pickup' ? [1.55, 0.35, -0.75] : kind === 'van' ? [1.6, 0.6] : [1.05, -0.2, -1.4];
        for (const dz of doors)
            b.box(0.012, beltY - 0.42, 0.02, MAT.plastic, { x: s * (half + 0.002), y: (beltY + 0.42) / 2, z: -dz });
        for (const dz of doors.slice(0, -1))
            b.box(0.03, 0.035, 0.16, MAT.chrome, { x: s * (half + 0.01), y: beltY - 0.12, z: -(dz - 0.25) }, 0.01);
        b.box(0.1, 0.12, 0.22, body, { x: s * (half + 0.06), y: beltY + 0.1, z: -p.cabin[0][0] + 0.3 }, 0.04);
        b.box(0.02, 0.09, 0.18, MAT.glass, { x: s * (half + 0.115), y: beltY + 0.1, z: -p.cabin[0][0] + 0.32 });
        // Lights: a sculpted headlamp with a running-light strip, wraparound tail lamps.
        b.box(0.5, 0.13, 0.08, MAT.headLight, { x: s * (half - 0.34), y: lightY, z: -f + 0.07 }, 0.04);
        b.box(0.42, 0.025, 0.04, MAT.headLight, { x: s * (half - 0.34), y: lightY - 0.09, z: -f + 0.05 });
        b.box(0.07, 0.07, 0.04, MAT.amber, { x: s * (half - 0.07), y: lightY, z: -f + 0.1 });
        b.box(0.46, 0.15, 0.07, brake, { x: s * (half - 0.3), y: lightY + 0.06, z: -back - 0.05 }, 0.03);
        b.box(0.06, 0.15, 0.3, brake, { x: s * (half - 0.03), y: lightY + 0.06, z: -back - 0.12 }, 0.02);
        // Wheels: five-spoke alloys on a dark dish, under black arch liners.
        for (const z of [-p.wheelbase / 2, p.wheelbase / 2]) {
            const wx = s * (half - 0.13), wz = z - 0.1;
            if (lite) {
                // Parked cars: a plain tyre and wheel face, a fraction of the triangles.
                b.cylinder(p.r, p.r, 0.22, MAT.tyre, { x: wx, y: p.r, z: wz, rz: Math.PI / 2 }, 14);
                b.cylinder(p.r * 0.62, p.r * 0.62, 0.012, alloy, { x: wx + s * 0.115, y: p.r, z: wz, rz: Math.PI / 2 }, 14);
                b.add(wheelArch(p.r, 0.26), MAT.arch, { x: wx, y: p.r, z: wz });
                continue;
            }
            b.include(wheelParts(p.r, 0.22, false, dish), { x: wx, y: p.r, z: wz });
            for (let k = 0; k < 5; k++) {
                const a = (k / 5) * Math.PI * 2;
                b.box(0.025, p.r * 0.5, 0.07, alloy, { x: wx + s * 0.09, y: p.r + Math.cos(a) * p.r * 0.33, z: wz + Math.sin(a) * p.r * 0.33, rx: a }, 0.01);
            }
            b.cylinder(p.r * 0.62, p.r * 0.62, 0.012, alloy, { x: wx + s * 0.1, y: p.r, z: wz, rz: Math.PI / 2 }, 24);
            b.add(wheelArch(p.r, 0.26), MAT.arch, { x: wx, y: p.r, z: wz });
        }
    }
    // Grille, bumpers, plates and underbody.
    const grille = kind === 'pickup' ? 0.6 : 0.42;
    b.box(p.width * grille, kind === 'pickup' ? 0.3 : 0.14, 0.04, MAT.plastic, { y: lightY - 0.02, z: -f + 0.04 }, 0.02);
    b.box(p.width * grille, 0.02, 0.045, MAT.chrome, { y: lightY + 0.05, z: -f + 0.035 });
    const bumper = kind === 'pickup' ? MAT.chrome : MAT.plastic;
    b.box(p.width - 0.08, 0.2, 0.15, bumper, { y: p.lower[0][1] + 0.12, z: -f + 0.06 }, 0.06);
    b.box(p.width - 0.08, 0.2, 0.15, bumper, { y: p.lower[0][1] + 0.12, z: -back - 0.06 }, 0.06);
    const plate = plateMaterial(randomPlate());
    b.add(new THREE.PlaneGeometry(0.31, 0.155), plate, { y: p.lower[0][1] + 0.14, z: -f - 0.04, ry: Math.PI });
    b.add(new THREE.PlaneGeometry(0.31, 0.155), plate, { y: lightY - 0.12, z: -back + 0.0 - 0.13 });
    b.box(p.width - 0.3, 0.12, f - back - 0.4, MAT.chassis, { y: p.lower[0][1] - 0.05, z: -(f + back) / 2 });
    if (kind === 'pickup') {
        // The open bed: a dark liner inside the sides, and a tailgate handle.
        const bedFront = -p.cabin[3][0] + 0.1, bedBack = -back - 0.12;
        b.box(p.width - 0.26, 0.04, bedBack - bedFront, MAT.chassis, { y: p.lower[4][1] - 0.02, z: (bedFront + bedBack) / 2 });
        b.box(0.3, 0.05, 0.03, MAT.chrome, { y: p.lower[4][1] - 0.2, z: -back + 0.02 });
    }
    if (kind === 'taxi') {
        const sign = new PaintedTexture(256, 64, (ctx, w, h) => {
            ctx.fillStyle = '#fffbe6';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#111';
            ctx.font = FONT(900, 44);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('TAXI', w / 2, h / 2 + 2);
        });
        const m = new THREE.MeshStandardMaterial({ map: sign.texture, emissive: 0xffffff, emissiveMap: sign.texture, emissiveIntensity: 0.4 });
        b.box(0.75, 0.24, 0.24, m, { y: roofTop + 0.15, z: -(roofFront + roofBack) / 2 }, 0.03);
        // Checker band.
        const check = paint(0xf4f4f2);
        for (const s of [-1, 1])
            for (let k = 0; k < 12; k++)
                b.box(0.012, 0.06, 0.18, k % 2 ? MAT.plastic : check, { x: s * (half + 0.004), y: beltY - 0.25, z: -1.3 + k * 0.2 });
    }
    if (kind === 'police') {
        // Black-and-white: white doors, light bar on the roof, push bar on the front.
        const white = paint(0xf4f4f2);
        for (const s of [-1, 1])
            b.box(0.03, beltY - 0.4, 2.3, white, { x: s * (half + 0.006), y: (beltY + 0.4) / 2 + 0.02, z: -0.05 }, 0.02);
        b.box(1.2, 0.12, 0.3, MAT.plastic, { y: roofTop + 0.08, z: -(roofFront + roofBack) / 2 }, 0.03);
        b.box(0.5, 0.11, 0.26, emissive(0xff1a1a, 2), { x: -0.32, y: roofTop + 0.17, z: -(roofFront + roofBack) / 2 }, 0.03);
        b.box(0.5, 0.11, 0.26, emissive(0x1a4bff, 2), { x: 0.32, y: roofTop + 0.17, z: -(roofFront + roofBack) / 2 }, 0.03);
        b.box(p.width * 0.6, 0.3, 0.06, MAT.plastic, { y: lightY - 0.05, z: -f - 0.12 }, 0.02);
    }
    const mesh = b.build();
    const hx = half - 0.34;
    return {
        mesh, length: f - back, heavy: false,
        lights: {
            brake,
            head: halos(mesh, 0xfff1dc, 1.3, [[-hx, lightY, -f - 0.1], [hx, lightY, -f - 0.1]]),
            tail: halos(mesh, 0xff2a1a, 0.9, [[-hx, lightY + 0.06, -back + 0.15], [hx, lightY + 0.06, -back + 0.15]]),
        },
    };
}
const BRANDS = [
    ['NORTHLINE', 'Refrigerated logistics', '#1f4e8c'], ['KESTREL', 'Express parcels', '#c0392b'],
    ['GREENWAY', 'Fresh foods', '#2d7a3e'], ['ATLAS', 'Heavy haulage', '#d4a017'], ['MERIDIAN', 'Freight & storage', '#5b2a86'],
];
/** Brake light and halos for a traffic truck centred on its length. */
function truckLights(group, length) {
    const brake = MAT.tailLight.clone();
    group.traverse((o) => { if (o instanceof THREE.Mesh && o.material === MAT.tailLight)
        o.material = brake; });
    return {
        brake,
        head: halos(group, 0xfff1dc, 1.5, [[-0.92, 1.27, -length / 2 - 0.1], [0.92, 1.27, -length / 2 - 0.1]]),
        tail: halos(group, 0xff2a1a, 1.0, [[-0.95, 1.05, length / 2 + 0.1], [0.95, 1.05, length / 2 + 0.1]]),
    };
}
/** A traffic semi: tractor plus box trailer merged into one static model. */
export function buildRig() {
    const [brand, line, accent] = pick(BRANDS);
    const tex = new PaintedTexture(1024, 256);
    paintTrailerSide(tex, brand, line, accent);
    const b = tractorBody(pick([0xf2f2ee, 0x1f3f75, 0x9b1c1c, 0x2d4f3a, 0x8a8f96, 0x1c1e22, 0xd9a400]));
    for (const [x, z] of TRACTOR_WHEELS)
        b.include(wheelParts(0.53, x === -1.08 || x === 1.08 ? 0.38 : 0.6), { x, y: 0.53, z });
    const trailer = trailerChassis();
    for (const [x, z] of TRAILER_WHEELS)
        trailer.include(wheelParts(0.5, 0.55), { x, y: 0.5, z });
    b.include(trailer, { z: 2.2 });
    const group = b.build();
    const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.95, TRAILER_BOX_LENGTH), trailerBodyMaterials(tex.texture));
    box.position.set(0, 2.92, 2.2 + TRAILER_BOX_LENGTH / 2 - 0.2);
    box.castShadow = true;
    group.add(box);
    // Origin is the cab; shift so the model is centred on its length for traffic logic.
    const length = 3.2 + 2.2 + TRAILER_REAR_Z;
    group.children.forEach((c) => { c.position.z -= length / 2 - 3.2; });
    return { mesh: group, length, heavy: true, lights: truckLights(group, length) };
}
/** A rigid box truck. */
export function buildBoxTruck() {
    const [brand, line, accent] = pick(BRANDS);
    const tex = new PaintedTexture(1024, 256);
    paintTrailerSide(tex, brand, line, accent);
    const b = tractorBody(pick([0xf2f2ee, 0x8a8f96, 0x1f3f75]));
    for (const [x, z] of TRACTOR_WHEELS.slice(0, 4))
        b.include(wheelParts(0.5, 0.45), { x, y: 0.5, z: z === 0.85 ? 3.6 : z });
    b.box(2.3, 0.25, 6.6, MAT.chassis, { y: 1.15, z: 2.8 });
    const group = b.build();
    const box = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.7, 6.4), trailerBodyMaterials(tex.texture));
    box.position.set(0, 2.65, 3.0);
    box.castShadow = true;
    group.add(box);
    const length = 9.6;
    group.children.forEach((c) => { c.position.z -= length / 2 - 3.2; });
    return { mesh: group, length, heavy: true, lights: truckLights(group, length) };
}
