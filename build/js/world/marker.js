import * as THREE from 'three';
import { DIR_VEC, headingOf, rightOf } from '../core/city.js';
import { CURB_HEIGHT, LANE_W, ROAD_HALF } from '../core/config.js';
import { FONT, MAT, PaintedTexture, PartBuilder, paintSignPanel, signMaterial } from '../core/gfx.js';
/** The active delivery: a painted loading zone, a beacon visible from afar, and the business's sign. */
export class DeliveryMarker {
    constructor(scene) {
        this.group = new THREE.Group();
        this.zoneTex = new PaintedTexture(128, 1024);
        this.signTex = new PaintedTexture(512, 256);
        this.zoneTex.paint((ctx, w, h) => {
            ctx.strokeStyle = '#ffcc00';
            ctx.lineWidth = 10;
            ctx.strokeRect(6, 6, w - 12, h - 12);
            ctx.save();
            ctx.translate(w / 2, h / 2);
            ctx.rotate(-Math.PI / 2);
            ctx.fillStyle = '#ffcc00';
            ctx.font = FONT(900, 64);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('LOADING ZONE', 0, 0);
            ctx.restore();
            for (let y = 40; y < h - 40; y += 70)
                if (Math.abs(y - h / 2) > 230) {
                    ctx.fillStyle = 'rgba(255,204,0,.8)';
                    ctx.fillRect(20, y, w - 40, 8);
                }
        });
        this.zone = new THREE.Mesh(new THREE.PlaneGeometry(LANE_W, 34).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({
            map: this.zoneTex.texture, transparent: true, depthWrite: false, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -4,
        }));
        this.zone.position.y = 0.02;
        this.zone.receiveShadow = true;
        this.beacon = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 60, 24, 1, true), new THREE.MeshBasicMaterial({
            color: 0xffcc00, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
        }));
        this.beacon.position.y = 30;
        const posts = new PartBuilder()
            .cylinder(0.08, 0.08, 4.2, MAT.galvanised, { x: -1.6, y: 2.1 }, 8)
            .cylinder(0.08, 0.08, 4.2, MAT.galvanised, { x: 1.6, y: 2.1 }, 8)
            .build();
        const face = new THREE.Mesh(new THREE.PlaneGeometry(4, 2), signMaterial(this.signTex.texture));
        face.position.set(0, 3.4, 0.1);
        this.sign = new THREE.Group();
        this.sign.add(posts, face);
        this.group.add(this.zone, this.beacon, this.sign);
        this.group.visible = false;
        scene.add(this.group);
    }
    show(zone, business) {
        const h = headingOf(zone.dir);
        this.zone.position.set(zone.x, 0.02, zone.z);
        this.zone.rotation.y = h;
        this.beacon.position.set(zone.x, 30, zone.z);
        // The business sign stands on the pavement at the start of the zone, facing arriving traffic.
        const [dx, dz] = DIR_VEC[zone.dir];
        const [rx, rz] = rightOf(zone.dir);
        const fromLane = ROAD_HALF - LANE_W / 2;
        this.sign.position.set(zone.x - dx * 17 + rx * (ROAD_HALF + 1.8 - fromLane), CURB_HEIGHT, zone.z - dz * 17 + rz * (ROAD_HALF + 1.8 - fromLane));
        this.sign.rotation.y = h;
        this.signTex.paint((ctx, w, hh) => {
            paintSignPanel(ctx, w, hh, 8, '#1f2a24');
            ctx.textAlign = 'center';
            ctx.fillStyle = '#ffcc00';
            ctx.font = FONT(900, 48);
            ctx.fillText(business, w / 2, 96);
            ctx.fillStyle = '#fff';
            ctx.font = FONT(700, 34);
            ctx.fillText(zone.address, w / 2, 152);
            ctx.font = FONT(600, 28);
            ctx.fillText('Deliveries: loading zone ahead', w / 2, 206);
        });
        this.group.visible = true;
    }
    hide() { this.group.visible = false; }
    update(time, truckX, truckZ) {
        if (!this.group.visible)
            return;
        const near = Math.hypot(this.beacon.position.x - truckX, this.beacon.position.z - truckZ);
        this.beacon.material.opacity = (0.12 + 0.08 * Math.sin(time * 3)) * Math.min(1, near / 60);
    }
}
