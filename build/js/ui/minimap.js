import { HIGHWAY } from '../core/road.js';
const RANGE = 650; // metres from the centre to the edge of the map
/** A heading-up GPS map: nearby roads, the planned route and the truck. */
export class Minimap {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
    }
    draw(x, z, heading, highwayT, roads, route, target) {
        const ctx = this.ctx;
        if (!ctx)
            return;
        const css = this.canvas.clientWidth;
        if (!css)
            return;
        const px = Math.round(css * Math.min(devicePixelRatio || 1, 2));
        if (this.canvas.width !== px) {
            this.canvas.width = px;
            this.canvas.height = px;
        }
        const r = px / 2;
        const scale = r / RANGE;
        const c = Math.cos(heading), s = Math.sin(heading);
        const project = (wx, wz) => {
            const dx = wx - x, dz = wz - z;
            const right = dx * c - dz * s;
            const up = -dx * s - dz * c;
            return [r + right * scale, r - up * scale];
        };
        ctx.clearRect(0, 0, px, px);
        ctx.save();
        ctx.beginPath();
        ctx.arc(r, r, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = '#22352a';
        ctx.fillRect(0, 0, px, px);
        const polyline = (road, from, to, step) => {
            ctx.beginPath();
            let first = true;
            for (let t = from; t <= to; t += step) {
                const f = road.frame(t);
                if (Math.abs(f.x - x) > RANGE * 1.6 || Math.abs(f.z - z) > RANGE * 1.6) {
                    first = true;
                    continue;
                }
                const [sx, sy] = project(f.x, f.z);
                if (first)
                    ctx.moveTo(sx, sy);
                else
                    ctx.lineTo(sx, sy);
                first = false;
            }
            ctx.stroke();
        };
        ctx.lineCap = ctx.lineJoin = 'round';
        for (const road of roads) {
            ctx.strokeStyle = road === HIGHWAY ? '#d9d4c3' : '#a9a493';
            ctx.lineWidth = Math.max(road === HIGHWAY ? 7 : 4, (road === HIGHWAY ? 33 : 10) * scale);
            if (road === HIGHWAY)
                polyline(road, highwayT - RANGE * 1.8, highwayT + RANGE * 1.8, 12);
            else
                polyline(road, -10, road.length + 30, 12);
        }
        ctx.strokeStyle = '#3d8bff';
        ctx.lineWidth = Math.max(4, 7 * scale);
        for (const leg of route)
            polyline(leg.road, Math.min(leg.from, leg.to), Math.max(leg.from, leg.to), 8);
        if (target) {
            const [tx, ty] = project(target.x, target.z);
            ctx.fillStyle = '#ffcc00';
            ctx.beginPath();
            ctx.arc(tx, ty, Math.max(5, px * 0.03), 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
        // The truck, always pointing up.
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#d7141a';
        ctx.lineWidth = px * 0.012;
        ctx.beginPath();
        ctx.moveTo(r, r - px * 0.05);
        ctx.lineTo(r + px * 0.032, r + px * 0.035);
        ctx.lineTo(r, r + px * 0.018);
        ctx.lineTo(r - px * 0.032, r + px * 0.035);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,.8)';
        ctx.font = `700 ${Math.round(px * 0.07)}px Overpass, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('N', r - Math.sin(-heading) * r * 0.82, r - Math.cos(-heading) * r * 0.82 + px * 0.025);
    }
}
