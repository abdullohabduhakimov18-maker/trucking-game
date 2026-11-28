import type { Depot } from './depot';
import { TIME_SCALE } from './config';
import { pick, shuffle } from './math';
import type { TrailerKind } from '../vehicles/trailers';

export interface Cargo { name: string; tonnes: number; trailer: TrailerKind }

/** What each place receives: cargo that fits the local economy. */
const CARGO: Record<string, Cargo[]> = {
  City: [
    { name: 'Electronics', tonnes: 7, trailer: 'box' }, { name: 'Office furniture', tonnes: 9, trailer: 'box' },
    { name: 'Groceries', tonnes: 12, trailer: 'reefer' }, { name: 'Frozen food', tonnes: 14, trailer: 'reefer' },
    { name: 'Clothing', tonnes: 8, trailer: 'container' }, { name: 'Building pipes', tonnes: 16, trailer: 'flatbed-pipes' },
  ],
  'Commerce City': [
    { name: 'Steel coils', tonnes: 22, trailer: 'flatbed-steel' }, { name: 'Refinery chemicals', tonnes: 18, trailer: 'tanker' },
    { name: 'Machine parts', tonnes: 12, trailer: 'container' }, { name: 'Water pipes', tonnes: 15, trailer: 'flatbed-pipes' },
  ],
  'Fort Lupton': [
    { name: 'Cattle feed', tonnes: 18, trailer: 'box' }, { name: 'Fertilizer', tonnes: 20, trailer: 'box' },
    { name: 'Farm diesel', tonnes: 19, trailer: 'tanker' }, { name: 'Sweet corn', tonnes: 11, trailer: 'reefer' },
  ],
  'Fort Collins': [
    { name: 'Brewing malt', tonnes: 18, trailer: 'box' }, { name: 'Craft beer kegs', tonnes: 14, trailer: 'reefer' },
    { name: 'University lab equipment', tonnes: 6, trailer: 'container' }, { name: 'Lumber', tonnes: 20, trailer: 'flatbed-timber' },
  ],
  'Cheyenne, WY': [
    { name: 'Oilfield pipe', tonnes: 21, trailer: 'flatbed-pipes' }, { name: 'Ranch fencing', tonnes: 16, trailer: 'flatbed-timber' },
    { name: 'Rodeo arena supplies', tonnes: 9, trailer: 'box' }, { name: 'Diesel fuel', tonnes: 19, trailer: 'tanker' },
  ],
  'North Platte, NE': [
    { name: 'Railroad ties', tonnes: 22, trailer: 'flatbed-timber' }, { name: 'Rail steel', tonnes: 23, trailer: 'flatbed-steel' },
    { name: 'Seed corn', tonnes: 17, trailer: 'box' }, { name: 'Locomotive parts', tonnes: 15, trailer: 'container' },
  ],
  'Goodland, KS': [
    { name: 'Wheat seed', tonnes: 18, trailer: 'box' }, { name: 'Combine harvester parts', tonnes: 13, trailer: 'container' },
    { name: 'Anhydrous ammonia', tonnes: 17, trailer: 'tanker' }, { name: 'Grain bin steel', tonnes: 20, trailer: 'flatbed-steel' },
  ],
  'Colorado Springs': [
    { name: 'Aerospace parts', tonnes: 8, trailer: 'container' }, { name: 'Supermarket groceries', tonnes: 13, trailer: 'reefer' },
    { name: 'Building supplies', tonnes: 18, trailer: 'flatbed-pipes' }, { name: 'Hospital supplies', tonnes: 7, trailer: 'box' },
  ],
  Pueblo: [
    { name: 'Steel billets', tonnes: 24, trailer: 'flatbed-steel' }, { name: 'Scrap for the mill', tonnes: 20, trailer: 'container' },
    { name: 'Pueblo chile peppers', tonnes: 10, trailer: 'reefer' }, { name: 'Industrial gas', tonnes: 16, trailer: 'tanker' },
  ],
  'Loveland Pass': [
    { name: 'Lodge food supplies', tonnes: 10, trailer: 'reefer' }, { name: 'Heating oil', tonnes: 17, trailer: 'tanker' },
    { name: 'Ski equipment', tonnes: 6, trailer: 'box' }, { name: 'Timber for chalets', tonnes: 20, trailer: 'flatbed-timber' },
  ],
  'Lake Dillon': [
    { name: 'Ice-fishing gear', tonnes: 8, trailer: 'box' }, { name: 'Propane', tonnes: 15, trailer: 'tanker' },
    { name: 'Road salt', tonnes: 20, trailer: 'box' }, { name: 'Marina food stores', tonnes: 10, trailer: 'reefer' },
  ],
  'Grand Junction': [
    { name: 'Palisade peaches', tonnes: 12, trailer: 'reefer' }, { name: 'Winery barrels', tonnes: 11, trailer: 'box' },
    { name: 'Natural-gas pipe', tonnes: 21, trailer: 'flatbed-pipes' }, { name: 'Orchard machinery', tonnes: 14, trailer: 'container' },
  ],
  'Santa Fe, NM': [
    { name: 'Adobe bricks', tonnes: 22, trailer: 'container' }, { name: 'Hatch green chile', tonnes: 11, trailer: 'reefer' },
    { name: 'Gallery art crates', tonnes: 5, trailer: 'box' }, { name: 'Vigas (log beams)', tonnes: 18, trailer: 'flatbed-timber' },
  ],
  'Green River, UT': [
    { name: 'Mining equipment', tonnes: 20, trailer: 'container' }, { name: 'Green River melons', tonnes: 13, trailer: 'reefer' },
    { name: 'Drilling mud', tonnes: 19, trailer: 'tanker' }, { name: 'Motel linens', tonnes: 6, trailer: 'box' },
  ],
};

