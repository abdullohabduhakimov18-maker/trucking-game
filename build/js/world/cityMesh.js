import * as THREE from 'three';
import { AVENUES, DIR_VEC, LINES, STREETS, axisOf, inBounds, lineAt, nodePos, rightOf, signalAt, step, } from '../core/city.js';
import { CURB_HEIGHT, LANE_W, ROAD_HALF, SIDEWALK, STOP_LINE } from '../core/config.js';
import { FONT, MAT, PaintedTexture, PartBuilder, glowTexture, normalMapFromHeight, paintSignPanel, registerWetSurface, signMaterial, standard, tileNoise, } from '../core/gfx.js';
import { fbm } from '../core/noise.js';
import { CAR_PAINT, buildCar } from '../vehicles/models.js';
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
/** The pedestrian symbols: an orange raised hand and a white walking person (MUTCD style). */
function pedTexture(kind) {
    return new PaintedTexture(128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = kind === 'hand' ? '#ff8a1c' : '#f4f7ff';
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (kind === 'hand') {
            // Palm and four fingers, thumb out to the side: drawn as dots, like the LED matrix.
            const pts = [];
            for (let y = 62; y <= 104; y += 7)
                for (let x = 40; x <= 88; x += 7)
                    pts.push([x, y]);
            for (const [fx, top] of [[42, 24], [56, 16], [70, 18], [84, 28]])
                for (let y = top; y < 62; y += 7)
                    pts.push([fx, y]);
            for (const [x, y] of [[33, 66], [26, 58], [20, 50]])
                pts.push([x, y]);
            for (const [x, y] of pts) {
                ctx.beginPath();
                ctx.arc(x, y, 3.1, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        else {
            ctx.beginPath();
            ctx.arc(66, 22, 10, 0, Math.PI * 2);
            ctx.fill();
            ctx.lineWidth = 12;
            ctx.beginPath();
            ctx.moveTo(64, 38);
            ctx.lineTo(58, 74);
            ctx.stroke(); // body
            ctx.beginPath();
            ctx.moveTo(58, 74);
            ctx.lineTo(44, 92);
            ctx.lineTo(36, 112);
            ctx.stroke(); // back leg
            ctx.beginPath();
            ctx.moveTo(58, 74);
            ctx.lineTo(74, 92);
            ctx.lineTo(84, 112);
            ctx.stroke(); // front leg
            ctx.lineWidth = 9;
            ctx.beginPath();
            ctx.moveTo(62, 44);
            ctx.lineTo(46, 60);
            ctx.lineTo(40, 74);
            ctx.stroke(); // arms
            ctx.beginPath();
            ctx.moveTo(62, 44);
            ctx.lineTo(78, 58);
            ctx.lineTo(88, 66);
            ctx.stroke();
        }
    }).texture;
}
/** Black aluminium backplate with the yellow retroreflective border used across the US. */
function backplateTexture() {
    return new PaintedTexture(128, 256, (ctx, w, h) => {
        ctx.fillStyle = '#ffd21a';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#121314';
        ctx.fillRect(10, 10, w - 20, h - 20);
    }).texture;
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
        /** Every tree trunk in town, for collisions. */
        this.trunks = [];
        this.buildStreets();
        this.buildBlocks();
        this.buildBuildings();
        this.buildFurniture();
        this.buildSignals();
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
        const tops = new QuadBatch(), curbs = new QuadBatch(), grass = new QuadBatch(), paths = new QuadBatch(), yard = new QuadBatch(), stalls = new QuadBatch();
        const parkTrees = [];
        const rnd = seededRandom(5);
        for (const b of this.city.blocks) {
            const c = b.curb;
            if (b.kind === 'depot')
                continue; // paved by the depot itself
            const flats = [b.alley, b.lot].filter((f) => !!f);
            if (!flats.length) {
                tops.flat(c, CURB_HEIGHT, 2.4);
                boxWalls(curbs, c, -0.05, CURB_HEIGHT, 1, 0, 1);
            }
            else {
                // Cut the pavement into cells around the alley and car park, which sit at road level.
                const xs = [...new Set([c.x0, c.x1, ...flats.flatMap((f) => [f.x0, f.x1])].map((v) => Math.max(c.x0, Math.min(c.x1, v))))].sort((a, q) => a - q);
                const zs = [...new Set([c.z0, c.z1, ...flats.flatMap((f) => [f.z0, f.z1])].map((v) => Math.max(c.z0, Math.min(c.z1, v))))].sort((a, q) => a - q);
                for (let xi = 0; xi < xs.length - 1; xi++)
                    for (let zi = 0; zi < zs.length - 1; zi++) {
                        const cell = { x0: xs[xi], x1: xs[xi + 1], z0: zs[zi], z1: zs[zi + 1] };
                        if (cell.x1 - cell.x0 < 0.01 || cell.z1 - cell.z0 < 0.01)
                            continue;
                        const mx = (cell.x0 + cell.x1) / 2, mz = (cell.z0 + cell.z1) / 2;
                        if (flats.some((f) => mx > f.x0 && mx < f.x1 && mz > f.z0 && mz < f.z1))
                            yard.flat(cell, 0.012, 6);
                        else {
                            tops.flat(cell, CURB_HEIGHT, 2.4);
                            boxWalls(curbs, cell, -0.05, CURB_HEIGHT, 1, 0, 1);
                        }
                    }
                if (b.alley && b.lot)
                    this.carPark(b.alley, b.lot, stalls, parkTrees);
            }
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
        if (!stalls.empty)
            this.group.add(mesh(stalls.build(), registerWetSurface(new THREE.MeshStandardMaterial({ color: 0xeeeee6, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }))));
        this.parkedCars();
        if (!grass.empty)
            this.group.add(mesh(grass.build(), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 })), mesh(paths.build(), standard(0xb9a98c, 0.95)));
        this.trees(parkTrees, 1.0);
    }
    /** Painted bay lines either side of the alley through a car park, and trees in the strips behind. */
    carPark(alley, lot, stalls, trees) {
        const alongZ = alley.z1 - alley.z0 > alley.x1 - alley.x0;
        const half = alongZ ? (alley.x1 - alley.x0) / 2 : (alley.z1 - alley.z0) / 2;
        const c = alongZ ? (alley.x0 + alley.x1) / 2 : (alley.z0 + alley.z1) / 2;
        const BAY = 2.8, DEPTH = 5.4, W = 0.12;
        const from = (alongZ ? lot.z0 : lot.x0) + 1, to = (alongZ ? lot.z1 : lot.x1) - 1;
        for (const side of [-1, 1]) {
            const n0 = c + side * half, n1 = c + side * (half + DEPTH);
            const lo = Math.min(n0, n1), hi = Math.max(n0, n1);
            for (let a = from; a <= to - BAY / 2 + 0.01; a += BAY) {
                stalls.flat(alongZ ? { x0: lo, x1: hi, z0: a - W / 2, z1: a + W / 2 } : { x0: a - W / 2, x1: a + W / 2, z0: lo, z1: hi }, 0.02, 1);
            }
            // Back line of the bays, then trees in the planted strip behind.
            const back = c + side * (half + DEPTH);
            stalls.flat(alongZ ? { x0: back - W / 2, x1: back + W / 2, z0: from, z1: to } : { x0: from, x1: to, z0: back - W / 2, z1: back + W / 2 }, 0.02, 1);
            const strip = c + side * (half + DEPTH + 4);
            const edge = alongZ ? (side > 0 ? lot.x1 : lot.x0) : (side > 0 ? lot.z1 : lot.z0);
            if (Math.abs(edge - c) > half + DEPTH + 6)
                for (let a = from + 3; a < to - 2; a += 9)
                    trees.push(alongZ ? [strip, a] : [a, strip]);
        }
    }
    /** Parked cars, drawn as instances of a handful of models so hundreds cost a few draw calls. */
    parkedCars() {
        const parked = this.city.parked;
        if (!parked.length)
            return;
        const kinds = ['sedan', 'suv', 'pickup', 'hatch', 'sedan', 'suv', 'van', 'pickup'];
        const templates = kinds.map((k) => buildCar(k, true));
        const groups = templates.map(() => []);
        for (const p of parked)
            groups[p.seed % templates.length].push(p);
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
        templates.forEach((t, k) => {
            const list = groups[k];
            if (!list.length)
                return;
            t.mesh.children.forEach((child) => {
                if (!(child instanceof THREE.Mesh))
                    return;
                // The body paint varies car to car: a white base tinted per instance.
                const mat = child.material;
                const isPaint = mat instanceof THREE.MeshPhysicalMaterial && mat.clearcoat > 0.5 && mat !== MAT.glass;
                const useMat = isPaint ? (() => { const c = mat.clone(); c.color.setHex(0xffffff); return c; })() : mat;
                const inst = new THREE.InstancedMesh(child.geometry, useMat, list.length);
                const tint = new THREE.Color();
                list.forEach((p, i) => {
                    inst.setMatrixAt(i, m.compose(pos.set(p.x, 0, p.z), q.setFromAxisAngle(up, p.heading), one));
                    if (isPaint)
                        inst.setColorAt(i, tint.setHex(CAR_PAINT[p.seed % CAR_PAINT.length]));
                });
                inst.castShadow = false;
                inst.receiveShadow = true;
                this.group.add(inst);
            });
        });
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
        for (const [x, z] of points)
            this.trunks.push({ x, z });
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
            // Unlit lenses keep a dark tint of their colour behind the glass; lit ones glow.
            const lens = (tint, glow) => new THREE.MeshStandardMaterial({ color: tint, emissive: glow, emissiveIntensity: 0, roughness: 0.15, metalness: 0.1 });
            const ped = (kind) => {
                const tex = pedTexture(kind);
                return new THREE.MeshStandardMaterial({ color: 0x050505, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0, roughness: 0.3 });
            };
            h = {
                red: lens(0x3a0b08, 0xff2414), amber: lens(0x3a2606, 0xffa514), green: lens(0x06301e, 0x1affa0),
                glow: { red: [], amber: [], green: [] }, walk: ped('walk'), hand: ped('hand'), i, j, axis,
            };
            this.heads.set(key, h);
        }
        return h;
    }
    /**
     * US mast-arm signals: on the far-right corner of each approach a steel pole carries an arm out over
     * the road with a signal head above each lane, plus a second head on the pole itself. Heads have
     * 12-inch lenses under visors on a backplate with a yellow reflective border. Each corner also has
     * walk / don't-walk signals for both crosswalks, and the cross street's name blade rides the arm.
     */
    buildSignals() {
        const steel = new PartBuilder(), heads = new PartBuilder(), lamps = new PartBuilder(), names = new PartBuilder();
        const pole = standard(0x8d9296, 0.45, 0.6);
        const housing = new THREE.MeshStandardMaterial({ color: 0x141516, roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide });
        const plate = new THREE.MeshStandardMaterial({ map: backplateTexture(), roughness: 0.6, side: THREE.DoubleSide });
        const lensGeo = new THREE.CircleGeometry(0.15, 20);
        const visorGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.3, 14, 1, true, Math.PI / 2, Math.PI).rotateX(Math.PI / 2);
        const pedGeo = new THREE.PlaneGeometry(0.3, 0.3);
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
        const A = ROAD_HALF + 1.6; // corner pole: this far from the centreline both ways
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
                    // Far-right corner, as seen by arriving traffic. Local frame: +z faces that traffic, +x is its right.
                    const px = x + dx * A + rx * A, pz = z + dz * A + rz * A;
                    const ry = Math.atan2(-dx, -dz);
                    const c = Math.cos(ry), sn = Math.sin(ry);
                    const at = (lx, ly, lz, extra = {}) => ({ x: px + lx * c + lz * sn, y: CURB_HEIGHT + ly, z: pz - lx * sn + lz * c, rx: extra.rx ?? 0, ry: ry + (extra.ry ?? 0), rz: extra.rz ?? 0 });
                    const h = this.headsFor(i, j, axisOf(d));
                    // Pole, arm and its brace.
                    steel.cylinder(0.15, 0.2, 7.4, pole, at(0, 3.7, 0), 14);
                    steel.cylinder(0.28, 0.3, 0.25, pole, at(0, 0.12, 0), 14); // base collar
                    const armLen = A + LANE_W * 0.2;
                    steel.cylinder(0.08, 0.12, armLen, pole, at(-armLen / 2, 6.75, 0, { rz: Math.PI / 2 }), 10);
                    steel.cylinder(0.03, 0.03, 3.4, pole, at(-1.6, 7.25, 0, { rz: Math.PI / 2 - 0.3 }), 6);
                    steel.cylinder(0.16, 0.16, 0.12, pole, at(0, 7.45, 0), 14); // cap
                    // A three-lens head with visors and backplate, its centre at local (lx, ly, lz).
                    const head = (lx, ly, lz) => {
                        heads.box(0.44, 1.2, 0.26, housing, at(lx, ly, lz), 0.04);
                        heads.add(new THREE.PlaneGeometry(0.78, 1.5), plate, at(lx, ly, lz - 0.14));
                        [['red', 0.39], ['amber', 0], ['green', -0.39]].forEach(([colour, dy]) => {
                            heads.add(visorGeo, housing, at(lx, ly + dy, lz + 0.28));
                            lamps.add(lensGeo, h[colour], at(lx, ly + dy, lz + 0.135));
                            const g = at(lx, ly + dy, lz + 0.3);
                            h.glow[colour].push(g.x, g.y, g.z);
                        });
                    };
                    // Over each approach lane, hanging from the arm; and one on the pole.
                    for (const lane of [0.5, 1.5]) {
                        const lx = -(A - LANE_W * lane);
                        steel.cylinder(0.03, 0.03, 0.35, pole, at(lx, 6.5, 0), 6); // hanger
                        head(lx, 5.7, 0.05);
                    }
                    steel.box(0.12, 0.3, 0.3, pole, at(-0.22, 3.6, 0.1)); // bracket
                    head(-0.48, 3.6, 0.2);
                    // Walk / don't walk: one head faces across the street ahead (people walking along the cross street's
                    // traffic), one faces back along this street's crosswalk (walking with this approach's traffic).
                    const cross = this.headsFor(i, j, axisOf(d) === 'ew' ? 'ns' : 'ew');
                    const ped = (lx, lz, turn, mats) => {
                        heads.box(0.36, 0.72, 0.24, housing, at(lx, 2.9, lz, { ry: turn }), 0.03);
                        const f = (dy) => {
                            const ox = Math.sin(turn) * 0.125, oz = Math.cos(turn) * 0.125;
                            return at(lx + ox, 2.9 + dy, lz + oz, { ry: turn });
                        };
                        lamps.add(pedGeo, mats.hand, f(0.17));
                        lamps.add(pedGeo, mats.walk, f(-0.17));
                    };
                    ped(-0.05, 0.3, 0, h); // seen from the near corner: people crossing parallel to this approach
                    ped(-0.3, -0.05, -Math.PI / 2, cross); // seen from across the street ahead
                    // Street-name blade for the cross street, on the arm.
                    const crossName = axisOf(d) === 'ew' ? AVENUES[i] : STREETS[j];
                    names.add(new THREE.PlaneGeometry(2.6, 0.48), nameMat(crossName), at(-2.6, 7.2, 0.02));
                }
            }
        this.group.add(steel.build(true, false), heads.build(true, false), lamps.build(false, false), names.build(false, false));
        // Lit-lens glow: a soft halo in front of each lit lens, strongest at night.
        const glowMat = (color) => new THREE.PointsMaterial({
            color, map: glowTexture(), size: 1.6, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
        });
        for (const h of this.heads.values()) {
            const make = (pos, color) => {
                const g = new THREE.BufferGeometry();
                g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
                const pts = new THREE.Points(g, glowMat(color));
                pts.frustumCulled = false;
                this.group.add(pts);
                return pts;
            };
            h.points = { red: make(h.glow.red, 0xff3020), amber: make(h.glow.amber, 0xffa020), green: make(h.glow.green, 0x30ffb0) };
        }
    }
    /** Signals change with time; windows and shopfronts light up after dark. */
    update(time, darkness) {
        const glow = 0.35 + darkness * 0.65;
        const blink = Math.floor(time * 2) % 2 === 0;
        for (const h of this.heads.values()) {
            const s = signalAt(h.i, h.j, h.axis, time);
            h.red.emissiveIntensity = s === 'red' ? 9 : 0;
            h.amber.emissiveIntensity = s === 'amber' ? 9 : 0;
            h.green.emissiveIntensity = s === 'green' ? 8 : 0;
            if (h.points) {
                h.points.red.material.opacity = s === 'red' ? glow : 0;
                h.points.amber.material.opacity = s === 'amber' ? glow : 0;
                h.points.green.material.opacity = s === 'green' ? glow : 0;
            }
            // Walk while this axis is green (except its last seconds), flashing hand on the change, solid hand on red.
            const walk = s === 'green';
            h.walk.emissiveIntensity = walk ? 3 : 0;
            h.hand.emissiveIntensity = walk ? 0 : s === 'amber' ? (blink ? 3 : 0) : 3;
        }
        for (const m of this.nightMaterials)
            m.emissiveIntensity = darkness * 1.6;
        if (this.lampGlow)
            this.lampGlow.material.opacity = Math.max(0, darkness - 0.2) * 0.9;
    }
}
