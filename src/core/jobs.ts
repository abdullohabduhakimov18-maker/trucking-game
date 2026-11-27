import type { Depot } from './depot';
import { TIME_SCALE } from './config';
import { pick, shuffle } from './math';
import type { TrailerKind } from '../vehicles/trailers';

export interface Cargo { name: string; tonnes: number; trailer: TrailerKind }

/** What each kind of place receives. */
const CARGO: Record<string, Cargo[]> = {
  City: [
    { name: 'Electronics', tonnes: 7, trailer: 'box' }, { name: 'Furniture', tonnes: 9, trailer: 'box' },
    { name: 'Groceries', tonnes: 12, trailer: 'reefer' }, { name: 'Frozen food', tonnes: 14, trailer: 'reefer' },
    { name: 'Clothing', tonnes: 8, trailer: 'container' }, { name: 'Building pipes', tonnes: 16, trailer: 'flatbed-pipes' },
  ],
  'Commerce City': [
    { name: 'Steel coils', tonnes: 22, trailer: 'flatbed-steel' }, { name: 'Industrial chemicals', tonnes: 18, trailer: 'tanker' },
    { name: 'Machine parts', tonnes: 12, trailer: 'container' }, { name: 'Water pipes', tonnes: 15, trailer: 'flatbed-pipes' },
  ],
  'Fort Lupton': [
    { name: 'Animal feed', tonnes: 18, trailer: 'box' }, { name: 'Fertilizer', tonnes: 20, trailer: 'box' },
    { name: 'Diesel', tonnes: 19, trailer: 'tanker' }, { name: 'Sweet corn', tonnes: 11, trailer: 'reefer' },
  ],
  'Loveland Pass': [
    { name: 'Lodge food supplies', tonnes: 10, trailer: 'reefer' }, { name: 'Heating oil', tonnes: 17, trailer: 'tanker' },
    { name: 'Ski equipment', tonnes: 6, trailer: 'box' }, { name: 'Timber for chalets', tonnes: 20, trailer: 'flatbed-timber' },
  ],
  'Lake Dillon': [
    { name: 'Ice-fishing gear', tonnes: 14, trailer: 'box' }, { name: 'Generator fuel', tonnes: 16, trailer: 'tanker' },
    { name: 'Road salt', tonnes: 5, trailer: 'box' }, { name: 'Frozen goods', tonnes: 12, trailer: 'reefer' },
  ],
};

/** Career level needed to take work to each place, and how hard the drive is. */
export const PLACE_INFO: Record<string, { level: number; bonus: number; blurb: string }> = {
  City: { level: 1, bonus: 0, blurb: 'City streets, lights and traffic' },
  'Commerce City': { level: 1, bonus: 250, blurb: 'Highway 85 to the refinery and rail yards' },
  'Fort Lupton': { level: 2, bonus: 350, blurb: 'Up I-25 to the farm town' },
  'Lake Dillon': { level: 3, bonus: 700, blurb: 'Across frozen Lake Dillon on the ice road' },
  'Loveland Pass': { level: 4, bonus: 800, blurb: 'Steep Rocky Mountain pass, snow on the road' },
};

export interface JobOffer {
  cargo: Cargo;
  depot: Depot;
  bay: number;
  /** Estimated route length, metres. */
  metres: number;
  pay: number;
  /** Game seconds allowed before the delivery counts as late. */
  deadline: number;
  level: number;
}

export interface Fine { reason: string; amount: number }
export interface Job extends JobOffer { elapsed: number; fines: Fine[] }

/** Average real-time pace (m/s) used for deadlines. */
const PACE = 8;

/**
 * Offers a spread of deliveries from where the truck is now, to depots in the city and out in
 * the region. `distance` estimates the driving distance to a depot.
 */
export function makeOffers(depots: Depot[], here: Depot | null, distance: (d: Depot) => number): JobOffer[] {
  const pool = shuffle(depots.filter((d) => d !== here));
  const byPlace = new Map<string, Depot[]>();
  for (const d of pool) byPlace.set(d.place, [...(byPlace.get(d.place) ?? []), d]);
  const picks: Depot[] = [];
  // One per place first, then extra city jobs.
  for (const list of byPlace.values()) picks.push(list[0]);
  for (const d of pool) if (picks.length < 6 && !picks.includes(d)) picks.push(d);
  return picks.slice(0, 6).map((depot) => {
    const cargo = pick(CARGO[depot.place] ?? CARGO.City);
    const info = PLACE_INFO[depot.place] ?? PLACE_INFO.City;
    const metres = distance(depot);
    return {
      cargo, depot, bay: 1 + Math.floor(Math.random() * depot.bays.length),
      metres,
      pay: Math.round((380 + metres * 0.32 + cargo.tonnes * 16 + info.bonus) / 10) * 10,
      deadline: (metres / PACE) * TIME_SCALE + 25 * 60,
      level: info.level,
    };
  }).sort((a, b) => a.level - b.level || a.metres - b.metres);
}

export const acceptOffer = (offer: JobOffer): Job => ({ ...offer, elapsed: 0, fines: [] });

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
