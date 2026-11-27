import * as THREE from 'three';
import { FONT, PaintedTexture } from '../core/gfx.js';
/** The bay to park in at the destination depot: a glowing outline, its number and a beacon seen from afar. */
export class BayMarker {
    constructor(scene) {
        this.group = new THREE.Group();
        this.tex = new PaintedTexture(256, 1024);
        this.bay = null;
        this.baseY = 0;
        this.plate = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
            map: this.tex.texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, fog: false,
        }));
        this.beacon = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 90, 24, 1, true), new THREE.MeshBasicMaterial({
            color: 0xffcc00, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
        }));
        // A big arrow over the bay, pointing down.
        this.arrow = new THREE.Mesh(new THREE.ConeGeometry(1.3, 2.6, 4).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xffcc00, fog: false }));
        this.group.add(this.plate, this.beacon, this.arrow);
        this.group.visible = false;
        scene.add(this.group);
    }
    show(depot, bayNumber) {
        const bay = depot.bays[bayNumber - 1];
        this.bay = bay;
        this.baseY = depot.y;
        this.tex.paint((ctx, w, h) => {
            ctx.clearRect(0, 0, w, h);
            ctx.fillStyle = 'rgba(255,204,0,.16)';
            ctx.fillRect(0, 0, w, h);
            ctx.strokeStyle = '#ffcc00';
            ctx.lineWidth = 14;
            ctx.setLineDash([60, 30]);
            ctx.strokeRect(10, 10, w - 20, h - 20);
            ctx.setLineDash([]);
            ctx.fillStyle = '#ffcc00';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = FONT(900, 150);
            ctx.fillText(String(bay.n), w / 2, h / 2);
            ctx.font = FONT(800, 40);
            ctx.fillText('PARK HERE', w / 2, h / 2 + 130);
        });
        const alongX = bay.along === 'x';
        // The texture's long side runs down the bay.
        this.plate.scale.set(bay.width, 1, bay.length);
        this.plate.rotation.y = alongX ? Math.PI / 2 : 0;
        this.plate.position.set(bay.x, depot.y + 0.05, bay.z);
        this.beacon.position.set(bay.x, depot.y + 45, bay.z);
        this.arrow.position.set(bay.x, depot.y + 7, bay.z);
        this.group.visible = true;
    }
    hide() { this.group.visible = false; this.bay = null; }
    update(time, truckX, truckZ) {
        if (!this.group.visible || !this.bay)
            return;
        const near = Math.hypot(this.bay.x - truckX, this.bay.z - truckZ);
        this.beacon.material.opacity = (0.14 + 0.08 * Math.sin(time * 3)) * Math.min(1, near / 50);
        this.arrow.visible = near > 12;
        this.arrow.position.y = this.baseY + 7 + Math.sin(time * 2.5) * 0.5;
        this.arrow.rotation.y = time * 1.5;
    }
}
