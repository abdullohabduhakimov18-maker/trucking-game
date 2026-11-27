import * as THREE from 'three';
import { EDGE, HALF_WIDTH } from '../core/config.js';
import { FONT, MAT, PaintedTexture, PartBuilder, normalMapFromHeight, paint, paintSignPanel, registerWetSurface, signMaterial, standard, tileNoise, } from '../core/gfx.js';
import { formatKm } from '../core/math.js';
import { curvatureAt, junction, nearestCamera, nearestStation, nextStation, placeOnRoad, sharpestAhead } from '../core/road.js';
import { pavedArea } from './roadMesh.js';
const yardMaterial = (() => {
    const normal = normalMapFromHeight(128, 1.6, (u, v) => tileNoise(u, v, 128, 24));
    const color = new PaintedTexture(512, 512, (ctx, w, h) => {
        ctx.fillStyle = '#5b5d60';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 9000; i++) {
            ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.08)';
            ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
        }
        ctx.fillStyle = 'rgba(20,20,20,.18)';
        for (let i = 0; i < 6; i++) {
            ctx.beginPath();
            ctx.ellipse(Math.random() * w, Math.random() * h, 20 + Math.random() * 40, 10 + Math.random() * 20, Math.random() * 3, 0, 7);
            ctx.fill();
        }
    }).texture;
    color.wrapS = color.wrapT = THREE.RepeatWrapping;
    return registerWetSurface(new THREE.MeshStandardMaterial({ map: color, normalMap: normal, roughness: 0.9 }));
})();
const faceMesh = (tex, w, h) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), signMaterial(tex.texture));
/** Replaces a paved yard mesh with one covering the given stretch of roadside. */
function replaceYard(scene, old, t, half, width) {
    if (old) {
        scene.remove(old);
        old.geometry.dispose();
    }
    const yard = pavedArea(t - half, t + half, HALF_WIDTH - 0.05, HALF_WIDTH + width, yardMaterial);
    scene.add(yard);
    return yard;
}
/** A truck stop on the right of the road; local X points away from the road. */
export class FuelStation {
    constructor(scene) {
        this.scene = scene;
        this.yard = null;
        this.at = Number.NaN;
        const b = new PartBuilder();
        const white = standard(0xf4f4f1, 0.5), green = paint(0x00693e, false);
        // Canopy over the pumps, cantilevered from the far side so trucks can pass beneath.
        b.box(12, 0.9, 26, white, { x: 15, y: 6.8 }, 0.1);
        b.box(12.1, 0.45, 26.1, green, { x: 15, y: 6.2 }, 0.05);
        b.box(11.4, 0.04, 25.4, MAT.headLight, { x: 15, y: 5.96 });
        for (const z of [-10, 0, 10])
            b.box(0.5, 6.2, 0.5, white, { x: 20.5, y: 3.1, z }, 0.08);
        for (const z of [-7, 0, 7]) {
            b.box(1.2, 0.25, 3.2, MAT.concrete, { x: 12.6, y: 0.12, z });
            b.box(0.8, 1.9, 1.3, white, { x: 12.6, y: 1.15, z }, 0.06);
            b.box(0.82, 0.5, 1.32, green, { x: 12.6, y: 1.9, z }, 0.04);
            b.box(0.02, 0.4, 0.6, MAT.glass, { x: 12.19, y: 1.4, z });
            b.cylinder(0.05, 0.05, 1.2, MAT.rubber, { x: 12.1, y: 1.1, z: z + 0.4 }, 6);
        }
        // Shop with a glazed front, flat roof and plant.
        b.box(10, 4.8, 18, standard(0xd9d4c8, 0.85), { x: 27, y: 2.4 }, 0.05);
        b.box(10.4, 0.5, 18.4, green, { x: 27, y: 5.0 }, 0.05);
        b.box(0.06, 2.6, 12, MAT.glass, { x: 21.98, y: 1.6 });
        b.box(2, 1.2, 2.5, MAT.steel, { x: 28, y: 5.85, z: 4 });
        // Price pylon.
        b.box(0.6, 12, 0.6, MAT.pole, { x: 3, y: 6, z: -40 });
        this.group = b.build(true, true);
        const pylon = new PaintedTexture(256, 384, (ctx, w, h) => {
            paintSignPanel(ctx, w, h, 10);
            ctx.textAlign = 'center';
            ctx.fillStyle = '#ffcc00';
            ctx.font = FONT(900, 80);
            ctx.fillText('FUEL', w / 2, 120);
            ctx.fillStyle = '#fff';
            ctx.font = FONT(800, 38);
            ctx.fillText('DIESEL', w / 2, 200);
            ctx.font = FONT(800, 44);
            ctx.fillText('$1.80 / %', w / 2, 270);
            ctx.font = FONT(600, 30);
            ctx.fillText('Trucks welcome', w / 2, 330);
        });
        const face = faceMesh(pylon, 4.2, 6.3);
        face.position.set(3, 13, -39.68);
        this.group.add(face);
        const backing = new PartBuilder().box(4.4, 6.5, 0.6, standard(0x2b2f33, 0.6), { x: 3, y: 13, z: -40 }, 0.08).build();
        this.group.add(backing);
        scene.add(this.group);
    }
    /** Shows the station nearest to a point a little ahead of the truck. */
    update(t) {
        const s = nearestStation(t + 400);
        if (s === this.at)
            return;
        this.at = s;
        placeOnRoad(this.group, s, HALF_WIDTH);
        this.yard = replaceYard(this.scene, this.yard, s, 50, 30);
    }
}
export class SpeedCamera {
    constructor(scene) {
        this.group = new PartBuilder()
            .cylinder(0.14, 0.18, 5.8, MAT.galvanised, { y: 2.9 })
            .box(0.7, 0.9, 1.3, standard(0xf0c419, 0.45, 0.1), { y: 6.2 }, 0.06)
            .box(0.45, 0.45, 0.05, MAT.glass, { y: 6.2, z: -0.66 })
            .box(0.72, 0.08, 1.4, MAT.plastic, { y: 6.68 })
            .build();
        scene.add(this.group);
    }
    update(t) {
        placeOnRoad(this.group, nearestCamera(t + 300), HALF_WIDTH + 2.2);
    }
}
function pooledSign(scene, w, h, px, postHeight, posts) {
    const tex = new PaintedTexture(px[0], px[1]);
    const b = new PartBuilder();
    for (const x of posts)
        b.cylinder(0.09, 0.11, postHeight + h / 2, MAT.galvanised, { x, y: (postHeight + h / 2) / 2 }, 10);
    b.box(w + 0.1, h + 0.1, 0.08, MAT.galvanised, { y: postHeight, z: -0.05 });
    const group = b.build();
    const face = faceMesh(tex, w, h);
    face.position.set(0, postHeight, 0.0);
    group.add(face);
    scene.add(group);
    return { group, tex, key: null };
}
/**
 * Green guide signs every kilometre (distance to the depot and to the next fuel stop) and
 * yellow curve-warning signs with an advisory speed before every tight bend.
 */
