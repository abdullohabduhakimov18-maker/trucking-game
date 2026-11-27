import * as THREE from 'three';
import { FONT, PaintedTexture } from '../core/gfx.js';
const cache = new Map();
/** A round speed-limit sign face (red ring, black number). */
export function speedSignMaterial(kmh) {
    let m = cache.get(kmh);
    if (!m) {
        const tex = new PaintedTexture(128, 128, (ctx, w, h) => {
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(w / 2, h / 2, 62, 0, 7);
            ctx.fill();
            ctx.strokeStyle = '#d7141a';
            ctx.lineWidth = 14;
            ctx.beginPath();
            ctx.arc(w / 2, h / 2, 54, 0, 7);
            ctx.stroke();
            ctx.fillStyle = '#111';
            ctx.font = FONT(900, kmh >= 100 ? 44 : 54);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(kmh), w / 2, h / 2 + 3);
        }).texture;
        m = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.5, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.15 });
        cache.set(kmh, m);
    }
    return m;
}