/** Career level needed to take work to each place, the extra pay, and what the drive is like. */
export const PLACE_INFO: Record<string, { level: number; bonus: number; blurb: string }> = {
  City: { level: 1, bonus: 0, blurb: 'Downtown Denver: lights, traffic and tight turns' },
  'Commerce City': { level: 1, bonus: 200, blurb: 'I-76 and US-85 to the refinery and rail yards' },
  'Fort Lupton': { level: 1, bonus: 250, blurb: 'Up I-25 and out to the farm town' },
  'Colorado Springs': { level: 1, bonus: 400, blurb: 'Down I-25 past Castle Rock' },
  'Fort Collins': { level: 2, bonus: 450, blurb: 'North on I-25, over the Cache la Poudre' },
  Pueblo: { level: 2, bonus: 600, blurb: 'South on I-25, across the Arkansas River' },
  'Cheyenne, WY': { level: 2, bonus: 800, blurb: 'Across the state line into Wyoming' },
  'Lake Dillon': { level: 3, bonus: 850, blurb: 'I-70 into the Rockies, then across the frozen lake' },
  'Loveland Pass': { level: 3, bonus: 800, blurb: 'Steep Rocky Mountain climb, snow on the road' },
  'North Platte, NE': { level: 3, bonus: 1100, blurb: 'The long haul out across the plains to Nebraska' },
  'Goodland, KS': { level: 3, bonus: 1000, blurb: 'East on I-70 into Kansas wheat country' },
  'Grand Junction': { level: 4, bonus: 1300, blurb: 'Over the Divide and down Glenwood Canyon' },
  'Santa Fe, NM': { level: 4, bonus: 1400, blurb: 'Over Raton Pass into New Mexico' },
  'Green River, UT': { level: 5, bonus: 1700, blurb: 'All the way across the Rockies into Utah' },
};

/** How many loads the board shows. */
export const OFFER_COUNT = 10;