export class RoadSigns {
    constructor(scene) {
        this.guides = [];
        this.warnings = [];
        this.job = null;
        for (let i = 0; i < 3; i++)
            this.guides.push(pooledSign(scene, 8, 4, [512, 256], 5.6, [-3, 3]));
        for (let i = 0; i < 4; i++)
            this.warnings.push(pooledSign(scene, 1.6, 1.6, [256, 256], 2.6, [0]));
    }
    setJob(job) {
        this.job = job;
        for (const s of this.guides)
            s.key = null;
    }
    invalidate() {
        this.setJob(this.job);
        for (const s of this.warnings)
            s.key = null;
    }
    update(t) {
        const firstKm = Math.floor((t - 150) / 1000);
        for (let j = 0; j < 3; j++) {
            const km = firstKm + j;
            const sign = this.guides[((km % 3) + 3) % 3];
            if (sign.key === km)
                continue;
            sign.key = km;
            const at = km * 1000 + 500;
            placeOnRoad(sign.group, at, EDGE + 6.5);
            this.paintGuide(sign, at);
        }
        // One warning sign per 250 m block, shown only if a tight bend starts soon after it.
        const firstBlock = Math.floor((t - 100) / 250);
        for (let j = 0; j < 4; j++) {
            const block = firstBlock + j;
            const sign = this.warnings[((block % 4) + 4) % 4];
            if (sign.key === block)
                continue;
            sign.key = block;
            const at = block * 250;
            const ahead = sharpestAhead(at + 120, 260);
            const tight = Math.abs(ahead.curvature) > 1 / 480 && Math.abs(curvatureAt(at)) < 1 / 900;
            sign.group.visible = tight;
            if (!tight)
                continue;
            placeOnRoad(sign.group, at, HALF_WIDTH + 1.6);
            const radius = 1 / Math.abs(ahead.curvature);
            const advisory = Math.max(50, Math.min(90, Math.floor(Math.sqrt(3.4 * radius) * 3.6 / 10) * 10));
            this.paintWarning(sign, ahead.curvature > 0 ? 'left' : 'right', advisory);
        }
    }
    paintGuide(sign, at) {
        const job = this.job;
        const fuelIn = nextStation(at) - at;
        sign.tex.paint((ctx, w, h) => {
            paintSignPanel(ctx, w, h);
            ctx.fillStyle = '#fff';
            ctx.font = FONT(800, 50);
            ctx.textAlign = 'left';
            const j = job ? junction(job.junction) : null;
            if (job && j && j.t > at) {
                ctx.fillText(job.destination, 40, 96);
                ctx.textAlign = 'right';
                ctx.fillText(formatKm(j.t - at + j.roads[job.side].length), w - 40, 96);
            }
            else
                ctx.fillText('Highway 9', 40, 96);
            ctx.fillStyle = '#ffcc00';
            ctx.font = FONT(800, 42);
            ctx.textAlign = 'left';
            ctx.fillText('Fuel', 40, 192);
            ctx.textAlign = 'right';
            ctx.fillText(`${formatKm(fuelIn)} km`, w - 40, 192);
        });
    }
    paintWarning(sign, dir, kmh) {
        sign.tex.paint((ctx, w, h) => {
            ctx.save();
            ctx.translate(w / 2, h / 2);
            ctx.rotate(Math.PI / 4);
            ctx.fillStyle = '#111';
            ctx.fillRect(-88, -88, 176, 176);
            ctx.fillStyle = '#ffcc00';
            ctx.fillRect(-80, -80, 160, 160);
            ctx.restore();
            // Curve arrow.
            ctx.save();
            ctx.translate(w / 2, h / 2 + 6);
            if (dir === 'left')
                ctx.scale(-1, 1);
            ctx.strokeStyle = '#111';
            ctx.lineWidth = 16;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(-10, 60);
            ctx.lineTo(-10, 10);
            ctx.quadraticCurveTo(-10, -30, 30, -40);
            ctx.stroke();
            ctx.fillStyle = '#111';
            ctx.beginPath();
            ctx.moveTo(52, -44);
            ctx.lineTo(18, -70);
            ctx.lineTo(22, -14);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
            ctx.fillStyle = '#111';
            ctx.font = FONT(900, 30);
            ctx.textAlign = 'center';
            ctx.fillText(String(kmh), w / 2 + (dir === 'left' ? 40 : -40), h / 2 + 62);
        });
    }
}
