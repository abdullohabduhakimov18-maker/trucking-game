export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

export const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);

export const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)];

export function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Wraps an angle to the range (-PI, PI]. */
export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/** US road distance: feet up to a tenth of a mile, then miles. */
export function formatMiles(metres: number): string {
  const miles = metres / 1609.344;
  if (miles < 0.1) return `${Math.max(50, Math.round((metres * 3.28084) / 50) * 50)} ft`;
  return `${miles.toFixed(miles < 10 ? 1 : 0)} mi`;
}

/** Cargo weight in pounds, from metric tonnes. */
export const formatPounds = (tonnes: number): string => `${(Math.round((tonnes * 2204.62) / 100) * 100).toLocaleString('en-US')} lb`;

export const MPH_PER_KMH = 1 / 1.609344;

/** A span of game time in seconds, as "1 h 25 min" or "40 min". */
export function formatDuration(seconds: number): string {
  const m = Math.max(0, Math.round(seconds / 60));
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
}

/** Time of day from game seconds, as "16:32". */
export function formatTimeOfDay(seconds: number): string {
  const m = Math.floor(seconds / 60) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const formatMoney = (amount: number): string =>
  `${amount < 0 ? '-' : ''}$${Math.abs(Math.round(amount)).toLocaleString()}`;
