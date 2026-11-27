import * as THREE from 'three';
import { EDGE, HALF_WIDTH, MEDIAN } from '../core/config.js';
import { FONT, MAT, PaintedTexture, PartBuilder, emissive, paintSignPanel, registerWetSurface, signMaterial, standard, } from '../core/gfx.js';
import { formatKm } from '../core/math.js';
import { HIGHWAY, JUNCTION_HALF, LOCAL_EDGE, junction, junctionIndexNear } from '../core/road.js';
import { roadRibbon, speedSignMaterial } from './localRoads.js';
/** Signal timing, real seconds: highway green, amber, all-red, side-road green, amber, all-red. */
const PHASES = [32, 4, 2, 16, 4, 2];
const CYCLE = PHASES.reduce((a, b) => a + b, 0);
const PAD_WIDTH = HALF_WIDTH + 12;
/** Traffic-light state at junction `k` for each approach at real time `time` (seconds). */
export function signalState(k, approach, time) {
    let p = (time + k * 17) % CYCLE;
    const states = [
        ['green', 'red'], ['amber', 'red'], ['red', 'red'], ['red', 'green'], ['red', 'amber'], ['red', 'red'],
    ];
    for (let i = 0; i < PHASES.length; i++) {
        if (p < PHASES[i])
            return states[i][approach === 'highway' ? 0 : 1];
        p -= PHASES[i];
    }
    return 'red';
}
/** Seconds until the highway approach turns green (0 if it is green). */
export function secondsToGreen(k, approach, time) {
    for (let s = 0; s < CYCLE; s += 0.5)
        if (signalState(k, approach, time + s) === 'green')
            return s;
    return 0;
}
const padMat = (() => {
    const tex = new PaintedTexture(512, 512, (ctx, w, h) => {
        ctx.fillStyle = '#45474a';
        ctx.fillRect(0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        for (let i = 0; i < img.data.length; i += 4) {
            const n = (Math.random() - 0.5) * 26;
            img.data[i] += n;
            img.data[i + 1] += n;
            img.data[i + 2] += n;
        }
        ctx.putImageData(img, 0, 0);
        const px = (l) => ((l + PAD_WIDTH) / (2 * PAD_WIDTH)) * w;
        const py = (dt) => ((dt + JUNCTION_HALF) / (2 * JUNCTION_HALF)) * h;
        ctx.fillStyle = 'rgba(238,238,232,.92)';
        // Stop lines: ours before the box, the oncoming carriageway's after it.
        ctx.fillRect(px(MEDIAN), py(-JUNCTION_HALF + 1.4), px(EDGE) - px(MEDIAN), 6);
        ctx.fillRect(px(-EDGE), py(JUNCTION_HALF - 1.6), px(-MEDIAN) - px(-EDGE), 6);
        // Dashed guide lines through the box, continuing the carriageway edges.
        for (const l of [MEDIAN, EDGE, -MEDIAN, -EDGE])
            for (let d = -JUNCTION_HALF + 3; d < JUNCTION_HALF - 3; d += 3)
                ctx.fillRect(px(l) - 2, py(d), 4, py(d + 1) - py(d));
        // Turning-pocket arrows on our carriageway approach.
        ctx.font = FONT(900, 28);
    });
    return registerWetSurface(new THREE.MeshStandardMaterial({ map: tex.texture, roughness: 0.86, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
})();
const headMats = () => ({ red: emissive(0xff2a1a, 0), amber: emissive(0xffa21a, 0), green: emissive(0x22ff88, 0) });
/** A traffic signal: pole, housing and three lamps facing approaching traffic. */
function signalHead(b, lamps, heads, road, t, l, yaw) {
    const w = road.toWorld(t, l);
    const ry = w.heading + yaw;
    const local = (dx, dy, dz) => ({
        x: w.x + dx * Math.cos(ry) + dz * Math.sin(ry), y: w.y + dy, z: w.z - dx * Math.sin(ry) + dz * Math.cos(ry), ry,
    });
    b.cylinder(0.09, 0.11, 5.2, MAT.galvanised, local(0, 2.6, 0), 10);
    b.box(0.42, 1.15, 0.28, standard(0x1b1d20, 0.6), local(0, 4.9, -0.1), 0.04);
    b.box(0.6, 1.35, 0.03, standard(0x111214, 0.7), local(0, 4.9, 0.06));
    const disc = new THREE.CylinderGeometry(0.1, 0.1, 0.05, 16).rotateX(Math.PI / 2);
    lamps.add(disc, heads.red, local(0, 5.27, 0.08));
    lamps.add(disc, heads.amber, local(0, 4.9, 0.08));
    lamps.add(disc, heads.green, local(0, 4.53, 0.08));
}
/** Everything at one crossroads: the paved box, signals, guide and speed signs. */
class JunctionView {
    constructor(j) {
        this.j = j;
        this.group = new THREE.Group();
        this.highway = headMats();
        this.local = headMats();
        const pad = new THREE.Mesh(roadRibbon(HIGHWAY, j.t - JUNCTION_HALF, j.t + JUNCTION_HALF, [[-PAD_WIDTH, 0.045], [PAD_WIDTH, 0.045]]), padMat);
        // Normalise UVs to the pad so the painted stop lines land in place.
        const uv = pad.geometry.attributes.uv;
        const rows = uv.count / 2;
        for (let i = 0; i < rows; i++)
            for (let c = 0; c < 2; c++)
                uv.setXY(i * 2 + c, c, i / (rows - 1));
        uv.needsUpdate = true;
        pad.receiveShadow = true;
        this.group.add(pad);
        const b = new PartBuilder();
        const lamps = new PartBuilder();
        signalHead(b, lamps, this.highway, HIGHWAY, j.t - JUNCTION_HALF - 1, HALF_WIDTH + 1.5, 0);
        signalHead(b, lamps, this.highway, HIGHWAY, j.t - JUNCTION_HALF - 1, 0.9, 0);
        signalHead(b, lamps, this.highway, HIGHWAY, j.t + JUNCTION_HALF + 1, -HALF_WIDTH - 1.5, Math.PI);
        signalHead(b, lamps, this.highway, HIGHWAY, j.t + JUNCTION_HALF + 1, -0.9, Math.PI);
        for (const road of j.roads)
            signalHead(b, lamps, this.local, road, 11, -LOCAL_EDGE - 1, Math.PI);
        this.group.add(b.build(true, false), lamps.build(false, false));
        // Speed limit zone and advance direction signs, for both carriageways.
        const sign = (t, l, yaw, kmh) => {
            const w = HIGHWAY.toWorld(t, l);
            const post = new PartBuilder().cylinder(0.06, 0.06, 2.6, MAT.galvanised, { x: w.x, y: w.y + 1.3, z: w.z }, 8).build();
            const face = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24), speedSignMaterial(kmh));
            face.position.set(w.x, w.y + 2.8, w.z);
            face.rotation.set(0, w.heading + yaw, 0);
            face.translateZ(0.07);
            this.group.add(post, face);
        };
        sign(j.t - 460, HALF_WIDTH + 2, 0, 70);
        sign(j.t + 460, HALF_WIDTH + 2, 0, 90);
        sign(j.t + 460, -HALF_WIDTH - 2, Math.PI, 70);
        sign(j.t - 460, -HALF_WIDTH - 2, Math.PI, 90);
        for (const [d, dir] of [[900, 1], [320, 1], [900, -1], [320, -1]])
            this.addGuide(d, dir);
    }
    /** Advance direction sign `distance` before the junction, for traffic travelling in `dir`. */
    addGuide(distance, dir) {
        const j = this.j;
        // For our direction the right road is on the right; for the oncoming carriageway it's on the left.
        const leftTown = dir > 0 ? j.towns[1] : j.towns[0];
        const rightTown = dir > 0 ? j.towns[0] : j.towns[1];
        const leftKm = (dir > 0 ? j.roads[1] : j.roads[0]).length + distance;
        const rightKm = (dir > 0 ? j.roads[0] : j.roads[1]).length + distance;
        const tex = new PaintedTexture(768, 384, (ctx, w, h) => {
            paintSignPanel(ctx, w, h, 10);
            ctx.fillStyle = '#fff';
            ctx.font = FONT(800, 34);
            ctx.textAlign = 'center';
            ctx.fillText(`Junction ${j.index + 1}  ·  ${distance >= 500 ? formatKm(distance) + ' km' : distance + ' m'}`, w / 2, 70);
            ctx.font = FONT(800, 50);
            ctx.textAlign = 'left';
            ctx.fillText(`← ${leftTown}`, 40, 175);
            ctx.textAlign = 'right';
            ctx.fillText(`${rightTown} →`, w - 40, 260);
            ctx.font = FONT(600, 30);
            ctx.fillStyle = '#ffcc00';
            ctx.textAlign = 'left';
            ctx.fillText(`${formatKm(leftKm)} km`, 96, 218);
            ctx.textAlign = 'right';
            ctx.fillText(`${formatKm(rightKm)} km`, w - 96, 303);
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.font = FONT(600, 28);
            ctx.fillText('↑ Highway 9 continues', w / 2, 345);
        });
        const t = j.t - dir * distance;
        const l = dir * (HALF_WIDTH + 4);
        const w = HIGHWAY.toWorld(t, l);
        const ry = w.heading + (dir > 0 ? 0 : Math.PI);
        const posts = new PartBuilder();
        for (const dx of [-3.2, 3.2])
            posts.cylinder(0.14, 0.14, 7.5, MAT.galvanised, { x: w.x + dx * Math.cos(ry), y: w.y + 3.75, z: w.z - dx * Math.sin(ry) }, 10);
        const face = new THREE.Mesh(new THREE.PlaneGeometry(8, 4), signMaterial(tex.texture));
        face.position.set(w.x, w.y + 6.4, w.z);
        face.rotation.set(0, ry, 0);
        face.translateZ(0.15);
        this.group.add(posts.build(), face);
    }
    update(time) {
        const set = (heads, state) => {
            heads.red.emissiveIntensity = state === 'red' ? 7 : 0.05;
            heads.amber.emissiveIntensity = state === 'amber' ? 7 : 0.05;
            heads.green.emissiveIntensity = state === 'green' ? 6 : 0.05;
        };
        set(this.highway, signalState(this.j.index, 'highway', time));
        set(this.local, signalState(this.j.index, 'local', time));
    }
}
/** Builds junctions near the truck and keeps their signals running. */
export class Junctions {
    constructor(scene) {
        this.scene = scene;
        this.views = new Map();
    }
    update(highwayT, time) {
        const k0 = junctionIndexNear(highwayT);
        const keep = new Set();
        for (let k = Math.max(0, k0 - 1); k <= k0 + 1; k++) {
            if (Math.abs(junction(k).t - highwayT) > 3200)
                continue;
            keep.add(k);
            if (!this.views.has(k)) {
                const v = new JunctionView(junction(k));
                this.scene.add(v.group);
                this.views.set(k, v);
            }
        }
        for (const [k, v] of this.views) {
            if (keep.has(k)) {
                v.update(time);
                continue;
            }
            this.scene.remove(v.group);
            v.group.traverse((o) => { if (o instanceof THREE.Mesh)
                o.geometry.dispose(); });
            this.views.delete(k);
        }
    }
}
