import { TIME_SCALE } from './config.js';
import { rand, shuffle } from './math.js';
import { junction, junctionIndexNear } from './road.js';
const CARGO = [
    ['Fresh produce', 14], ['Steel coils', 24], ['Furniture', 9], ['Medical supplies', 6],
    ['Cement bags', 22], ['Electronics', 8], ['Paper rolls', 18], ['Farm machinery', 20],
    ['Bottled water', 21], ['Textiles', 10], ['Frozen food', 16], ['Timber', 23],
];
const TIERS = ['Local run', 'Regional', 'Long haul'];
/** Average real-time speed a driver must keep, m/s, used to set deadlines. */
const DEADLINE_PACE = 17;
/** Dock number for a given side road. */
const DOCKS = 4;
export function destinationRoad(offer) {
    return junction(offer.junction).roads[offer.side];
}
/**
 * Offers three deliveries to depots at the end of side roads further along the highway.
 * `fromT` is where the truck joins the highway; `leg` is any distance it must first drive
 * to get there (for example back down a side road).
 */
export function makeOffers(fromT, leg) {
    const cargo = shuffle(CARGO);
    const k0 = junctionIndexNear(fromT + 400) + (junction(junctionIndexNear(fromT + 400)).t < fromT + 150 ? 1 : 0);
    const picks = [k0 + Math.floor(rand(0, 2)), k0 + 2 + Math.floor(rand(0, 2)), k0 + 4 + Math.floor(rand(0, 3))];
    return picks.map((k, i) => {
        const j = junction(k);
        const side = (Math.random() < 0.5 ? 0 : 1);
        const road = j.roads[side];
        const metres = leg + Math.max(0, j.t - fromT) + road.length;
        const km = Math.round(metres / 100) / 10;
        const [name, tonnes] = cargo[i];
        return {
            tier: TIERS[i], cargo: name, tonnes, junction: k, side,
            destination: j.towns[side],
            dock: 1 + Math.floor(Math.random() * DOCKS),
            km,
            pay: Math.round((km * 210 + tonnes * km * 9 + 250) / 10) * 10,
            deadline: (metres / DEADLINE_PACE) * TIME_SCALE + 1.5 * 3600,
        };
    });
}
export function acceptOffer(offer) {
    return { ...offer, elapsed: 0, fines: [], fuelSpent: 0 };
}
/** `docked` is false when the trailer was dropped in the yard instead of reversed onto the dock. */
export function settle(job, damagePercent, docked) {
    const late = job.elapsed > job.deadline;
    const damageCut = Math.round(job.pay * (damagePercent / 100) * 0.8);
    const lateCut = late ? Math.round(job.pay * 0.3) : 0;
    const dropCut = docked ? 0 : Math.round(job.pay * 0.2);
    const repair = Math.round(damagePercent * 9);
    return { late, damageCut, lateCut, dropCut, repair, net: job.pay - damageCut - lateCut - dropCut - repair };
}
