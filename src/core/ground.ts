import { HALF_WIDTH } from './config';
import { fbm, smoothstep } from './noise';
import { HIGHWAY, LOCAL_EDGE, junctionIndexNear, junctionT, nearestStation, type Road } from './road';

/** 1 where the land to the right of the highway is levelled for a fuel stop. */
export function stationFlatness(t: number): number {
  return 1 - smoothstep(60, 120, Math.abs(t - nearestStation(t)));
}

/** Height of rolling hills in world space, independent of any road. */
export function hillHeight(x: number, z: number, distanceFromFlat: number): number {
  const amp = Math.min(60, 5 + distanceFromFlat * 0.17);
  const detail = fbm(x * 0.0022, z * 0.0022, 5) - 0.45;
  const broad = fbm(x * 0.0005 + 31, z * 0.0005 - 7, 3) - 0.4;
  return (detail * 1.6 + broad * 2.4) * amp;
}

/**
 * Ground height beside a road at road coordinates (t, l), given the world position (x, z):
 * level verges, a shallow drainage ditch, then hills rising away from the road. Fuel stops,
 * junctions and depot yards are levelled. Far from the road the height stops following the
 * road's grade so neighbouring roads blend smoothly.
 */
export function groundHeightFor(road: Road, t: number, l: number, x: number, z: number): number {
  const d = Math.abs(l);
  let flatWidth: number;
  let edge: number;
  let siteSide = 0;
  if (road.kind === 'highway') {
    edge = HALF_WIDTH;
    const nearJunction = 1 - smoothstep(90, 170, Math.abs(t - junctionT(junctionIndexNear(t))));
    flatWidth = 44 + nearJunction * 30;
    if (l > 0) { siteSide = stationFlatness(t); flatWidth += siteSide * 55; }
    siteSide = Math.max(siteSide, nearJunction);
  } else {
    edge = LOCAL_EDGE;
    flatWidth = 26 + (1 - smoothstep(40, 90, t)) * 30;
    const yard = smoothstep(road.length - 170, road.length - 110, t);
    if (l > 0) { flatWidth += yard * 80; siteSide = yard; }
    if (t > road.length + 10) flatWidth += 60; // turning room beyond the road end
  }
  const rise = smoothstep(flatWidth, flatWidth + 90, d);
  const ditchAt = edge + 5.5;
  const ditch = d > edge ? -0.5 * Math.exp(-(((d - ditchAt) / 2.6) ** 2)) * (1 - siteSide) : 0;
  const follow = 1 - smoothstep(160, 520, d);
  const base = (road.y(t) - 0.25) * follow - 1.5 * (1 - follow);
  if (rise <= 0) return base + ditch;
  return base + ditch + rise * hillHeight(x, z, d - flatWidth);
}

export function groundHeightOn(road: Road, t: number, l: number): number {
  const w = road.toWorld(t, l);
  return groundHeightFor(road, t, l, w.x, w.z);
}

/** Highway shorthands. */
export const groundHeight = (t: number, l: number): number => groundHeightOn(HIGHWAY, t, l);
export const groundHeightAt = (t: number, l: number, x: number, z: number): number => groundHeightFor(HIGHWAY, t, l, x, z);
