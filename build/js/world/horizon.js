import * as THREE from 'three';
import { fbm, ridged, smoothstep } from '../core/noise.js';
/** A ring of distant mountains with forested foothills, rocky slopes and snowy peaks. */
function buildMountains() {
    const segs = 320, rings = [5200, 5800, 6500, 7300, 8200, 9200, 10200];
    const pos = [], col = [], idx = [];
    const c = new THREE.Color();
    const forest = new THREE.Color(0x3c5a35), rockC = new THREE.Color(0x77756f), snow = new THREE.Color(0xf4f6f8);
    rings.forEach((r, ri) => {
        for (let s = 0; s <= segs; s++) {
            const a = (s / segs) * Math.PI * 2;
            const dx = Math.cos(a), dz = Math.sin(a);
            const ridge = ridged(dx * 2.4 + 9, dz * 2.4 - 3 + r / 2500, 5);
            const mass = fbm(dx * 1.3 + 4, dz * 1.3 + 1, 3);
            const rise = smoothstep(0, 3, ri);
            const h = rise * (ridge * 900 + mass * 500 - 120) * (ri === rings.length - 1 ? 0.6 : 1);
            pos.push(dx * r, Math.max(-20, h), dz * r);
            c.copy(forest).lerp(rockC, smoothstep(220, 480, h)).lerp(snow, smoothstep(650, 820, h));
            col.push(c.r, c.g, c.b);
        }
    });
    for (let ri = 0; ri < rings.length - 1; ri++)
        for (let s = 0; s < segs; s++) {
            const a = ri * (segs + 1) + s, b = a + segs + 1;
            idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true, side: THREE.DoubleSide }));
    mesh.frustumCulled = false;
    return mesh;
}
/** A ring of distant mountains on the horizon (the near landscape is the terrain). */
export class Horizon {
    constructor(scene) {
        this.mountains = buildMountains();
        scene.add(this.mountains);
    }
    follow(camera) {
        this.mountains.position.set(camera.position.x, 0, camera.position.z);
    }
}
