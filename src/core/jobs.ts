import { TIME_SCALE } from './config';
import { rand, shuffle } from './math';
import { junction, junctionIndexNear, type Junction, type Road } from './road';

export interface JobOffer {
  tier: string;
  cargo: string;
  tonnes: number;
  /** Destination crossroads and which side road: 0 = right of the highway, 1 = left. */
  junction: number;
  side: 0 | 1;
  destination: string;
  /** Loading dock the trailer must be reversed into, 1-based. */
  dock: number;
  km: number;
  pay: number;
  /** Game seconds allowed before the delivery counts as late. */
  deadline: number;
}

export interface Fine { reason: string; amount: number }

export interface Job extends JobOffer {
  /** Game seconds since the job started. */
  elapsed: number;
  fines: Fine[];
  fuelSpent: number;
}

const CARGO: ReadonlyArray<readonly [string, number]> = [
  ['Fresh produce', 14], ['Steel coils', 24], ['Furniture', 9], ['Medical supplies', 6],
  ['Cement bags', 22], ['Electronics', 8], ['Paper rolls', 18], ['Farm machinery', 20],
  ['Bottled water', 21], ['Textiles', 10], ['Frozen food', 16], ['Timber', 23],
];

const TIERS = ['Local run', 'Regional', 'Long haul'];

/** Average real-time speed a driver must keep, m/s, used to set deadlines. */
const DEADLINE_PACE = 17;
/** Dock number for a given side road. */
const DOCKS = 4;

export function destinationRoad(offer: Pick<JobOffer, 'junction' | 'side'>): Road {
  return junction(offer.junction).roads[offer.side];
}

/**
 * Offers three deliveries to depots at the end of side roads further along the highway.
 * `fromT` is where the truck joins the highway; `leg` is any distance it must first drive
 * to get there (for example back down a side road).
 */
export function makeOffers(fromT: number, leg: number): JobOffer[] {
  const cargo = shuffle(CARGO);
  const k0 = junctionIndexNear(fromT + 400) + (junction(junctionIndexNear(fromT + 400)).t < fromT + 150 ? 1 : 0);
  const picks = [k0 + Math.floor(rand(0, 2)), k0 + 2 + Math.floor(rand(0, 2)), k0 + 4 + Math.floor(rand(0, 3))];
  return picks.map((k, i) => {
    const j: Junction = junction(k);
    const side = (Math.random() < 0.5 ? 0 : 1) as 0 | 1;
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

export function acceptOffer(offer: JobOffer): Job {
  return { ...offer, elapsed: 0, fines: [], fuelSpent: 0 };
}

export interface Settlement {
  late: boolean;
  damageCut: number;
  lateCut: number;
  dropCut: number;
  repair: number;
  net: number;
}

/** `docked` is false when the trailer was dropped in the yard instead of reversed onto the dock. */
export function settle(job: Job, damagePercent: number, docked: boolean): Settlement {
  const late = job.elapsed > job.deadline;
  const damageCut = Math.round(job.pay * (damagePercent / 100) * 0.8);
  const lateCut = late ? Math.round(job.pay * 0.3) : 0;
  const dropCut = docked ? 0 : Math.round(job.pay * 0.2);
  const repair = Math.round(damagePercent * 9);
  return { late, damageCut, lateCut, dropCut, repair, net: job.pay - damageCut - lateCut - dropCut - repair };
}
