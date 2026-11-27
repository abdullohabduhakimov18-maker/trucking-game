import * as THREE from 'three';
import { City, DIR_VEC, GATE_HALF, axisOf, dirBetween, headingOf, nodePos, rightOf, signalAt, step, streetName, turnOf, } from './core/city.js';
import { CITY_LIMIT, LANE_W, ROAD_HALF, SIM_HZ, STOP_LINE, TIME_SCALE } from './core/config.js';
import { Environment } from './core/environment.js';
import { setMaxAnisotropy } from './core/gfx.js';
import { acceptOffer, makeOffers, settle } from './core/jobs.js';
import { formatClock, formatMoney, wrapAngle } from './core/math.js';
import { EngineAudio } from './ui/audio.js';
import { Hud } from './ui/hud.js';
import { Input } from './ui/input.js';
import { Minimap } from './ui/minimap.js';
import { Traffic } from './vehicles/traffic.js';
import { Truck } from './vehicles/truck.js';
import { CityMesh } from './world/cityMesh.js';
import { Horizon } from './world/horizon.js';
import { DeliveryMarker } from './world/marker.js';
import { Pedestrians } from './world/pedestrians.js';
import { Atmosphere } from './world/sky.js';
var CameraMode;
(function (CameraMode) {
    CameraMode[CameraMode["Chase"] = 0] = "Chase";
    CameraMode[CameraMode["Cab"] = 1] = "Cab";
    CameraMode[CameraMode["High"] = 2] = "High";
})(CameraMode || (CameraMode = {}));
const SAVE_KEY = 'longhaul-money';
const STEP = 1 / SIM_HZ;
const TRUCK_RADIUS = 1.3;
function loadMoney() {
    try {
        return Number(localStorage.getItem(SAVE_KEY)) || 0;
    }
    catch {
        return 0;
    }
}
function saveMoney(value) {
    try {
        localStorage.setItem(SAVE_KEY, String(Math.round(value)));
    }
    catch { /* storage unavailable */ }
}
export class Game {
    constructor(canvas, uiRoot) {
        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(58, 1, 0.3, 20000);
        this.input = new Input();
        this.audio = new EngineAudio();
        this.env = new Environment();
        this.city = new City();
        this.state = 'menu';
        this.job = null;
        this.offers = [];
        this.money = loadMoney();
        this.simTime = 0;
        // Rule tracking.
        this.lastIndicated = { left: -99, right: -99 };
        this.fineCooldown = new Map();
        this.pavementTime = 0;
        this.wrongSideTime = 0;
        this.speedingTime = 0;
        this.boxEntryHeading = null;
        this.lastBlink = false;
        this.guide = null;
        this.guideTimer = 0;
        // Camera and mirrors.
        this.cameraMode = CameraMode.Chase;
        this.cameraHeading = 0;
        this.orbit = 0;
        this.cameraPos = new THREE.Vector3();
        this.lookAt = new THREE.Vector3();
        this.shake = 0;
        this.clock = 0;
        this.mirrorsOn = true;
        this.mirrorView = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
        this.hitCooldown = 0;
        this.slideCooldown = 0;
        this.hudTimer = 0;
        this.accumulator = 0;
        this.lastFrame = performance.now();
        this.pixelRatio = Math.min(devicePixelRatio || 1, 2);
        this.frameTimes = [];
        this.sinceResize = 0;
        // ---------------------------------------------------------------- simulation
        this.onSlide = () => {
            this.shake = Math.max(this.shake, 0.3);
            if (this.slideCooldown <= 0) {
                this.hud.toast('Too fast for this corner!', 1.6);
                this.slideCooldown = 3;
            }
        };
        this.onWarning = (message) => { this.hud.toast(message, 2.5); };
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
        this.renderer.setPixelRatio(this.pixelRatio);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.shadowMap.autoUpdate = false;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 0.62;
        setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
        this.atmosphere = new Atmosphere(this.scene, this.renderer);
        this.horizon = new Horizon(this.scene);
        this.cityMesh = new CityMesh(this.scene, this.city);
        this.pedestrians = new Pedestrians(this.scene, this.city);
        this.marker = new DeliveryMarker(this.scene);
        this.truck = new Truck(this.scene);
        const start = this.city.warehouse.start;
        this.truck.place(start.x, start.z, start.heading);
        this.traffic = new Traffic(this.scene);
        this.traffic.reset(start.x, start.z);
        this.mirrors = [-1, 1].map((side) => this.makeMirror(side));
        this.hud = new Hud(uiRoot, this.input.isTouchDevice, () => this.setPaused(false));
        this.minimap = new Minimap(this.hud.minimap, this.city);
        const unlock = () => this.audio.unlock();
        this.input.bindTouchButton(this.hud.touch.left, 'left', unlock);
        this.input.bindTouchButton(this.hud.touch.right, 'right', unlock);
        this.input.bindTouchButton(this.hud.touch.brake, 'brake', unlock);
        this.input.bindTouchButton(this.hud.touch.throttle, 'throttle', unlock);
        this.input.onPress((code) => this.onKey(code));
        addEventListener('resize', () => this.resize());
        addEventListener('blur', () => this.setPaused(true));
        this.resize();
        this.cameraHeading = start.heading;
        this.syncWorld(0, 1);
        this.openMenu();
        void document.fonts?.ready.then(() => this.truck.paintTrailer(this.job?.cargo ?? null));
    }
    start() {
        const frame = (now) => {
            requestAnimationFrame(frame);
            const elapsed = (now - this.lastFrame) / 1000;
            this.lastFrame = now;
            this.adaptResolution(elapsed);
            this.update(Math.min(0.1, elapsed));
            this.render();
        };
        requestAnimationFrame(frame);
    }
    /** Test hooks (used only by automated test drives). */
    debug() {
        return { truck: this.truck, city: this.city, env: this.env, state: () => this.state, job: () => this.job, money: () => this.money, guidance: () => this.guidance() };
    }
    // ---------------------------------------------------------------- jobs
    openMenu() {
        this.state = 'menu';
        this.offers = makeOffers(this.city, this.truck.x, this.truck.z);
        this.hud.showOffers(this.offers, (i) => this.startJob(i));
    }
    startJob(index) {
        const offer = this.offers[index];
        if (!offer || this.state !== 'menu')
            return;
        this.job = acceptOffer(offer);
        this.truck.damage = 0;
        this.truck.parkingBrake = true;
        this.truck.paintTrailer(offer.cargo);
        this.marker.show(offer.zone, offer.business);
        this.hud.hideMenus();
        this.hud.setJob(this.job);
        this.state = 'driving';
        this.guide = null;
        this.audio.unlock();
        this.hud.toast(`Deliver ${offer.cargo.toLowerCase()} to ${offer.business}, ${offer.zone.address}`, 4);
    }
    finishJob() {
        const job = this.job;
        if (!job)
            return;
        const s = settle(job, this.truck.damage);
        const fines = job.fines.reduce((a, f) => a + f.amount, 0);
        this.money += s.net;
        const rows = [
            ['Delivered to', `${job.business}, ${job.zone.address}`],
            ['Time taken', `${formatClock(job.elapsed / 60)} of ${formatClock(job.deadline / 60)} h`],
            ['Job pay', formatMoney(job.pay)],
            [`Cargo damage (${Math.round(this.truck.damage)}%)`, formatMoney(-s.damageCut)],
            ['Late penalty', formatMoney(-s.lateCut)],
            ['Truck repair', formatMoney(-s.repair)],
        ];
        for (const f of job.fines)
            rows.push([`Fine: ${f.reason} (paid)`, formatMoney(-f.amount)]);
        rows.push(['You earned', formatMoney(s.net - fines)], ['Bank balance', formatMoney(this.money)]);
        saveMoney(this.money);
        this.truck.damage = 0;
        this.job = null;
        this.marker.hide();
        this.truck.paintTrailer(null);
        this.hud.setJob(null);
        this.hud.prompt('');
        this.state = 'result';
        this.hud.showResult(s.late ? 'Delivery complete (late)' : 'Delivery complete!', rows, () => this.openMenu());
    }
    fine(key, reason, amount, cooldown = 20) {
        const job = this.job;
        if (!job)
            return;
        if ((this.fineCooldown.get(key) ?? -999) > this.simTime)
            return;
        this.fineCooldown.set(key, this.simTime + cooldown);
        this.money -= amount;
        job.fines.push({ reason, amount });
        this.hud.toast(`Fined ${formatMoney(amount)}: ${reason}`, 3);
    }
    // ---------------------------------------------------------------- controls
    setPaused(paused) {
        if (paused && this.state === 'driving')
            this.state = 'paused';
        else if (!paused && this.state === 'paused')
            this.state = 'driving';
        else
            return;
        this.hud.setPaused(paused);
    }
    onKey(code) {
        const tr = this.truck;
        const driving = this.state === 'driving';
        switch (code) {
            case 'F1':
                this.hud.toggleHelp();
                break;
            case 'Escape':
                if (!this.hud.toggleHelp(false))
                    this.setPaused(driving);
                break;
            case 'KeyP':
                this.setPaused(driving);
                break;
            case 'KeyC':
                this.cameraMode = (this.cameraMode + 1) % 3;
                break;
            case 'KeyV':
                this.mirrorsOn = !this.mirrorsOn;
                break;
            case 'KeyM':
                this.audio.muted = !this.audio.muted;
                this.hud.toast(this.audio.muted ? 'Sound off' : 'Sound on', 1.2);
                break;
            case 'Minus':
            case 'NumpadSubtract':
                this.hud.toast(`Volume ${Math.round(this.audio.adjustVolume(-0.1) * 100)}%`, 1);
                break;
            case 'Equal':
            case 'NumpadAdd':
                this.hud.toast(`Volume ${Math.round(this.audio.adjustVolume(0.1) * 100)}%`, 1);
                break;
            case 'Digit1':
            case 'Digit2':
            case 'Digit3':
                if (this.state === 'menu')
                    this.startJob(Number(code.slice(5)) - 1);
                break;
            default: break;
        }
        if (!driving)
            return;
        switch (code) {
            case 'KeyQ':
                tr.toggleIndicator('left');
                break;
            case 'KeyE':
                tr.toggleIndicator('right');
                break;
            case 'KeyX':
                tr.toggleIndicator('hazard');
                break;
            case 'Space':
                tr.parkingBrake = !tr.parkingBrake;
                this.audio.airHiss();
                if (tr.parkingBrake && tr.kmh > 15)
                    this.hud.toast('Parking brake applied while moving!', 1.6);
                break;
            case 'KeyB':
                tr.engineBrake = !tr.engineBrake;
                this.hud.toast(tr.engineBrake ? 'Engine brake on' : 'Engine brake off', 1.2);
                break;
            case 'KeyG':
                tr.automatic = !tr.automatic;
                this.hud.toast(tr.automatic ? 'Automatic gearbox' : 'Manual gearbox: Shift up, Z down', 1.8);
                break;
            case 'ShiftLeft':
            case 'ShiftRight':
                if (!tr.automatic && !tr.shiftUp())
                    this.hud.toast('Top gear', 0.8);
                break;
            case 'KeyZ':
                if (!tr.automatic && !tr.shiftDown())
                    this.hud.toast('Engine would over-rev', 1);
                break;
            case 'KeyL':
                tr.lights = (tr.lights + 1) % 3;
                this.hud.toast(['Lights off', 'Dipped headlights', 'Main beam'][tr.lights], 1);
                break;
            case 'KeyR':
                this.recover();
                break;
            default: break;
        }
    }
    /** Puts the rig back on the nearest street lane, facing along it. */
    recover() {
        const tr = this.truck;
        if (Math.abs(tr.speed) > 1) {
            this.hud.toast('Stop first to recover', 1.5);
            return;
        }
        const loc = this.city.locate(tr.x, tr.z, tr.heading);
        if (loc.kind === 'yard') {
            const s = this.city.warehouse.start;
            tr.place(s.x, s.z, s.heading);
            return;
        }
        const d = loc.kind === 'segment' ? loc.dir : 0;
        const node = loc.kind === 'segment' ? loc.node : step(loc.node, d);
        const p = nodePos(node);
        const [dx, dz] = DIR_VEC[d];
        const [rx, rz] = rightOf(d);
        const back = Math.max(STOP_LINE + 18, Math.min(110, loc.distance + 0));
        const lane = ROAD_HALF - LANE_W / 2;
        tr.place(p.x - dx * back + rx * lane, p.z - dz * back + rz * lane, headingOf(d));
        this.hud.toast('Recovered onto the street', 1.5);
    }
    hit(damage, message) {
        this.truck.damage = Math.min(100, this.truck.damage + damage);
        this.shake = Math.min(1, this.shake + damage * 0.06);
        if (this.hitCooldown <= 0 && damage > 0.6) {
            this.hud.toast(message);
            this.hitCooldown = 1.4;
        }
    }
    update(dt) {
        if (this.state === 'paused')
            return;
        this.accumulator += dt;
        let steps = 0;
        const controls = this.input.read();
        while (this.accumulator >= STEP && steps < 12) {
            if (this.state === 'driving')
                this.simulate(STEP, controls);
            else
                this.traffic.step(STEP, this.truck.bodyCircles(), this.truck.x, this.truck.z);
            this.accumulator -= STEP;
            steps++;
        }
        if (steps === 12)
            this.accumulator = 0;
        this.env.step(dt);
        if (this.state === 'driving')
            this.feedback(controls);
        const tr = this.truck;
        this.audio.update({
            rpm: tr.rpm, throttle: tr.throttle, horn: controls.horn, driving: this.state === 'driving',
            engineBrake: tr.engineBrake && tr.throttle < 0.05 && tr.speed > 1.5 && !tr.reverse ? 1 : 0,
            rain: this.env.rain, sliding: tr.sliding,
        });
        if (tr.blinkOn !== this.lastBlink) {
            this.lastBlink = tr.blinkOn;
            if (this.state === 'driving')
                this.audio.tick();
        }
        if (tr.airRelease)
            this.audio.airHiss();
        this.pedestrians.update(dt, this.clock, tr.bodyCircles());
        this.syncWorld(dt, this.accumulator / STEP);
        this.hud.tick(dt);
        this.hudTimer -= dt;
        if (this.hudTimer <= 0) {
            this.hudTimer = 0.08;
            this.updateHud();
        }
    }
    simulate(dt, controls) {
        const job = this.job;
        if (!job)
            return;
        const tr = this.truck;
        this.simTime += dt;
        const before = { x: tr.x, z: tr.z, heading: tr.heading };
        tr.step(dt, controls, {
            tonnes: job.tonnes, grip: this.env.grip,
            raised: (x, z) => this.city.isRaised(x, z),
            onSlide: this.onSlide, onWarning: this.onWarning,
        });
        this.collideBuildings();
        const body = tr.bodyCircles();
        this.traffic.step(dt, body, tr.x, tr.z, this.holdTraffic());
        const impact = this.traffic.collide(body, tr.speed);
        // Nudges at walking pace are not worth a claim; real knocks are.
        if (impact > 1.5) {
            this.hit((impact - 1.2) * 1.4, 'Collision!');
            tr.speed *= 0.6;
        }
        this.hitCooldown -= dt;
        this.slideCooldown -= dt;
        job.elapsed += dt * TIME_SCALE;
        if (tr.indicator === 'left' || tr.indicator === 'hazard')
            this.lastIndicated.left = this.simTime;
        if (tr.indicator === 'right' || tr.indicator === 'hazard')
            this.lastIndicated.right = this.simTime;
        this.checkRules(before, dt);
        if (this.inLoadingZone() && Math.abs(tr.speed) < 0.2 && tr.parkingBrake) {
            this.finishJob();
            return;
        }
        if (tr.damage >= 100) {
            this.hud.toast('The truck is badly damaged: towed back to the warehouse', 3);
            const s = this.city.warehouse.start;
            tr.place(s.x, s.z, s.heading);
            tr.damage = 60;
        }
    }
    /** Buildings, fences and the warehouse are solid; the rig slides along them. */
    collideBuildings() {
        const tr = this.truck;
        const solids = this.city.solidsNear(tr.x, tr.z);
        let worst = 0;
        for (let pass = 0; pass < 2; pass++) {
            for (const c of tr.bodyCircles()) {
                for (const r of solids) {
                    const nx = Math.max(r.x0, Math.min(c.x, r.x1)), nz = Math.max(r.z0, Math.min(c.z, r.z1));
                    const dx = c.x - nx, dz = c.z - nz;
                    const d = Math.hypot(dx, dz);
                    if (d >= TRUCK_RADIUS)
                        continue;
                    let px, pz;
                    if (d > 1e-4) {
                        px = (dx / d) * (TRUCK_RADIUS - d);
                        pz = (dz / d) * (TRUCK_RADIUS - d);
                    }
                    else {
                        // Centre inside the rectangle: push out through the nearest side.
                        const left = c.x - r.x0, right = r.x1 - c.x, top = c.z - r.z0, bottom = r.z1 - c.z;
                        const m = Math.min(left, right, top, bottom);
                        px = m === left ? -(left + TRUCK_RADIUS) : m === right ? right + TRUCK_RADIUS : 0;
                        pz = m === top ? -(top + TRUCK_RADIUS) : m === bottom ? bottom + TRUCK_RADIUS : 0;
                    }
                    tr.shove(px, pz);
                    const fx = -Math.sin(tr.heading), fz = -Math.cos(tr.heading);
                    const into = Math.abs((fx * px + fz * pz) / (Math.hypot(px, pz) || 1));
                    worst = Math.max(worst, Math.abs(tr.speed) * into);
                    tr.speed *= 1 - 0.5 * into;
                }
            }
        }
        if (worst > 2)
            this.hit((worst - 1.8) * 2, 'Hit a building!');
        else if (worst > 0.4 && this.hitCooldown <= 0) {
            this.hud.toast('Scraping the wall: back up and swing wider', 1.6);
            this.hitCooldown = 1.6;
        }
    }
    /** Red lights, signalling, speeding, pavements and lane discipline. */
    checkRules(before, dt) {
        const tr = this.truck;
        const loc = this.city.locate(tr.x, tr.z, tr.heading);
        // Front of the cab crossing a stop line on red.
        const fx = -Math.sin(tr.heading), fz = -Math.cos(tr.heading);
        const frontPrev = { x: before.x + fx * 3.2, z: before.z + fz * 3.2 };
        const front = { x: tr.x + fx * 3.2, z: tr.z + fz * 3.2 };
        const near = this.city.locate(front.x, front.z, tr.heading);
        if (near.kind === 'box' && tr.speed > 1) {
            const p = nodePos(near.node);
            for (const d of [0, 1, 2, 3]) {
                const [dx, dz] = DIR_VEC[d];
                if (fx * dx + fz * dz < 0.7)
                    continue;
                const a0 = (frontPrev.x - p.x) * dx + (frontPrev.z - p.z) * dz;
                const a1 = (front.x - p.x) * dx + (front.z - p.z) * dz;
                if (a0 < -STOP_LINE && a1 >= -STOP_LINE && signalAt(near.node.i, near.node.j, axisOf(d), this.traffic.time) === 'red') {
                    this.fine('red', 'Ran a red light', 200, 8);
                }
            }
        }
        // Turning without signalling: compare heading entering and leaving each intersection.
        if (loc.kind === 'box') {
            if (this.boxEntryHeading === null)
                this.boxEntryHeading = tr.heading;
        }
        else if (this.boxEntryHeading !== null) {
            const turn = wrapAngle(tr.heading - this.boxEntryHeading);
            this.boxEntryHeading = null;
            if (Math.abs(turn) > 0.9 && tr.speed > 0.5) {
                const dir = turn > 0 ? 'left' : 'right';
                if (this.simTime - this.lastIndicated[dir] > 8)
                    this.fine('signal', `Turned ${dir} without signalling`, 60, 6);
            }
        }
        // Speeding.
        const limit = this.city.inYard(tr.x, tr.z) ? 10 : CITY_LIMIT;
        this.speedingTime = tr.kmh > limit + 6 ? this.speedingTime + dt : 0;
        if (this.speedingTime > 3)
            this.fine('speed', `Speeding: ${Math.round(tr.kmh)} in a ${limit} zone`, 120, 30);
        // Driving on the pavement (cab wheels up on the kerb).
        this.pavementTime = this.city.isRaised(tr.x, tr.z) && Math.abs(tr.speed) > 1 ? this.pavementTime + dt : 0;
        if (this.pavementTime > 1.2)
            this.fine('pavement', 'Drove on the pavement', 100, 15);
        // Wrong side of the street, away from intersections.
        if (loc.kind === 'segment' && loc.distance > STOP_LINE + 6) {
            const p = nodePos(loc.node);
            const [rx, rz] = rightOf(loc.dir);
            const across = (tr.x - p.x) * rx + (tr.z - p.z) * rz;
            this.wrongSideTime = across < -0.8 && tr.speed > 2 ? this.wrongSideTime + dt : 0;
        }
        else
            this.wrongSideTime = 0;
        if (this.wrongSideTime > 3)
            this.fine('wrong-side', 'Driving on the wrong side of the road', 150, 20);
    }
    /**
     * While the rig is in the yard or pulling out of the gate, a yard marshal holds traffic on the
     * street outside: invisible markers across both carriageways each side of the gate.
     */
    holdTraffic() {
        const tr = this.truck, w = this.city.warehouse;
        const nearGate = Math.abs(tr.x - w.gateX) < GATE_HALF + 40 && tr.z > w.house.z1 && tr.z < w.gateZ + 2 * ROAD_HALF + 8;
        if (!nearGate && !this.city.inYard(tr.x, tr.z))
            return [];
        const street = w.gateZ + ROAD_HALF; // centreline of the street outside the gate
        const out = [];
        for (const side of [-1, 1])
            for (let l = -ROAD_HALF + 1; l < ROAD_HALF; l += 2)
                out.push({ x: w.gateX + side * (GATE_HALF + 30), z: street + l });
        return out;
    }
    /** The whole rig is parked inside the loading zone. */
    inLoadingZone() {
        const job = this.job;
        if (!job)
            return false;
        const z = job.zone;
        const [dx, dz] = DIR_VEC[z.dir];
        const [rx, rz] = rightOf(z.dir);
        return this.truck.bodyCircles().every((c) => {
            const along = (c.x - z.x) * dx + (c.z - z.z) * dz;
            const across = (c.x - z.x) * rx + (c.z - z.z) * rz;
            return Math.abs(along) < z.length / 2 + 1 && Math.abs(across) < 2.6;
        });
    }
    // ---------------------------------------------------------------- guidance and HUD
    /** Turn-by-turn directions to the loading zone, recomputed as the truck moves. */
    guidance() {
        const job = this.job, tr = this.truck;
        if (!job)
            return null;
        const zone = job.zone;
        const target = { x: zone.x, z: zone.z };
        const loc = this.city.locate(tr.x, tr.z, tr.heading);
        const here = { x: tr.x, z: tr.z };
        const toZone = Math.hypot(zone.x - tr.x, zone.z - tr.z);
        const describe = (node, inDir, distance) => {
            // Already on the destination block, heading the right way.
            if (node.i === zone.b.i && node.j === zone.b.j && inDir === zone.dir) {
                return { arrow: 'arrive', text: `${job.business} is on your right: stop in the loading zone`, distance: toZone, route: [here, target], remaining: toZone };
            }
            const path = this.city.route(node, inDir, zone.b, zone.dir);
            if (!path)
                return { arrow: 'uturn', text: 'Turn around when it is safe', distance: 0, route: [here, target], remaining: toZone };
            const points = [here, nodePos(node), ...path.map(nodePos)];
            points[points.length - 1] = target;
            let dir = inDir, at = node, dist = distance;
            for (let k = 0; k < path.length; k++) {
                const out = dirBetween(at, path[k]);
                const turn = turnOf(dir, out);
                if (turn !== 0) {
                    const name = streetName(at, out);
                    return { arrow: turn < 0 ? 'left' : 'right', text: `Turn ${turn < 0 ? 'left' : 'right'} onto ${name}`, distance: dist, route: points, remaining: distance + path.length * 130 };
                }
                dist += 130;
                dir = out;
                at = path[k];
                if (at.i === zone.a.i && at.j === zone.a.j && dir === zone.dir)
                    break;
            }
            return { arrow: 'straight', text: `Continue on ${streetName(node, inDir)}: ${job.business} ahead on the right`, distance: dist, route: points, remaining: distance + path.length * 130 };
        };
        if (loc.kind === 'yard') {
            // Out of the gate: which way along the street?
            const gate = this.city.warehouse;
            const gateNodeWest = { i: gate.block.bi, j: gate.block.bj + 1 };
            const gateNodeEast = { i: gate.block.bi + 1, j: gate.block.bj + 1 };
            const east = this.city.route(gateNodeEast, 0, zone.b, zone.dir);
            const west = this.city.route(gateNodeWest, 2, zone.b, zone.dir);
            const goEast = !west || (east !== null && east.length <= west.length);
            const name = streetName(gateNodeEast, 0);
            // Facing south out of the gate, east is to the left.
            const g = describe(goEast ? gateNodeEast : gateNodeWest, goEast ? 0 : 2, 65);
            return { ...g, arrow: goEast ? 'left' : 'right', text: `Leave the yard and turn ${goEast ? 'left' : 'right'} onto ${name}`, distance: Math.max(0, gate.gateZ - tr.z) };
        }
        if (loc.kind === 'segment')
            return describe(loc.node, loc.dir, loc.distance);
        if (loc.kind === 'box') {
            // In an intersection: guide from the exit we are heading for.
            const d = [0, 1, 2, 3].reduce((best, k) => (Math.cos(headingOf(k) - tr.heading) > Math.cos(headingOf(best) - tr.heading) ? k : best), 0);
            const next = step(loc.node, d);
            return describe(next, d, 130);
        }
        return { arrow: 'uturn', text: 'Get back onto the street', distance: 0, route: [here, target], remaining: toZone };
    }
    updateHud() {
        const tr = this.truck;
        this.guideTimer -= 0.08;
        if (this.job && (this.guideTimer <= 0 || !this.guide)) {
            this.guide = this.guidance();
            this.guideTimer = 0.4;
        }
        const g = this.job ? this.guide : null;
        this.hud.setMirrors(this.mirrorsOn && this.state !== 'menu' && this.state !== 'result');
        this.hud.update({
            kmh: tr.kmh, limit: this.city.inYard(tr.x, tr.z) ? 10 : CITY_LIMIT, gear: tr.gearLabel, automatic: tr.automatic, rpm: tr.rpm,
            fuel: tr.fuel, air: tr.air, damage: tr.damage, money: this.money,
            indicatorLeft: tr.blinkOn && (tr.indicator === 'left' || tr.indicator === 'hazard'),
            indicatorRight: tr.blinkOn && (tr.indicator === 'right' || tr.indicator === 'hazard'),
            parkingBrake: tr.parkingBrake, engineBrake: tr.engineBrake, lights: tr.lights,
        }, this.job, g?.remaining ?? 0);
        if (g) {
            const d = g.distance;
            this.hud.setGps(g.arrow, g.text, d < 5 ? '' : d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`);
        }
        const weather = this.env.rain > 0.4 ? 'Rain' : this.env.cloud > 0.5 ? 'Overcast' : this.env.darkness > 0.5 ? 'Clear night' : 'Clear';
        this.hud.setStatus(`Day ${this.env.day} · ${this.env.clock}`, weather);
        const p = tr.pose();
        this.minimap.draw(p.x, p.z, p.heading, g?.route ?? [], this.job ? { x: this.job.zone.x, z: this.job.zone.z } : null);
    }
    /** Context prompts, most important first. */
    feedback(controls) {
        const tr = this.truck, job = this.job;
        if (!job)
            return;
        const say = (text) => this.hud.prompt(text);
        if (tr.parkingBrake && controls.throttle)
            return say('Release the parking brake: Space');
        if (tr.air < 5.5)
            return say(`Low air pressure ${tr.air.toFixed(1)} bar: ease off the brakes`);
        if (this.inLoadingZone())
            return say(Math.abs(tr.speed) > 0.2 ? 'In the loading zone: stop' : 'Apply the parking brake (Space) to deliver');
        const toZone = Math.hypot(job.zone.x - tr.x, job.zone.z - tr.z);
        if (toZone < 60)
            return say('Pull fully into the yellow loading zone on the right');
        if (this.wrongSideTime > 1)
            return say('Keep to the right-hand side of the road');
        if (this.pavementTime > 0.4)
            return say('You are on the pavement!');
        // The light ahead.
        const loc = this.city.locate(tr.x, tr.z, tr.heading);
        if (loc.kind === 'segment' && loc.distance < 70 && tr.speed > 0.5) {
            const light = signalAt(loc.node.i, loc.node.j, axisOf(loc.dir), this.traffic.time);
            if (light !== 'green')
                return say(light === 'amber' ? 'Amber light: stop if you safely can' : 'Red light: stop at the line');
        }
        if (this.guide && this.guide.distance < 90 && (this.guide.arrow === 'left' || this.guide.arrow === 'right')) {
            const dir = this.guide.arrow;
            if (this.simTime - this.lastIndicated[dir] > 1)
                return say(`Signal ${dir} (${dir === 'left' ? 'Q' : 'E'}) before you turn, and swing wide with the trailer`);
        }
        if (tr.fuel < 10)
            return say('Fuel is low');
        if (this.env.darkness > 0.5 && tr.lights === 0)
            return say('It is dark: switch your headlights on (L)');
        if (this.traffic.impatience > 6)
            return say('Traffic is queuing behind you');
        say('');
    }
    // ---------------------------------------------------------------- presentation
    makeMirror(side) {
        const camera = new THREE.PerspectiveCamera(30, 150 / 220, 0.5, 2500);
        const target = new THREE.WebGLRenderTarget(192, 288, { type: THREE.HalfFloatType });
        const scene = new THREE.Scene();
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: target.texture, side: THREE.DoubleSide }));
        quad.scale.x = -1; // a mirror shows the world reversed left to right
        scene.add(quad);
        return { camera, target, scene, side };
    }
    render() {
        const r = this.renderer;
        r.shadowMap.needsUpdate = true;
        r.render(this.scene, this.camera);
        if (!this.mirrorsOn || this.state === 'menu' || this.state === 'result')
            return;
        const rects = this.hud.mirrorRects();
        if (rects.length < 2)
            return;
        const cab = this.truck.cab;
        cab.updateMatrixWorld();
        this.mirrors.forEach((m, i) => {
            const rect = rects[m.side < 0 ? 0 : 1] ?? rects[i];
            const pos = cab.localToWorld(new THREE.Vector3(m.side * 1.6, 3.05, -2.75));
            const look = cab.localToWorld(new THREE.Vector3(m.side * 2.4, 1.6, 25));
            m.camera.position.copy(pos);
            m.camera.lookAt(look);
            m.camera.aspect = rect.w / rect.h;
            m.camera.updateProjectionMatrix();
            r.setRenderTarget(m.target);
            r.render(this.scene, m.camera);
            r.setRenderTarget(null);
            r.setViewport(rect.x, rect.y, rect.w, rect.h);
            r.setScissor(rect.x, rect.y, rect.w, rect.h);
            r.setScissorTest(true);
            r.render(m.scene, this.mirrorView);
        });
        r.setScissorTest(false);
        r.setViewport(0, 0, innerWidth, innerHeight);
    }
    resize() {
        this.renderer.setSize(innerWidth, innerHeight, false);
        this.camera.aspect = innerWidth / innerHeight;
        this.camera.updateProjectionMatrix();
    }
    /** Lowers the render resolution if frames are consistently slow; raises it again only after a long good run. */
    adaptResolution(elapsed) {
        this.frameTimes.push(elapsed);
        this.sinceResize += elapsed;
        if (this.frameTimes.length < 120)
            return;
        const sorted = [...this.frameTimes].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)];
        this.frameTimes = [];
        const max = Math.min(devicePixelRatio || 1, 2);
        let next = this.pixelRatio;
        if (median > 1 / 40)
            next = Math.max(0.6, this.pixelRatio - 0.2);
        else if (median < 1 / 75 && this.sinceResize > 15)
            next = Math.min(max, this.pixelRatio + 0.1);
        if (Math.abs(next - this.pixelRatio) > 0.01) {
            this.sinceResize = 0;
            this.pixelRatio = next;
            this.renderer.setPixelRatio(next);
            this.resize();
        }
    }
    syncWorld(dt, alpha) {
        const tr = this.truck;
        this.clock += dt;
        tr.sync(alpha, this.env.darkness);
        this.traffic.sync(alpha, this.env.darkness);
        this.cityMesh.update(this.traffic.time, this.env.darkness);
        this.updateCamera(dt, alpha);
        const p = tr.pose(alpha);
        this.marker.update(this.clock, p.x, p.z);
        this.atmosphere.update(dt, this.env, p.x, p.y, p.z, this.camera);
        this.horizon.follow(this.camera);
    }
    updateCamera(dt, alpha) {
        const tr = this.truck;
        const { x, y, z, heading, trailerHeading } = tr.pose(alpha);
        const ease = (rate) => 1 - Math.exp(-dt * rate);
        this.shake = Math.max(0, this.shake - dt * 1.6);
        const sx = this.shake * 0.25 * Math.sin(this.clock * 31) * Math.cos(this.clock * 7);
        const sy = this.shake * 0.2 * Math.sin(this.clock * 27 + 1.3);
        const fov = (this.cameraMode === CameraMode.Cab ? 66 : 58) + Math.min(1, tr.kmh / 90) * 8;
        if (Math.abs(this.camera.fov - fov) > 0.01) {
            this.camera.fov += (fov - this.camera.fov) * ease(1.5);
            this.camera.updateProjectionMatrix();
        }
        const cam = this.camera;
        if (this.state === 'menu' || this.state === 'result') {
            this.orbit += dt * 0.08;
            const mx = x + Math.sin(heading) * 7, mz = z + Math.cos(heading) * 7;
            cam.position.set(mx + Math.sin(this.orbit + heading) * 30, y + 9, mz + Math.cos(this.orbit + heading) * 30);
            cam.lookAt(mx, y + 2.5, mz);
            this.cameraPos.copy(cam.position);
            this.cameraHeading = heading;
            return;
        }
        if (this.cameraMode === CameraMode.Cab) {
            const c = Math.cos(heading), s = Math.sin(heading);
            const lx = -0.6, ly = 3.1, lz = -2.55;
            // Glance into the turn, as a driver does.
            const look = Math.max(-0.45, Math.min(0.45, -tr.steer * 0.45));
            cam.position.set(x + lx * c + lz * s + sx * 0.3, y + ly + sy * 0.3, z - lx * s + lz * c);
            cam.lookAt(x + lx * c - 60 * Math.sin(heading + look), y + 2.6, z - lx * s - 60 * Math.cos(heading + look));
            this.cameraPos.copy(cam.position);
            this.cameraHeading = heading;
            return;
        }
        const between = trailerHeading + wrapAngle(heading - trailerHeading) * 0.6;
        this.cameraHeading += wrapAngle(between - this.cameraHeading) * ease(2.2);
        const high = this.cameraMode === CameraMode.High || tr.reverse;
        const dist = high ? 34 : 22 + Math.min(1, tr.kmh / 60) * 3;
        const height = high ? 22 : 7;
        const want = new THREE.Vector3(x + Math.sin(this.cameraHeading) * dist, y + height, z + Math.cos(this.cameraHeading) * dist);
        this.cameraPos.lerp(want, ease(4));
        cam.position.set(this.cameraPos.x + sx, this.cameraPos.y + sy, this.cameraPos.z);
        this.lookAt.set(x - Math.sin(this.cameraHeading) * (high ? 4 : 18), y + (high ? 1 : 3.2), z - Math.cos(this.cameraHeading) * (high ? 4 : 18));
        cam.lookAt(this.lookAt);
    }
}
