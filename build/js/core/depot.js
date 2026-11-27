const HEADING_TO = { north: 0, west: Math.PI / 2, south: Math.PI, east: -Math.PI / 2 };
/**
 * Lays out a depot in `lot` with its gate on `gateSide`. Layout is defined in local coordinates
 * (u across the gate side, v from the gate inwards) and mapped to world axes for that side.
 */
export function makeDepot(id, name, place, lot, gateSide, y = 0, gateHalf = 22) {
    const W = gateSide === 'north' || gateSide === 'south' ? lot.x1 - lot.x0 : lot.z1 - lot.z0;
    const D = gateSide === 'north' || gateSide === 'south' ? lot.z1 - lot.z0 : lot.x1 - lot.x0;
    /** Local (u, v) to world (x, z): u runs along the gate side, v inwards from it. */
    const toWorld = (u, v) => {
        switch (gateSide) {
            case 'south': return { x: lot.x0 + u, z: lot.z1 - v };
            case 'north': return { x: lot.x1 - u, z: lot.z0 + v };
            case 'east': return { x: lot.x1 - v, z: lot.z1 - u };
            default: return { x: lot.x0 + v, z: lot.z0 + u };
        }
    };
    const rect = (u0, v0, u1, v1) => {
        const a = toWorld(u0, v0), b = toWorld(u1, v1);
        return { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z) };
    };
    const houseDepth = Math.min(40, D * 0.36);
    const house = rect(12, D - 6 - houseDepth, W - 12, D - 6);
    const yard = rect(2, 0, W - 2, D - 6 - houseDepth);
    const face = D - 6 - houseDepth; // v of the loading face
    const bays = [];
    let n = 1;
    for (let u = 20; u <= W - 18; u += 10) {
        const c = toWorld(u, face - 10.5);
        bays.push({ n: n++, x: c.x, z: c.z, along: gateSide === 'north' || gateSide === 'south' ? 'z' : 'x', length: 20, width: 4.6 });
    }
    const t = 0.4;
    const fences = [
        rect(0, 0, t, D), rect(W - t, 0, W, D), rect(0, D - t, W, D),
        rect(0, 0.6, W / 2 - gateHalf, 0.6 + t), rect(W / 2 + gateHalf, 0.6, W, 0.6 + t),
    ];
    const gate = toWorld(W / 2, 0);
    const s = toWorld(W / 2, face - 22);
    return {
        id, name, place, lot, house, yard, gateSide, gate, gateHalf, bays, fences, y,
        start: { x: s.x, z: s.z, heading: HEADING_TO[gateSide] },
    };
}
export const inRect = (r, x, z, margin = 0) => x > r.x0 - margin && x < r.x1 + margin && z > r.z0 - margin && z < r.z1 + margin;
/** True when every point is inside the bay (with a little tolerance). */
export function rigInBay(bay, points) {
    const hx = (bay.along === 'x' ? bay.length : bay.width) / 2 + 0.6;
    const hz = (bay.along === 'z' ? bay.length : bay.width) / 2 + 0.6;
    return points.every((p) => Math.abs(p.x - bay.x) < hx && Math.abs(p.z - bay.z) < hz);
}
