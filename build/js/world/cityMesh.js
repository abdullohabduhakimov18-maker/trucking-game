import * as THREE from 'three';
import { AVENUES, DIR_VEC, GATE_HALF, LINES, STREETS, axisOf, inBounds, lineAt, nodePos, rightOf, signalAt, step, } from '../core/city.js';
import { CURB_HEIGHT, LANE_W, ROAD_HALF, SIDEWALK, STOP_LINE } from '../core/config.js';
import { FONT, MAT, PaintedTexture, PartBuilder, emissive, glowTexture, normalMapFromHeight, paint, paintSignPanel, registerWetSurface, signMaterial, standard, tileNoise, } from '../core/gfx.js';
import { fbm } from '../core/noise.js';
import { seededRandom } from '../core/noise.js';
import { broadleafGeometry } from './vegetation.js';
const SHOP_BAND = 4.5; // height of the ground-floor shopfront band
const FLOOR_TILE = { w: 16, h: 14 }; // metres covered by one facade texture tile
// ------------------------------------------------------------------ textures
function asphalt(ctx, w, h, tone = 70) {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const n = (fbm(x * 0.02, y * 0.02, 3) - 0.5) * 22 + (Math.random() - 0.5) * 20;
            const i = (y * w + x) * 4;
            img.data[i] = tone + n;
            img.data[i + 1] = tone + 1 + n;
            img.data[i + 2] = tone + 3 + n;
            img.data[i + 3] = 255;
        }
    ctx.putImageData(img, 0, 0);
}
/** Road between intersections: 14 m wide, texture repeating every 12 m. */
function laneTexture() {
    const tex = new PaintedTexture(512, 440, (ctx, w, h) => {
        asphalt(ctx, w, h);
        const px = (l) => ((l + ROAD_HALF) / (2 * ROAD_HALF)) * w;
        for (const l of [-LANE_W * 1.5, -LANE_W / 2, LANE_W / 2, LANE_W * 1.5]) {
            const g = ctx.createLinearGradient(px(l) - 14, 0, px(l) + 14, 0);
            g.addColorStop(0, 'rgba(0,0,0,0)');
            g.addColorStop(0.5, 'rgba(10,10,10,.22)');
            g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g;
            ctx.fillRect(px(l) - 14, 0, 28, h);
        }
        ctx.fillStyle = 'rgba(232,190,60,.95)';
        ctx.fillRect(px(-0.18) - 3, 0, 6, h);
        ctx.fillRect(px(0.18) - 3, 0, 6, h);
        ctx.fillStyle = 'rgba(235,235,230,.9)';
        for (const l of [-LANE_W, LANE_W])
            ctx.fillRect(px(l) - 3, 0, 6, h * 0.25);
        ctx.fillStyle = 'rgba(25,25,25,.35)';
        ctx.fillRect(0, 0, 6, h);
        ctx.fillRect(w - 6, 0, 6, h); // gutters
    });
    tex.texture.wrapS = THREE.ClampToEdgeWrapping;
    tex.texture.wrapT = THREE.RepeatWrapping;
    return tex.texture;
}
function plainTexture(tone, grid = 0) {
    const tex = new PaintedTexture(256, 256, (ctx, w, h) => {
        asphalt(ctx, w, h, tone);
        if (grid) {
            ctx.strokeStyle = 'rgba(0,0,0,.22)';
            ctx.lineWidth = 2;
            for (let x = 0; x <= w; x += w / grid) {
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, h);
                ctx.stroke();
            }
            for (let y = 0; y <= h; y += h / grid) {
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(w, y);
                ctx.stroke();
            }
        }
    });
    tex.texture.wrapS = tex.texture.wrapT = THREE.RepeatWrapping;
    return tex.texture;
}
const STYLES = [
    { wall: '#7d8a96', glass: '#2b3d4f', cols: 8, rows: 4, frame: '#a9b4bd', metal: 0.5 }, // glass office
    { wall: '#8e4b3a', glass: '#1e2328', cols: 4, rows: 4, frame: '#e9e2d6', metal: 0.05 }, // brick apartments
    { wall: '#cdbfa6', glass: '#263038', cols: 6, rows: 4, frame: '#9d9282', band: '#b3a68e', metal: 0.05 }, // stone offices
    { wall: '#30363d', glass: '#18222c', cols: 8, rows: 4, frame: '#4a535c', metal: 0.6 }, // dark tower
    { wall: '#e3d9c4', glass: '#2a2f35', cols: 5, rows: 4, frame: '#ffffff', metal: 0.05 }, // rendered flats
];
/** One facade style: colour map and a matching night-time lit-window map. */
function facadeMaterial(style, seed) {
    const rnd = seededRandom(seed);
    const lit = [];
    const map = new PaintedTexture(512, 448, (ctx, w, h) => {
        ctx.fillStyle = style.wall;
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 4000; i++) {
            ctx.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},.05)`;
            ctx.fillRect(rnd() * w, rnd() * h, 3, 3);
        }
        if (style === STYLES[1]) {
            ctx.strokeStyle = 'rgba(0,0,0,.14)';
            ctx.lineWidth = 1;
            for (let y = 0; y < h; y += 6) {
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(w, y);
                ctx.stroke();
            }
        }
        const cw = w / style.cols, rh = h / style.rows;
        for (let r = 0; r < style.rows; r++)
            for (let c = 0; c < style.cols; c++) {
                const full = style.metal > 0.3;
                const mx = full ? 4 : cw * 0.2, my = full ? 6 : rh * 0.22;
                const x = c * cw + mx, y = r * rh + my, ww = cw - 2 * mx, hh = rh - 2 * my;
                ctx.fillStyle = style.frame;
                ctx.fillRect(x - 3, y - 3, ww + 6, hh + 6);
                const g = ctx.createLinearGradient(x, y, x + ww, y + hh);
                g.addColorStop(0, style.glass);
                g.addColorStop(0.6, '#5d7286');
                g.addColorStop(1, style.glass);
                ctx.fillStyle = g;
                ctx.fillRect(x, y, ww, hh);
                if (rnd() < 0.35) {
                    ctx.fillStyle = 'rgba(230,225,210,.55)';
                    ctx.fillRect(x, y, ww, hh * (0.2 + rnd() * 0.5));
                } // blinds
                lit.push(rnd() < 0.32);
            }
        if (style.band) {
            ctx.fillStyle = style.band;
            for (let r = 0; r < style.rows; r++)
                ctx.fillRect(0, r * rh, w, 8);
        }
    });
    const night = new PaintedTexture(256, 224, (ctx, w, h) => {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        const cw = w / style.cols, rh = h / style.rows;
        let k = 0;
        for (let r = 0; r < style.rows; r++)
            for (let c = 0; c < style.cols; c++) {
                if (lit[k++]) {
                    ctx.fillStyle = rnd() < 0.5 ? '#ffd9a0' : '#fff1d6';
                    ctx.fillRect(c * cw + cw * 0.22, r * rh + rh * 0.25, cw * 0.56, rh * 0.5);
                }
            }
    });
    for (const t of [map.texture, night.texture])
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return new THREE.MeshStandardMaterial({
        map: map.texture, emissive: 0xffffff, emissiveMap: night.texture, emissiveIntensity: 0,
        roughness: style.metal > 0.3 ? 0.25 : 0.8, metalness: style.metal,
    });
}
function shopMaterial(seed) {
    const rnd = seededRandom(seed);
    const colours = ['#b5302a', '#1f5fa8', '#2d7a3e', '#d9a400', '#5b2a86', '#1c1e22', '#c45a1a', '#0f7d7d'];
    const words = ['CAFÉ', 'PHARMACY', 'BAKERY', 'BOOKS', 'MARKET', 'DELI', 'SHOES', 'BANK', 'FLOWERS', 'HARDWARE', 'PIZZA', 'OPTICIAN'];
    const units = [];
    const map = new PaintedTexture(512, 192, (ctx, w, h) => {
        ctx.fillStyle = '#d8d2c6';
        ctx.fillRect(0, 0, w, h);
        let x = 0;
        while (x < w - 20) {
            const uw = Math.min(w - x, 120 + rnd() * 90);
            units.push([x, uw]);
            const col = colours[Math.floor(rnd() * colours.length)];
            ctx.fillStyle = col;
            ctx.fillRect(x + 4, 10, uw - 8, 34);
            ctx.fillStyle = '#fff';
            ctx.font = FONT(800, 22);
            ctx.textAlign = 'center';
            ctx.fillText(words[Math.floor(rnd() * words.length)], x + uw / 2, 35);
            const g = ctx.createLinearGradient(0, 50, 0, h);
            g.addColorStop(0, '#2c3a44');
            g.addColorStop(1, '#55697a');
            ctx.fillStyle = '#3a3f45';
            ctx.fillRect(x + 6, 50, uw - 12, h - 52);
            ctx.fillStyle = g;
            ctx.fillRect(x + 10, 54, uw - 20, h - 58);
            ctx.fillStyle = '#20262b';
            ctx.fillRect(x + uw * 0.62, 70, uw * 0.22, h - 72); // door
            ctx.fillStyle = 'rgba(255,255,255,.12)';
            ctx.fillRect(x + 14, 58, (uw - 28) * 0.4, 6);
            x += uw;
        }
    });
    const night = new PaintedTexture(256, 96, (ctx, w, h) => {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        for (const [x, uw] of units) {
            if (rnd() < 0.75) {
                ctx.fillStyle = '#ffe2b0';
                ctx.fillRect((x + 10) / 2, 27, (uw - 20) / 2, h - 29);
            }
            ctx.fillStyle = '#ffffff';
            ctx.fillRect((x + 4) / 2, 5, (uw - 8) / 2, 17);
        }
    });
    for (const t of [map.texture, night.texture])
        t.wrapS = THREE.RepeatWrapping;
    return new THREE.MeshStandardMaterial({ map: map.texture, emissive: 0xffffff, emissiveMap: night.texture, emissiveIntensity: 0, roughness: 0.5, metalness: 0.1 });
}
// ------------------------------------------------------------------ geometry helpers
/** Accumulates quads with explicit positions and UVs, then builds one geometry. */
class QuadBatch {
    constructor() {
        this.pos = [];
        this.uv = [];
        this.nrm = [];
        this.idx = [];
    }
    /** Adds a quad from four corners (counter-clockwise seen from the front) with their UVs. */
    quad(p, uv) {
        const base = this.pos.length / 3;
        const [a, b, c] = p;
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const n = Math.hypot(nx, ny, nz) || 1;
        nx /= n;
        ny /= n;
        nz /= n;
        for (let i = 0; i < 4; i++) {
            this.pos.push(...p[i]);
            this.uv.push(...uv[i]);
            this.nrm.push(nx, ny, nz);
        }
        this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    /** Horizontal rectangle at height y, UVs in metres / `scale`. */
    flat(r, y, scale, uvRotate = false) {
        const uv = (x, z) => (uvRotate ? [z / scale, x / scale] : [x / scale, z / scale]);
        this.quad([[r.x0, y, r.z1], [r.x1, y, r.z1], [r.x1, y, r.z0], [r.x0, y, r.z0]], [uv(r.x0, r.z1), uv(r.x1, r.z1), uv(r.x1, r.z0), uv(r.x0, r.z0)]);
    }
    /** Vertical wall from (x0,z0) to (x1,z1), outward normal on the right when looking from 0 to 1 from above... */
    wall(x0, z0, x1, z1, y0, y1, u0, uScale, vOffset, vScale) {
        const len = Math.hypot(x1 - x0, z1 - z0);
        const ua = u0 / uScale, ub = (u0 + len) / uScale;
        const va = (y0 - vOffset) / vScale, vb = (y1 - vOffset) / vScale;
        this.quad([[x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0]], [[ua, va], [ub, va], [ub, vb], [ua, vb]]);
    }
    get empty() { return this.idx.length === 0; }
    build() {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
        g.setIndex(this.idx);
        g.computeBoundingSphere();
        return g;
    }
}
/** The four outward-facing walls of a rectangle, counter-clockwise from above so normals face out. */
function boxWalls(q, r, y0, y1, uScale, vOffset, vScale) {
    q.wall(r.x0, r.z1, r.x1, r.z1, y0, y1, r.x0, uScale, vOffset, vScale); // south face
    q.wall(r.x1, r.z1, r.x1, r.z0, y0, y1, -r.z1, uScale, vOffset, vScale); // east face
    q.wall(r.x1, r.z0, r.x0, r.z0, y0, y1, -r.x1, uScale, vOffset, vScale); // north face
    q.wall(r.x0, r.z0, r.x0, r.z1, y0, y1, r.z0, uScale, vOffset, vScale); // west face
}
function mesh(geo, mat, cast = false, receive = true) {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    return m;
}
/**
 * Renders the whole city: streets with markings and crossings, pavements, buildings with
 * shopfronts and lit windows, street lamps, trees, traffic lights, street-name signs, parks
 * and the warehouse.
 */
export class CityMesh {
    constructor(scene, city) {
        this.city = city;
        this.group = new THREE.Group();
        this.nightMaterials = [];
        this.heads = new Map();
        this.lampGlow = null;
        this.buildStreets();
        this.buildBlocks();
        this.buildBuildings();
        this.buildFurniture();
        this.buildSignals();
        this.buildWarehouse();
        scene.add(this.group);
    }
    buildStreets() {
        const segs = new QuadBatch(), boxes = new QuadBatch(), paint = new QuadBatch();
        for (let a = 0; a < LINES; a++) {
            for (let b = 0; b < LINES - 1; b++) {
                const along0 = lineAt(b) + ROAD_HALF, along1 = lineAt(b + 1) - ROAD_HALF;
                const c = lineAt(a);
                // East-west segment on street a, and north-south segment on avenue a.
                segs.quad([[along0, 0, c + ROAD_HALF], [along1, 0, c + ROAD_HALF], [along1, 0, c - ROAD_HALF], [along0, 0, c - ROAD_HALF]], [[1, along0 / 12], [1, along1 / 12], [0, along1 / 12], [0, along0 / 12]]);
                segs.quad([[c - ROAD_HALF, 0, along1], [c + ROAD_HALF, 0, along1], [c + ROAD_HALF, 0, along0], [c - ROAD_HALF, 0, along0]], [[0, along1 / 12], [1, along1 / 12], [1, along0 / 12], [0, along0 / 12]]);
            }
        }
        for (let i = 0; i < LINES; i++)
            for (let j = 0; j < LINES; j++) {
                const { x, z } = nodePos({ i, j });
                boxes.flat({ x0: x - ROAD_HALF, z0: z - ROAD_HALF, x1: x + ROAD_HALF, z1: z + ROAD_HALF }, 0, 8);
                for (const d of [0, 1, 2, 3]) {
                    if (!inBounds(step({ i, j }, d)))
                        continue;
                    const [dx, dz] = DIR_VEC[d];
                    const [rx, rz] = rightOf(d);
                    // Zebra crossing on each arm.
                    for (let k = -5; k <= 5; k++) {
                        const l = k * 1.2;
                        const cx = x + dx * (ROAD_HALF + 2) + rx * l, cz = z + dz * (ROAD_HALF + 2) + rz * l;
                        const hw = 0.3, hl = 1.6;
                        const ax = Math.abs(dx) > 0 ? hl : hw, az = Math.abs(dz) > 0 ? hl : hw;
                        paint.flat({ x0: cx - ax, z0: cz - az, x1: cx + ax, z1: cz + az }, 0.012, 1);
                    }
                    // Stop line for traffic arriving from this arm (it drives in direction opposite to d, on its right).
                    const arrive = ((d + 2) % 4);
                    const [ax2, az2] = rightOf(arrive);
                    const sx = x + dx * (STOP_LINE - 0.3), sz = z + dz * (STOP_LINE - 0.3);
                    const ex = sx + ax2 * ROAD_HALF, ez = sz + az2 * ROAD_HALF;
                    const t = 0.22;
                    paint.flat({ x0: Math.min(sx, ex) - (Math.abs(dx) > 0 ? t : 0), z0: Math.min(sz, ez) - (Math.abs(dz) > 0 ? t : 0), x1: Math.max(sx, ex) + (Math.abs(dx) > 0 ? t : 0), z1: Math.max(sz, ez) + (Math.abs(dz) > 0 ? t : 0) }, 0.012, 1);
                }
            }
        const laneMat = registerWetSurface(new THREE.MeshStandardMaterial({ map: laneTexture(), normalMap: normalMapFromHeight(128, 2, (u, v) => tileNoise(u, v, 128, 24)), roughness: 0.85 }));
        const boxTex = plainTexture(70);
        boxTex.repeat.set(1, 1);
        const boxMat = registerWetSurface(new THREE.MeshStandardMaterial({ map: boxTex, roughness: 0.85 }));
        const paintMat = registerWetSurface(new THREE.MeshStandardMaterial({ color: 0xe8e8e2, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }));
        this.group.add(mesh(segs.build(), laneMat), mesh(boxes.build(), boxMat), mesh(paint.build(), paintMat));
    }
    buildBlocks() {
        const tops = new QuadBatch(), curbs = new QuadBatch(), grass = new QuadBatch(), paths = new QuadBatch(), yard = new QuadBatch();
        const parkTrees = [];
        const rnd = seededRandom(5);
        for (const b of this.city.blocks) {
            const c = b.curb;
            if (b.kind === 'warehouse') {
                yard.flat({ x0: c.x0 - 0.01, z0: c.z0 - 0.01, x1: c.x1 + 0.01, z1: c.z1 + 0.01 }, 0.01, 6);
                continue;
            }
            tops.flat(c, CURB_HEIGHT, 2.4);
            boxWalls(curbs, c, -0.05, CURB_HEIGHT, 1, 0, 1);
            if (b.kind === 'park') {
                const inner = { x0: c.x0 + SIDEWALK, z0: c.z0 + SIDEWALK, x1: c.x1 - SIDEWALK, z1: c.z1 - SIDEWALK };
                grass.flat(inner, CURB_HEIGHT + 0.01, 6);
                const mx = (c.x0 + c.x1) / 2, mz = (c.z0 + c.z1) / 2;
                paths.flat({ x0: mx - 2, z0: inner.z0, x1: mx + 2, z1: inner.z1 }, CURB_HEIGHT + 0.02, 3);
                paths.flat({ x0: inner.x0, z0: mz - 2, x1: inner.x1, z1: mz + 2 }, CURB_HEIGHT + 0.02, 3);
                for (let k = 0; k < 40; k++) {
                    const x = inner.x0 + 4 + rnd() * (inner.x1 - inner.x0 - 8), z = inner.z0 + 4 + rnd() * (inner.z1 - inner.z0 - 8);
                    if (Math.abs(x - mx) < 5 || Math.abs(z - mz) < 5)
                        continue;
                    parkTrees.push([x, z]);
                }
            }
        }
        const paving = new PaintedTexture(256, 256, (ctx, w, h) => {
            ctx.fillStyle = '#a7a39b';
            ctx.fillRect(0, 0, w, h);
            for (let i = 0; i < 3000; i++) {
                ctx.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},.06)`;
                ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
            }
            ctx.strokeStyle = 'rgba(60,55,50,.45)';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(0, 1);
            ctx.lineTo(w, 1);
            ctx.moveTo(1, 0);
            ctx.lineTo(1, h);
            ctx.stroke();
        }).texture;
        paving.wrapS = paving.wrapT = THREE.RepeatWrapping;
        const grassTex = new PaintedTexture(256, 256, (ctx, w, h) => {
            const img = ctx.createImageData(w, h);
            for (let y = 0; y < h; y++)
                for (let x = 0; x < w; x++) {
                    const n = tileNoise(x, y, w, 12);
                    const i = (y * w + x) * 4;
                    img.data[i] = 70 + n * 40;
                    img.data[i + 1] = 115 + n * 50;
                    img.data[i + 2] = 45 + n * 20;
                    img.data[i + 3] = 255;
                }
            ctx.putImageData(img, 0, 0);
        }).texture;
        grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
        const yardTex = plainTexture(78, 4);
        this.group.add(mesh(tops.build(), registerWetSurface(new THREE.MeshStandardMaterial({ map: paving, roughness: 0.9 }))), mesh(curbs.build(), standard(0x8f8b84, 0.9)), mesh(yard.build(), registerWetSurface(new THREE.MeshStandardMaterial({ map: yardTex, roughness: 0.85 }))));
        if (!grass.empty)
            this.group.add(mesh(grass.build(), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 })), mesh(paths.build(), standard(0xb9a98c, 0.95)));
        this.trees(parkTrees, 1.0);
    }
    buildBuildings() {
        const walls = STYLES.map(() => new QuadBatch());
        const shops = new QuadBatch(), roofs = new QuadBatch(), parapets = new QuadBatch();
        const plant = new PartBuilder();
        const rnd = seededRandom(9);
        for (const b of this.city.buildings) {
            boxWalls(shops, b, CURB_HEIGHT, SHOP_BAND, 12, CURB_HEIGHT, SHOP_BAND - CURB_HEIGHT);
            boxWalls(walls[b.style], b, SHOP_BAND, b.height, FLOOR_TILE.w, SHOP_BAND, FLOOR_TILE.h);
            roofs.flat(b, b.height, 4);
            const inset = { x0: b.x0 + 0.3, z0: b.z0 + 0.3, x1: b.x1 - 0.3, z1: b.z1 - 0.3 };
            boxWalls(parapets, b, b.height, b.height + 0.9, 3, 0, 3);
            // Inner face of the parapet (reverse winding).
            parapets.wall(inset.x0, inset.z1, inset.x0, inset.z0, b.height, b.height + 0.9, 0, 3, 0, 3);
            parapets.wall(inset.x1, inset.z0, inset.x1, inset.z1, b.height, b.height + 0.9, 0, 3, 0, 3);
            parapets.wall(inset.x1, inset.z1, inset.x0, inset.z1, b.height, b.height + 0.9, 0, 3, 0, 3);
            parapets.wall(inset.x0, inset.z0, inset.x1, inset.z0, b.height, b.height + 0.9, 0, 3, 0, 3);
            // Rooftop plant: air-handling units and the odd water tank.
            const units = 1 + Math.floor(rnd() * 3);
            for (let k = 0; k < units; k++) {
                const x = b.x0 + 3 + rnd() * Math.max(0.1, b.x1 - b.x0 - 6), z = b.z0 + 3 + rnd() * Math.max(0.1, b.z1 - b.z0 - 6);
                if (rnd() < 0.2)
                    plant.cylinder(1.4, 1.4, 3, standard(0x6b5a48, 0.8), { x, y: b.height + 2.5, z }, 12);
                else
                    plant.box(2 + rnd() * 2, 1.4, 1.6 + rnd() * 2, MAT.steel, { x, y: b.height + 0.7, z }, 0.05);
            }
        }
        walls.forEach((q, i) => {
            const m = facadeMaterial(STYLES[i], 100 + i);
            this.nightMaterials.push(m);
            const w = mesh(q.build(), m, true, true);
            this.group.add(w);
        });
        const shopMat = shopMaterial(4);
        this.nightMaterials.push(shopMat);
        const roofTex = plainTexture(95, 2);
        this.group.add(mesh(shops.build(), shopMat, true, true), mesh(roofs.build(), new THREE.MeshStandardMaterial({ map: roofTex, roughness: 0.95 })), mesh(parapets.build(), standard(0x9a948a, 0.9), true), plant.build(true, false));
    }
    trees(points, scale) {
        if (!points.length)
            return;
        const geo = broadleafGeometry();
        const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), points.length);
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
        const c = new THREE.Color();
        points.forEach(([x, z], i) => {
            const k = scale * (0.75 + Math.random() * 0.4);
            m.compose(p.set(x, CURB_HEIGHT, z), q.setFromAxisAngle(up, Math.random() * 6.28), s.set(k, k * (0.9 + Math.random() * 0.3), k));
            inst.setMatrixAt(i, m);
            inst.setColorAt(i, c.setHSL(0.2 + Math.random() * 0.1, 0.35, 0.8 + Math.random() * 0.18));
        });
        inst.castShadow = true;
        inst.receiveShadow = true;
        this.group.add(inst);
    }
    /** Street lamps and trees along every pavement. */
    buildFurniture() {
        const lamps = [];
        const trees = [];
        for (let a = 0; a < LINES; a++)
            for (let b = 0; b < LINES - 1; b++) {
                const c = lineAt(a);
                for (let s = lineAt(b) + 26; s < lineAt(b + 1) - 20; s += 34) {
                    for (const side of [-1, 1]) {
                        const off = c + side * (ROAD_HALF + 0.8);
                        const probe = c + side * (ROAD_HALF + 2);
                        // Lamps along east-west street `a` (at x = s) and north-south avenue `a` (at z = s),
                        // with the arm pointing out over the road.
                        if (this.city.isRaised(s, probe))
                            lamps.push([s, off, side > 0 ? Math.PI : 0]);
                        if (this.city.isRaised(probe, s))
                            lamps.push([off, s, side > 0 ? -Math.PI / 2 : Math.PI / 2]);
                        const ts = s + 17;
                        if (ts < lineAt(b + 1) - 14) {
                            const toff = c + side * (ROAD_HALF + 1.7);
                            if (this.city.isRaised(ts, probe))
                                trees.push([ts, toff]);
                            if (this.city.isRaised(probe, ts))
                                trees.push([toff, ts]);
                        }
                    }
                }
            }
        // Lamp: pole with an arm reaching over the road, and an emissive lantern.
        const pole = new PartBuilder()
            .cylinder(0.08, 0.13, 8.5, MAT.galvanised, { y: 4.25 }, 10)
            .box(0.1, 0.1, 2.2, MAT.galvanised, { y: 8.4, z: 1.05 })
            .build().children[0];
        const head = new PartBuilder().box(0.5, 0.14, 0.9, MAT.headLight, { y: 8.32, z: 2.0 }, 0.04).build().children[0];
        for (const part of [pole, head]) {
            const inst = new THREE.InstancedMesh(part.geometry, part.material, lamps.length);
            const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
            lamps.forEach(([x, z, ry], i) => inst.setMatrixAt(i, m.compose(p.set(x, CURB_HEIGHT, z), q.setFromAxisAngle(up, ry), s)));
            inst.castShadow = part === pole;
            this.group.add(inst);
        }
        this.trees(trees, 0.62);
        // Warm halos around each lantern after dark.
        const glowPos = new Float32Array(lamps.length * 3);
        lamps.forEach(([x, z, ry], i) => glowPos.set([x + Math.sin(ry) * 2.0, CURB_HEIGHT + 8.15, z + Math.cos(ry) * 2.0], i * 3));
        const glowGeo = new THREE.BufferGeometry();
        glowGeo.setAttribute('position', new THREE.BufferAttribute(glowPos, 3));
        this.lampGlow = new THREE.Points(glowGeo, new THREE.PointsMaterial({
            map: glowTexture(), color: 0xffd9a0, size: 7, sizeAttenuation: true, transparent: true, opacity: 0,
            depthWrite: false, blending: THREE.AdditiveBlending,
        }));
        this.group.add(this.lampGlow);
    }
    headsFor(i, j, axis) {
        const key = `${((i + j) % 2) * 9 + ((i * 3 + j * 5) % 4)}:${axis}`;
        let h = this.heads.get(key);
        if (!h) {
            h = { red: emissive(0xff2a1a, 0), amber: emissive(0xffa21a, 0), green: emissive(0x22ff88, 0), i, j, axis };
            this.heads.set(key, h);
        }
        return h;
    }
    /** Signal heads on the near-right corner for each approach, plus street-name signs. */
    buildSignals() {
        const poles = new PartBuilder(), lamps = new PartBuilder(), names = new PartBuilder();
        const housing = standard(0x1b1d20, 0.6);
        const disc = new THREE.CylinderGeometry(0.11, 0.11, 0.05, 16).rotateX(Math.PI / 2);
        const nameMats = new Map();
        const nameMat = (name) => {
            let m = nameMats.get(name);
            if (!m) {
                const tex = new PaintedTexture(512, 96, (ctx, w, h) => {
                    paintSignPanel(ctx, w, h, 5);
                    ctx.fillStyle = '#fff';
                    ctx.font = FONT(800, 48);
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(name, w / 2, h / 2 + 3);
                });
                m = signMaterial(tex.texture);
                nameMats.set(name, m);
            }
            return m;
        };
        for (let i = 0; i < LINES; i++)
            for (let j = 0; j < LINES; j++) {
                const { x, z } = nodePos({ i, j });
                for (const d of [0, 1, 2, 3]) {
                    // Traffic arriving travelling in direction d comes from the arm opposite d.
                    const from = step({ i, j }, ((d + 2) % 4));
                    if (!inBounds(from))
                        continue;
                    const [dx, dz] = DIR_VEC[d];
                    const [rx, rz] = rightOf(d);
                    const px = x - dx * (ROAD_HALF + 1.4) + rx * (ROAD_HALF + 1.4), pz = z - dz * (ROAD_HALF + 1.4) + rz * (ROAD_HALF + 1.4);
                    const ry = Math.atan2(-dx, -dz); // the signal faces back towards arriving traffic
                    const h = this.headsFor(i, j, axisOf(d));
                    poles.cylinder(0.09, 0.11, 4.6, MAT.galvanised, { x: px, y: CURB_HEIGHT + 2.3, z: pz }, 10);
                    const local = (lx, ly, lz) => ({ x: px + lx * Math.cos(ry) + lz * Math.sin(ry), y: CURB_HEIGHT + ly, z: pz - lx * Math.sin(ry) + lz * Math.cos(ry), ry });
                    poles.box(0.4, 1.15, 0.28, housing, local(0, 4.3, 0.05), 0.04);
                    poles.box(0.6, 1.35, 0.03, standard(0x111214, 0.7), local(0, 4.3, -0.1));
                    lamps.add(disc, h.red, local(0, 4.67, 0.2));
                    lamps.add(disc, h.amber, local(0, 4.3, 0.2));
                    lamps.add(disc, h.green, local(0, 3.93, 0.2));
                    // Street-name blade on the pole: the cross street's name.
                    const cross = axisOf(d) === 'ew' ? AVENUES[i] : STREETS[j];
                    names.add(new THREE.PlaneGeometry(2.4, 0.45), nameMat(cross), local(0, 3.3, 0.12));
                }
            }
        this.group.add(poles.build(true, false), lamps.build(false, false), names.build(false, false));
    }
    buildWarehouse() {
        const w = this.city.warehouse;
        const h = w.house;
        const b = new PartBuilder();
        const clad = new PaintedTexture(512, 256, (ctx, cw, ch) => {
            ctx.fillStyle = '#c3c9ce';
            ctx.fillRect(0, 0, cw, ch);
            for (let x = 0; x < cw; x += 8) {
                ctx.fillStyle = x % 16 ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.2)';
                ctx.fillRect(x, 0, 4, ch);
            }
            ctx.fillStyle = '#00693e';
            ctx.fillRect(0, 0, cw, 30);
        });
        clad.texture.wrapS = THREE.RepeatWrapping;
        clad.texture.repeat.set(10, 1);
        const wall = new THREE.MeshStandardMaterial({ map: clad.texture, roughness: 0.5, metalness: 0.4 });
        const cx = (h.x0 + h.x1) / 2, cz = (h.z0 + h.z1) / 2;
        b.box(h.x1 - h.x0, 13, h.z1 - h.z0, wall, { x: cx, y: 6.5, z: cz });
        b.box(h.x1 - h.x0 + 0.6, 0.8, h.z1 - h.z0 + 0.6, standard(0x7d8489, 0.5, 0.5), { x: cx, y: 13.3, z: cz });
        // Dock doors with rubber seals along the yard face, and a lamp over each.
        for (let x = h.x0 + 8; x < h.x1 - 6; x += 9) {
            b.box(3.2, 4.0, 0.25, standard(0x6d747b, 0.4, 0.6), { x, y: 2.6, z: h.z1 + 0.05 });
            b.box(3.8, 0.4, 0.5, MAT.rubber, { x, y: 4.8, z: h.z1 + 0.2 });
            b.box(0.3, 0.3, 0.3, MAT.amber, { x: x - 2.2, y: 5.2, z: h.z1 + 0.15 });
        }
        // Fence and gate posts.
        const c = w.block.curb;
        const fence = standard(0x9aa0a6, 0.5, 0.7);
        const run = (x0, z0, x1, z1) => {
            const len = Math.hypot(x1 - x0, z1 - z0);
            b.box(Math.abs(x1 - x0) || 0.06, 2.2, Math.abs(z1 - z0) || 0.06, new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.6, metalness: 0.6, transparent: true, opacity: 0.55 }), { x: (x0 + x1) / 2, y: 1.1, z: (z0 + z1) / 2 });
            for (let s = 0; s <= len; s += 3) {
                const f = s / len;
                b.cylinder(0.05, 0.05, 2.3, fence, { x: x0 + (x1 - x0) * f, y: 1.15, z: z0 + (z1 - z0) * f }, 6);
            }
        };
        run(c.x0 + 0.2, c.z0 + 0.2, c.x0 + 0.2, c.z1 - 0.8);
        run(c.x1 - 0.2, c.z0 + 0.2, c.x1 - 0.2, c.z1 - 0.8);
        run(c.x0 + 0.2, c.z0 + 0.2, c.x1 - 0.2, c.z0 + 0.2);
        run(c.x0 + 0.2, c.z1 - 0.8, w.gateX - GATE_HALF, c.z1 - 0.8);
        run(w.gateX + GATE_HALF, c.z1 - 0.8, c.x1 - 0.2, c.z1 - 0.8);
        for (const gx of [w.gateX - GATE_HALF, w.gateX + GATE_HALF])
            b.box(0.5, 3, 0.5, paint(0x00693e, false), { x: gx, y: 1.5, z: c.z1 - 0.8 });
        // Yard markings: parking bays for trailers.
        for (let x = h.x0 + 8; x < h.x1 - 6; x += 9)
            b.box(0.15, 0.02, 16, standard(0xf0c419, 0.6), { x: x - 2, y: 0.03, z: h.z1 + 8 });
        this.group.add(b.build(true, true));
        const sign = new PaintedTexture(1024, 192, (ctx, sw, sh) => {
            paintSignPanel(ctx, sw, sh, 10);
            ctx.fillStyle = '#fff';
            ctx.font = FONT(900, 92);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('LONG HAUL DISTRIBUTION', sw / 2, sh / 2 + 6);
        });
        const face = new THREE.Mesh(new THREE.PlaneGeometry(36, 6.75), signMaterial(sign.texture));
        face.position.set(cx, 9.2, h.z1 + 0.06);
        this.group.add(face);
    }
    /** Signals change with time; windows and shopfronts light up after dark. */
    update(time, darkness) {
        for (const h of this.heads.values()) {
            const s = signalAt(h.i, h.j, h.axis, time);
            h.red.emissiveIntensity = s === 'red' ? 7 : 0.05;
            h.amber.emissiveIntensity = s === 'amber' ? 7 : 0.05;
            h.green.emissiveIntensity = s === 'green' ? 6 : 0.05;
        }
        for (const m of this.nightMaterials)
            m.emissiveIntensity = darkness * 1.6;
        if (this.lampGlow)
            this.lampGlow.material.opacity = Math.max(0, darkness - 0.2) * 0.9;
    }
}
