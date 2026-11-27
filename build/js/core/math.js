export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
export const rand = (lo, hi) => lo + Math.random() * (hi - lo);
export const pick = (items) => items[Math.floor(Math.random() * items.length)];
export function shuffle(items) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}
/** Wraps an angle to the range (-PI, PI]. */
export function wrapAngle(a) {
    while (a > Math.PI)
        a -= 2 * Math.PI;
    while (a < -Math.PI)
        a += 2 * Math.PI;
    return a;
}
export const formatKm = (metres) => (metres / 1000).toFixed(metres < 10000 ? 1 : 0);
export function formatClock(seconds) {
    const s = Math.max(0, Math.round(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export const formatMoney = (amount) => `${amount < 0 ? '-' : ''}$${Math.abs(Math.round(amount)).toLocaleString()}`;