export interface JobOffer {
  cargo: Cargo;
  /** Where the loaded trailer waits, and in which bay. */
  pickup: Depot;
  pickupBay: number;
  /** Where it goes. */
  depot: Depot;
  bay: number;
  /** Which way the delivery runs, e.g. "North · I-25 North" (towards the destination). */
  route: string;
  /** Empty run to the pickup (0 if it is here) and the loaded run, metres. */
  emptyMetres: number;
  metres: number;
  pay: number;
  /** Game seconds allowed, pickup included, before the delivery counts as late. */
  deadline: number;
  level: number;
}

export interface Fine { reason: string; amount: number }
export interface Job extends JobOffer { elapsed: number; fines: Fine[]; phase: 'pickup' | 'deliver' }

/** Average real-time pace (m/s) used for deadlines. */
const PACE = 8;

const bayOf = (d: Depot) => 1 + Math.floor(Math.random() * d.bays.length);

/**
 * Ten loads spread over every direction out of Denver (north, east, south, west and across town).
 * About half are loaded right here; the rest wait at another depot, in town or out on the road,
 * so the run starts with a drive to the pickup. `distance(a, b)` estimates driving metres between
 * depots and `route(d)` says which way a destination lies.
 */
export function makeOffers(depots: Depot[], here: Depot, distance: (from: Depot, to: Depot) => number, route: (d: Depot) => string): JobOffer[] {
  // Destinations grouped by the direction they lie in, then taken in turn from each group.
  const groups = new Map<string, Depot[]>();
  for (const d of shuffle(depots.filter((x) => x !== here))) {
    const key = route(d).split(' · ')[0];
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const picks: Depot[] = [];
  const lists = shuffle([...groups.values()]);
  for (let k = 0; picks.length < OFFER_COUNT && lists.some((l) => l.length > k); k++) {
    for (const l of lists) if (l[k] && picks.length < OFFER_COUNT) picks.push(l[k]);
  }
  return picks.map((depot, i) => {
    const pickup = i % 2 === 0 ? here : pick(depots.filter((d) => d !== depot && d !== here));
    const cargo = pick(CARGO[depot.place] ?? CARGO.City);
    const info = PLACE_INFO[depot.place] ?? PLACE_INFO.City;
    const metres = distance(pickup, depot);
    const emptyMetres = pickup === here ? 0 : distance(here, pickup);
    return {
      cargo, pickup, pickupBay: bayOf(pickup), depot, bay: bayOf(depot), route: route(depot),
      emptyMetres, metres,
      pay: Math.round((380 + metres * 0.32 + emptyMetres * 0.08 + cargo.tonnes * 16 + info.bonus) / 10) * 10,
      deadline: ((metres + emptyMetres) / PACE) * TIME_SCALE + (pickup === here ? 25 : 40) * 60,
      level: info.level,
    };
  });
}

export const acceptOffer = (offer: JobOffer, here: Depot): Job => ({ ...offer, elapsed: 0, fines: [], phase: offer.pickup === here ? 'deliver' : 'pickup' });

export interface Result { late: boolean; stars: number; damageCut: number; lateCut: number; repair: number; net: number; xp: number }

export function settle(job: Job, damage: number): Result {
  const late = job.elapsed > job.deadline;
  const damageCut = Math.round(job.pay * (damage / 100) * 0.8);
  const lateCut = late ? Math.round(job.pay * 0.3) : 0;
  const repair = Math.round(damage * 9);
  const stars = Math.max(1, 5 - (late ? 1 : 0) - (damage > 8 ? 1 : 0) - (damage > 30 ? 1 : 0) - (job.fines.length > 0 ? 1 : 0) - (job.fines.length > 2 ? 1 : 0));
  const xp = Math.round((job.metres / 1000) * 90 + stars * 60 + job.cargo.tonnes * 3);
  return { late, stars, damageCut, lateCut, repair, net: job.pay - damageCut - lateCut - repair, xp };
}
