import * as THREE from 'three';
import { FONT, PaintedTexture } from '../core/gfx.js';
const cache = new Map();
/** A US (MUTCD R2-1) speed-limit sign face: white, black border, SPEED LIMIT over the number. */
export function speedSignMaterial(mph) {
    let m = cache.get(mph);
    if (!m) {
        const tex = new PaintedTexture(192, 240, (ctx, w, h) => {
            ctx.fillStyle = '#fbfbf8';
            ctx.beginPath();
            ctx.roundRect(2, 2, w - 4, h - 4, 14);
            ctx.fill();
            ctx.strokeStyle = '#111';
            ctx.lineWidth = 6;
            ctx.beginPath();
            ctx.roundRect(10, 10, w - 20, h - 20, 10);
            ctx.stroke();
            ctx.fillStyle = '#111';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = FONT(800, 34);
            ctx.fillText('SPEED', w / 2, 52);
            ctx.fillText('LIMIT', w / 2, 90);
            ctx.font = FONT(800, 96);
            ctx.fillText(String(mph), w / 2, 168);
        }).texture;
        m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12, side: THREE.DoubleSide });
        cache.set(mph, m);
    }
    return m;
}
