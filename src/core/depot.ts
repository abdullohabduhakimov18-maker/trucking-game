import { LOCAL_EDGE, type Road } from './road';

/**
 * Layout of the freight depot at the end of every side road, in that road's coordinates.
 * The yard lies to the right of the road; the warehouse's dock wall faces the road.
 */
export const DEPOT = {
  /** The yard starts this far before the road's end. */
  yardFrom: 150,
  /** Paved turning space beyond the road's end. */
  beyondEnd: 34,
  /** Lateral position of the warehouse wall (dock doors). */
  wall: 62,
  /** Warehouse extent, measured back from the road's end. */
  houseFrom: 140,
  houseTo: 60,
  /** Space to the left of the road at the end, for turning. */
  turnLeft: 14,
  docks: 4,
} as const;

/** Road distance of dock `n` (1-based) on a side road. */
export const dockT = (road: Road, n: number): number => road.length - DEPOT.houseFrom + 10 + (n - 1) * 14;

/** True inside the paved depot yard (including the turning space past the road's end). */
export function inYard(road: Road, t: number, l: number): boolean {
  if (road.kind !== 'local') return false;
  const L = road.length;
  if (t > L - DEPOT.yardFrom && t < L + DEPOT.beyondEnd && l > LOCAL_EDGE - 0.5 && l < DEPOT.wall + 2) return true;
  return t > L - 12 && t < L + DEPOT.beyondEnd && l > -DEPOT.turnLeft && l <= LOCAL_EDGE;
}
