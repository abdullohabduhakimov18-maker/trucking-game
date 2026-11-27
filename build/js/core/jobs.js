import { LINES, inBounds, nodePos, step, } from './city.js';
import { PITCH, TIME_SCALE } from './config.js';
import { shuffle } from './math.js';
const BUSINESSES = [
    ['Corner Market', 'Groceries', 9], ['Riverside Pharmacy', 'Medical supplies', 4], ['City Bakery', 'Flour sacks', 12],
    ['Metro Electronics', 'Televisions', 7], ['Harbor Furniture', 'Sofas and tables', 10], ['Union Hotel', 'Linen and towels', 6],
    ['St Mary’s Hospital', 'Medical equipment', 8], ['Oak Street Diner', 'Fresh produce', 6], ['Northside Hardware', 'Building supplies', 18],
    ['Green Leaf Grocers', 'Fruit and vegetables', 11], ['Grand Cinema', 'Snacks and drinks', 5], ['Atlas Office Supplies', 'Paper pallets', 15],
    ['Bella Pizzeria', 'Cheese and flour', 5], ['Central Library', 'Books', 9], ['Fitness Hub', 'Gym equipment', 13], ['Blue Door Café', 'Coffee beans', 4],
];
/** Real-time average speed (m/s) used to set fair city deadlines, allowing for lights and turns. */
const PACE = 5.5;
/**
 * Offers three deliveries to businesses around the city: one nearby, one across town and one
 * far away, each with a curbside loading zone at its street address.
 */
export function makeOffers(city, fromX, fromZ) {
    const segments = [];
    for (let i = 0; i < LINES; i++)
        for (let j = 0; j < LINES; j++) {
            for (const d of [0, 1, 2, 3]) {
                const a = { i, j }, b = step(a, d);
                if (!inBounds(b))
                    continue;
                const pa = nodePos(a), pb = nodePos(b);
                const mx = (pa.x + pb.x) / 2, mz = (pa.z + pb.z) / 2;
                // Avoid the warehouse frontage itself.
                if (Math.hypot(mx - city.warehouse.gateX, mz - city.warehouse.gateZ) < PITCH * 0.7)
                    continue;
                segments.push({ a, b, dist: Math.hypot(mx - fromX, mz - fromZ) });
            }
        }
    const bands = [[150, 420, 'Nearby'], [420, 750, 'Across town'], [750, 2000, 'Far side']];
    const businesses = shuffle(BUSINESSES);
    return bands.map(([lo, hi], k) => {
        const pool = segments.filter((s) => s.dist >= lo && s.dist < hi);
        const pick = (pool.length ? pool : segments)[Math.floor(Math.random() * (pool.length || segments.length))];
        const zone = city.loadingZone(pick.a, pick.b);
        const [business, cargo, tonnes] = businesses[k];
        const metres = pick.dist * 1.35 + 60;
        return {
            business, cargo, tonnes, zone,
            km: Math.round(metres / 100) / 10,
            pay: Math.round((420 + metres * 0.9 + tonnes * 22) / 10) * 10,
            deadline: (metres / PACE) * TIME_SCALE + 15 * 60,
        };
    });
}
export const acceptOffer = (offer) => ({ ...offer, elapsed: 0, fines: [] });
export function settle(job, damagePercent) {
    const late = job.elapsed > job.deadline;
    const damageCut = Math.round(job.pay * (damagePercent / 100) * 0.8);
    const lateCut = late ? Math.round(job.pay * 0.3) : 0;
    const repair = Math.round(damagePercent * 9);
    return { late, damageCut, lateCut, repair, net: job.pay - damageCut - lateCut - repair };
}
