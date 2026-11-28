import { CITY_HALF, LINES, lineAt } from '../core/city.js';
import { ROAD_HALF } from '../core/config.js';
import { LAKE } from '../core/region.js';
/** A heading-up GPS map of the streets around the truck, with the route and destination. */
export class Minimap {
    constructor(canvas, city, region) {
        this.canvas = canvas;
        this.city = city;
        this.region = region;
        /** Metres from the centre of the map to its edge: zooms out on country roads. */
        this.range = 260;
        this.ctx = canvas.getContext('2d');
    }
    draw(x, z, heading, route, target) {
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
        const inCity = Math.max(Math.abs(x), Math.abs(z)) < CITY_HALF + 40;
        this.range += ((inCity ? 260 : 700) - this.range) * 0.05;
        const RANGE = this.range;
        const r = px / 2, scale = r / RANGE;
        ctx.clearRect(0, 0, px, px);
        ctx.save();
        ctx.beginPath();
        ctx.arc(r, r, r, 0, Math.PI * 2);
        ctx.clip();
        // Rotate the world so the truck's heading points up.
        ctx.translate(r, r);
        ctx.rotate(heading);
        ctx.scale(scale, scale);
        ctx.translate(-x, -z);
        ctx.fillStyle = '#5d6b55';
        ctx.fillRect(x - RANGE * 1.5, z - RANGE * 1.5, RANGE * 3, RANGE * 3);
        // The frozen lake, country roads and depots.
        ctx.fillStyle = '#cfe3ee';
        ctx.beginPath();
        ctx.arc(LAKE.x, LAKE.z, LAKE.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#e4dfd2';
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.lineWidth = 12;
        // Only what is on the map: everything else is skipped.
        const view = RANGE * 1.5;
        const inView = (px, pz) => Math.abs(px - x) < view && Math.abs(pz - z) < view;
        ctx.beginPath();
        for (const road of this.region.roads) {
            let pen = false;
            for (let k = 0; k < road.xs.length; k += 3) {
                if (!inView(road.xs[k], road.zs[k])) {
                    pen = false;
                    continue;
                }
                if (pen)
                    ctx.lineTo(road.xs[k], road.zs[k]);
                else
                    ctx.moveTo(road.xs[k], road.zs[k]);
                pen = true;
            }
        }
        ctx.stroke();
        ctx.fillStyle = '#6b6f62';
        for (const s of this.region.structures)
            if (inView(s.x0, s.z0))
                ctx.fillRect(s.x0, s.z0, s.x1 - s.x0, s.z1 - s.z0);
        for (const d of this.region.depots) {
            ctx.fillStyle = '#5a6066';
            ctx.fillRect(d.lot.x0, d.lot.z0, d.lot.x1 - d.lot.x0, d.lot.z1 - d.lot.z0);
            ctx.fillStyle = '#3c4650';
            ctx.fillRect(d.house.x0, d.house.z0, d.house.x1 - d.house.x0, d.house.z1 - d.house.z0);
        }
        // Truck stops.
        ctx.fillStyle = '#c8102e';
        for (const st of this.region.stations)
            ctx.fillRect(st.x - 3.5 / scale, st.z - 3.5 / scale, 7 / scale, 7 / scale);
        // Streets.
        ctx.fillStyle = '#e4dfd2';
        for (let i = 0; i < LINES; i++) {
            const c = lineAt(i);
            ctx.fillRect(-CITY_HALF - ROAD_HALF, c - ROAD_HALF, 2 * CITY_HALF + 2 * ROAD_HALF, 2 * ROAD_HALF);
            ctx.fillRect(c - ROAD_HALF, -CITY_HALF - ROAD_HALF, 2 * ROAD_HALF, 2 * CITY_HALF + 2 * ROAD_HALF);
        }
        // Blocks and buildings.
        for (const b of this.city.blocks) {
            ctx.fillStyle = b.kind === 'park' ? '#4f7a3e' : b.kind === 'depot' ? '#5a6066' : '#3c4650';
            ctx.fillRect(b.curb.x0, b.curb.z0, b.curb.x1 - b.curb.x0, b.curb.z1 - b.curb.z0);
        }
        ctx.fillStyle = '#56616c';
        for (const b of this.city.buildings)
            ctx.fillRect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0);
        // Route.
        if (route.length > 1) {
            ctx.strokeStyle = '#3d8bff';
            ctx.lineWidth = 6 / scale;
            ctx.lineCap = ctx.lineJoin = 'round';
            ctx.beginPath();
            route.forEach((p, k) => (k ? ctx.lineTo(p.x, p.z) : ctx.moveTo(p.x, p.z)));
            ctx.stroke();
        }
        if (target) {
            ctx.fillStyle = '#ffcc00';
            ctx.beginPath();
            ctx.arc(target.x, target.z, 7 / scale, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#1f2a24';
            ctx.lineWidth = 2.5 / scale;
            ctx.stroke();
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
        ctx.fillStyle = 'rgba(255,255,255,.85)';
        ctx.font = `700 ${Math.round(px * 0.07)}px Overpass, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('N', r + Math.sin(heading) * r * 0.84, r - Math.cos(heading) * r * 0.84);
    }
}
