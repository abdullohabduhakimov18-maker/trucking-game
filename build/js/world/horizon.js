import * as THREE from 'three';
import { PaintedTexture, normalMapFromHeight, tileNoise } from '../core/gfx.js';
import { fbm, ridged, smoothstep } from '../core/noise.js';
/** A ring of distant mountains with forested foothills, rocky slopes and snowy peaks. */
function buildMountains() {
    const segs = 320, rings = [3200, 3600, 4100, 4700, 5400, 6200, 7000];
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
/** Countryside around the city: grass fields to the horizon and a ring of distant mountains. */
export class Horizon {
    constructor(scene) {
        this.mountains = buildMountains();
        const tex = new PaintedTexture(256, 256, (ctx, w, h) => {
            const img = ctx.createImageData(w, h);
            for (let y = 0; y < h; y++)
                for (let x = 0; x < w; x++) {
                    const n = tileNoise(x, y, w, 10) * 0.6 + tileNoise(x, y, w, 40) * 0.4;
                    const i = (y * w + x) * 4;
                    img.data[i] = 80 + n * 40;
                    img.data[i + 1] = 110 + n * 45;
                    img.data[i + 2] = 50 + n * 20;
                    img.data[i + 3] = 255;
                }
            ctx.putImageData(img, 0, 0);
        }).texture;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(1200, 1200);
        const ground = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, normalMap: normalMapFromHeight(128, 2, (u, v) => tileNoise(u, v, 128, 24)), roughness: 1 }));
        ground.position.y = -0.03;
        ground.receiveShadow = true;
        scene.add(ground, this.mountains);
    }
    follow(camera) {
        this.mountains.position.set(camera.position.x, 0, camera.position.z);
    }
}
