import * as THREE from 'three';
import { EDGE, FUEL_PRICE_PER_PERCENT, GRASS_LIMIT, HALF_WIDTH, LANE, MAX_DRIVE_BEFORE_BREAK, MAX_DRIVE_PER_DAY, MEDIAN, SIM_HZ, TIME_SCALE, TOW_FEE, WRECK_FEE, } from './core/config.js';
import { DEPOT, dockT, inYard } from './core/depot.js';
import { Environment } from './core/environment.js';
import { setMaxAnisotropy } from './core/gfx.js';
import { acceptOffer, destinationRoad, makeOffers, settle } from './core/jobs.js';
import { clamp, formatClock, formatMoney, wrapAngle } from './core/math.js';
import { RoadIndex } from './core/network.js';
import { smoothstep, valueNoise } from './core/noise.js';
import { HIGHWAY, JUNCTION_HALF, LOCAL_EDGE, junction, junctionIndexNear, junctionOf, junctionT, nearestCamera, nearestStation, nextStation, speedLimitAt, } from './core/road.js';
import { EngineAudio } from './ui/audio.js';
import { Hud } from './ui/hud.js';
import { Input } from './ui/input.js';
import { Minimap } from './ui/minimap.js';
import { Traffic } from './vehicles/traffic.js';
import { Truck } from './vehicles/truck.js';
import { Forest } from './world/forest.js';
import { Junctions, signalState } from './world/junctions.js';
import { LocalRoads } from './world/localRoads.js';
import { FuelStation, RoadSigns, SpeedCamera } from './world/props.js';
import { RoadMesh } from './world/roadMesh.js';
import { Atmosphere } from './world/sky.js';
import { Terrain } from './world/terrain.js';
var CameraMode;
(function (CameraMode) {
    CameraMode[CameraMode["Chase"] = 0] = "Chase";
    CameraMode[CameraMode["Cab"] = 1] = "Cab";
    CameraMode[CameraMode["High"] = 2] = "High";
})(CameraMode || (CameraMode = {}));
const SAVE_KEY = 'longhaul-money';
const STEP = 1 / SIM_HZ;
const HOUR = 3600;
const STOP_LINE = JUNCTION_HALF - 2;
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
        this.state = 'menu';
        this.job = null;
        this.offers = [];
        this.money = loadMoney();
        this.simTime = 0;
        // Driver: hours awake and driving-time counters, in game seconds.
        this.awake = 2 * HOUR;
        this.driveSinceBreak = 0;
        this.driveToday = 0;
        this.restTimer = 0;
        // Rule tracking.
        this.lastIndicated = { left: -99, right: -99 };
        this.lastLane = 2;
        this.wrongWayTime = 0;
        this.keepRightTime = 0;
        this.fineCooldown = new Map();
        this.lastBlink = false;
        this.hoursFined = { break: 0, day: 0 };
        // Camera.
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
        /** Where the truck may drive at (t, l) on a road. */
        this.limits = (road, t, l) => {
            if (road === HIGHWAY) {
                const box = Math.abs(t - junctionT(junctionIndexNear(t))) < JUNCTION_HALF - 1;
                const station = l > 0 && Math.abs(t - nearestStation(t)) < 48;
                return {
                    min: box ? -(HALF_WIDTH + 12) : -GRASS_LIMIT,
                    max: box ? HALF_WIDTH + 12 : station ? HALF_WIDTH + 10 : GRASS_LIMIT,
                    barrier: Math.abs(t - junctionT(junctionIndexNear(t))) > JUNCTION_HALF - 3,
                    paved: Math.abs(l) <= HALF_WIDTH + 0.5 || (box && Math.abs(l) <= HALF_WIDTH + 12) || (station && l < HALF_WIDTH + 30),
                };
            }
            const L = road.length;
            const start = t < 14;
            const yard = inYard(road, t, l);
            return {
                min: start ? -26 : t > L - 12 ? -DEPOT.turnLeft : -20,
                max: start ? 26 : t > L - DEPOT.yardFrom ? DEPOT.wall + 1.5 : 20,
                barrier: false,
                paved: Math.abs(l) <= LOCAL_EDGE + 0.5 || yard || (start && Math.abs(l) < 26),
            };
        };
        // ---------------------------------------------------------------- simulation
        this.onHit = (damage, message) => {
            this.truck.damage = Math.min(100, this.truck.damage + damage);
            this.shake = Math.min(1, this.shake + damage * 0.06);
            if (this.hitCooldown <= 0 && damage > 0.6) {
                this.hud.toast(message);
                this.hitCooldown = 1.4;
            }
        };
        this.onSlide = () => {
            this.shake = Math.max(this.shake, 0.3);
            if (this.slideCooldown <= 0) {
                this.hud.toast('Too fast for this bend!', 1.6);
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
        this.terrain = new Terrain(this.scene);
        this.highwayMesh = new RoadMesh(this.scene);
        this.localRoads = new LocalRoads(this.scene);
        this.junctions = new Junctions(this.scene);
        this.forest = new Forest(this.scene, (road, t, l) => this.isSite(road, t, l));
        this.station = new FuelStation(this.scene);
        this.speedCamera = new SpeedCamera(this.scene);
        this.signs = new RoadSigns(this.scene);
        this.truck = new Truck(this.scene);
        this.traffic = new Traffic(this.scene, this.truck, (k, approach) => signalState(k, approach, this.simTime));
        this.mirrors = [-1, 1].map((side) => this.makeMirror(side));
        this.hud = new Hud(uiRoot, this.input.isTouchDevice, () => this.setPaused(false));
        this.minimap = new Minimap(this.hud.minimap);
        const unlock = () => this.audio.unlock();
        this.input.bindTouchButton(this.hud.touch.left, 'left', unlock);
        this.input.bindTouchButton(this.hud.touch.right, 'right', unlock);
        this.input.bindTouchButton(this.hud.touch.brake, 'brake', unlock);
        this.input.bindTouchButton(this.hud.touch.throttle, 'throttle', unlock);
        this.input.onPress((code) => this.onKey(code));
        addEventListener('resize', () => this.resize());
        addEventListener('blur', () => this.setPaused(true));
        this.resize();
        this.indexAnchor = this.highwayT;
        this.index = new RoadIndex(this.indexAnchor);
        this.localRoads.update(this.index.roads);
        this.cameraHeading = this.truck.trailerHeading;
        const p = this.truck.pose();
        this.forest.reset(this.index, { x: p.x, z: p.z, highwayT: this.highwayT });
        this.traffic.reset();
        this.syncWorld(0, 1);
        this.openMenu();
        void document.fonts?.ready.then(() => {
            this.truck.paintTrailer(this.job?.cargo ?? null);
            this.signs.invalidate();
        });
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
        return { truck: this.truck, env: this.env, state: () => this.state, job: () => this.job, money: () => this.money, guidance: () => this.guidance(), dock: () => this.dockAlignment() };
    }
    /** Where the truck is along the highway (at its junction while it is up a side road). */
    get highwayT() {
        const tr = this.truck;
        if (tr.road === HIGHWAY)
            return tr.t;
        return junctionOf(tr.road)?.t ?? tr.t;
    }
    // ---------------------------------------------------------------- jobs
    openMenu() {
        this.state = 'menu';
        const leg = this.truck.road === HIGHWAY ? 0 : this.truck.t;
        this.offers = makeOffers(this.highwayT, leg);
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
        this.signs.setJob(this.job);
        this.hud.hideMenus();
        this.hud.setJob(this.job);
        this.state = 'driving';
        this.audio.unlock();
        this.hud.toast(`Deliver ${offer.cargo.toLowerCase()} to ${offer.destination}, dock ${offer.dock}`, 3.5);
    }
    finishJob(delivered, docked = true) {
        const job = this.job;
        if (!job)
            return;
        const rows = [];
        let title;
        const fines = job.fines.reduce((a, f) => a + f.amount, 0);
        if (delivered) {
            const s = settle(job, this.truck.damage, docked);
            this.money += s.net;
            title = !docked ? 'Trailer dropped in the yard' : s.late ? 'Delivered, but late' : 'Delivered on time';
            rows.push(['Job pay', formatMoney(job.pay)], [`Cargo damage (${Math.round(this.truck.damage)}%)`, formatMoney(-s.damageCut)], ['Late penalty', formatMoney(-s.lateCut)]);
            if (!docked)
                rows.push(['Not docked (yard staff fee)', formatMoney(-s.dropCut)]);
            rows.push(['Truck repair', formatMoney(-s.repair)], ['Time taken', `${formatClock(job.elapsed / 60)} of ${formatClock(job.deadline / 60)} h`]);
            for (const f of job.fines)
                rows.push([`Fine: ${f.reason} (paid)`, formatMoney(-f.amount)]);
            if (job.fuelSpent)
                rows.push(['Fuel (paid)', formatMoney(-job.fuelSpent)]);
            rows.push(['This job', formatMoney(s.net - fines - job.fuelSpent)]);
        }
        else {
            this.money -= WRECK_FEE;
            title = 'Truck wrecked';
            rows.push(['Load lost', job.cargo], ['Tow and repair', formatMoney(-WRECK_FEE)]);
            this.truck.speed = 0;
            this.truck.resetToLane();
        }
        rows.push(['Bank balance', formatMoney(this.money)]);
        saveMoney(this.money);
        this.truck.damage = 0;
        this.truck.parkingBrake = true;
        this.job = null;
        this.truck.paintTrailer(null);
        this.signs.setJob(null);
        this.hud.setJob(null);
        this.hud.prompt('');
        this.state = 'result';
        this.hud.showResult(title, rows, () => this.openMenu());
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
                this.hud.setMirrors(this.mirrorsOn);
                break;
            case 'KeyM':
                this.audio.muted = !this.audio.muted;
                this.hud.toast(this.audio.muted ? 'Sound off' : 'Sound on', 1.2);
                break;
            case 'KeyR':
                if (driving)
                    this.onRecover();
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
            case 'KeyF':
                this.tryRest();
                break;
            case 'Enter':
                this.tryDrop();
                break;
            default: break;
        }
    }
    onRecover() {
        const tr = this.truck;
        if (tr.fuel <= 0 && Math.abs(tr.speed) < 1) {
            tr.fuel = 35;
            this.money -= TOW_FEE;
            this.hud.toast(`Tow truck brought fuel · ${formatMoney(-TOW_FEE)}`, 2.5);
        }
        else if (Math.abs(tr.speed) < 3) {
            tr.resetToLane();
            this.hud.toast('Recovered onto the road', 1.5);
        }
        else
            this.hud.toast('Stop first to recover', 1.5);
    }
    atRestPlace() {
        const tr = this.truck;
        if (tr.road === HIGHWAY)
            return tr.l > HALF_WIDTH && Math.abs(tr.t - nearestStation(tr.t)) < 48;
        return inYard(tr.road, tr.t, tr.l);
    }
    tryRest() {
        const tr = this.truck;
        if (Math.abs(tr.speed) > 0.3 || !tr.parkingBrake) {
            this.hud.toast('Stop and apply the parking brake (Space) to rest', 2.2);
            return;
        }
        if (!this.atRestPlace()) {
            this.hud.toast('You can only rest at a truck stop or a depot yard', 2.2);
            return;
        }
        const sleep = this.awake > 8 * HOUR || this.driveToday > 6 * HOUR;
        const gameSeconds = sleep ? 9 * HOUR : 0.75 * HOUR;
        this.env.skip(gameSeconds);
        if (this.job)
            this.job.elapsed += gameSeconds;
        this.driveSinceBreak = 0;
        if (sleep) {
            this.awake = 0;
            this.driveToday = 0;
            this.hoursFined.day = 0;
        }
        this.hoursFined.break = 0;
        this.restTimer = 2.6;
        this.state = 'resting';
        this.hud.fade(sleep ? `Sleeping 9 hours… awake at ${this.env.clock}` : `45-minute break… back on the road at ${this.env.clock}`);
    }
    tryDrop() {
        const tr = this.truck, job = this.job;
        if (!job)
            return;
        const road = destinationRoad(job);
        if (tr.road !== road || !inYard(road, tr.t, tr.l)) {
            this.hud.toast('You can only drop the trailer in the destination yard', 2);
            return;
        }
        if (Math.abs(tr.speed) > 0.3 || !tr.parkingBrake) {
            this.hud.toast('Stop and apply the parking brake first', 1.8);
            return;
        }
        this.finishJob(true, false);
    }
    // ---------------------------------------------------------------- the road network
    isSite(road, t, l) {
        if (road === HIGHWAY) {
            if (l > 0 && l < 110 && Math.abs(t - nearestStation(t)) < 110)
                return true;
            return Math.abs(t - junctionT(junctionIndexNear(t))) < 130 && Math.abs(l) < 90;
        }
        if (t > road.length - DEPOT.yardFrom - 40 && l > -30 && l < DEPOT.wall + 40)
            return true;
        return t < 60 && Math.abs(l) < 60;
    }
    /** Travel heading of the truck along its road (the road's direction, or reversed). */
    travelHeading() {
        const tr = this.truck;
        return tr.road.frame(tr.t).heading + (Math.cos(tr.yaw) >= 0 ? 0 : Math.PI);
    }
    /** Hands the truck from the highway to a side road and back as it turns at a junction. */
    updateAttachment() {
        const tr = this.truck;
        const before = this.travelHeading();
        if (tr.road === HIGHWAY) {
            const j = junction(junctionIndexNear(tr.t));
            if (Math.abs(tr.t - j.t) > JUNCTION_HALF)
                return;
            if (Math.abs(tr.l) < HALF_WIDTH + 1.5)
                return;
            const road = j.roads[tr.l > 0 ? 0 : 1];
            const { x, z } = tr.pose();
            const p = road.project(x, z, 2);
            tr.attach(road, p.t, p.l);
        }
        else {
            if (tr.t > 1)
                return;
            const j = junctionOf(tr.road);
            if (!j)
                return;
            const { x, z } = tr.pose();
            const p = HIGHWAY.project(x, z, j.t);
            if (Math.abs(p.l) > HALF_WIDTH + 1)
                return;
            tr.attach(HIGHWAY, p.t, p.l);
        }
        // Turning onto another road: was it signalled?
        const turn = wrapAngle(this.travelHeading() - before);
        if (Math.abs(turn) < 0.6 || Math.abs(tr.speed) < 1)
            return;
        const dir = turn > 0 ? 'left' : 'right';
        if (this.simTime - this.lastIndicated[dir] > 8)
            this.fine('signal-turn', `Turned ${dir} without signalling`, 80, 10);
        this.lastLane = this.laneIndex();
    }
    laneIndex() {
        const l = this.truck.l;
        if (this.truck.road !== HIGHWAY)
            return l >= 0 ? 0 : -1;
        const a = Math.abs(l);
        if (a < MEDIAN || a > EDGE)
            return 99;
        return Math.sign(l) * (1 + Math.floor((a - MEDIAN) / LANE));
    }
    get fatigue() { return smoothstep(13 * HOUR, 18 * HOUR, this.awake); }
    update(dt) {
        if (this.state === 'paused')
            return;
        if (this.state === 'resting') {
            this.restTimer -= dt;
            if (this.restTimer <= 0) {
                this.state = 'driving';
                this.hud.fade(null);
            }
        }
        this.accumulator += dt;
        let steps = 0;
        const controls = this.input.read();
        while (this.accumulator >= STEP && steps < 12) {
            if (this.state === 'driving')
                this.simulate(STEP, controls);
            else if (this.state !== 'resting')
                this.traffic.step(STEP);
            this.accumulator -= STEP;
            steps++;
        }
        if (steps === 12)
            this.accumulator = 0;
        if (this.state !== 'resting')
            this.env.step(dt);
        if (this.state === 'driving')
            this.feedback(controls);
        const tr = this.truck;
        const ebLoad = tr.engineBrake && tr.throttle < 0.05 && tr.speed > 1.5 && !tr.reverse ? 1 : 0;
        this.audio.update({
            rpm: tr.rpm, throttle: tr.throttle, horn: controls.horn, driving: this.state === 'driving',
            engineBrake: ebLoad, rain: this.env.rain, sliding: tr.sliding,
        });
        if (tr.blinkOn !== this.lastBlink) {
            this.lastBlink = tr.blinkOn;
            if (this.state === 'driving')
                this.audio.tick();
        }
        if (tr.airRelease)
            this.audio.airHiss();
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
        if (!job || this.state !== 'driving')
            return;
        const tr = this.truck;
        this.simTime += dt;
        const prevRoad = tr.road, prevT = tr.t;
        const drift = this.fatigue > 0.2 ? (valueNoise(this.simTime * 0.35, 3.7) - 0.5) * 0.09 * this.fatigue : 0;
        tr.step(dt, controls, {
            tonnes: job.tonnes, grip: this.env.grip, drift, limits: this.limits,
            onHit: this.onHit, onSlide: this.onSlide, onWarning: this.onWarning,
        });
        this.updateAttachment();
        this.collideDepot();
        this.traffic.step(dt);
        this.traffic.collide(this.onHit);
        this.hitCooldown -= dt;
        this.slideCooldown -= dt;
        // Game clock, hours of service and tiredness.
        const gameDt = dt * TIME_SCALE;
        job.elapsed += gameDt;
        this.awake += gameDt;
        if (Math.abs(tr.speed) > 1) {
            this.driveSinceBreak += gameDt;
            this.driveToday += gameDt;
        }
        if (this.driveSinceBreak > MAX_DRIVE_BEFORE_BREAK * HOUR + this.hoursFined.break * HOUR) {
            this.fine('break', 'Drove over 4.5 h without a break', 150, 0);
            this.hoursFined.break++;
        }
        if (this.driveToday > MAX_DRIVE_PER_DAY * HOUR + this.hoursFined.day * HOUR) {
            this.fine('day', 'Exceeded 9 h daily driving', 250, 0);
            this.hoursFined.day++;
        }
        if (tr.indicator === 'left' || tr.indicator === 'hazard')
            this.lastIndicated.left = this.simTime;
        if (tr.indicator === 'right' || tr.indicator === 'hazard')
            this.lastIndicated.right = this.simTime;
        if (tr.road === prevRoad)
            this.checkRules(prevT);
        const site = tr.road === HIGHWAY && tr.l > HALF_WIDTH + 0.4 && Math.abs(tr.t - nearestStation(tr.t)) < 48;
        if (site && Math.abs(tr.speed) < 0.3 && tr.parkingBrake && tr.fuel < 99.9) {
            const added = Math.min(100 - tr.fuel, 10 * dt);
            tr.fuel += added;
            this.money -= added * FUEL_PRICE_PER_PERCENT;
            job.fuelSpent += added * FUEL_PRICE_PER_PERCENT;
        }
        if (this.isDocked()) {
            this.finishJob(true, true);
            return;
        }
        if (tr.damage >= 100)
            this.finishJob(false);
    }
    /** Red lights, speed cameras, signalling, wrong-way driving and lane discipline. */
    checkRules(prevT) {
        const tr = this.truck;
        const t = tr.t;
        if (tr.road === HIGHWAY) {
            const k = junctionIndexNear(t);
            const jt = junctionT(k);
            const red = signalState(k, 'highway', this.simTime) === 'red';
            if (red && tr.l > 0 && prevT < jt - STOP_LINE && t >= jt - STOP_LINE)
                this.fine('red', 'Ran a red light', 200);
            if (red && tr.l < 0 && prevT > jt + STOP_LINE && t <= jt + STOP_LINE)
                this.fine('red', 'Ran a red light', 200);
            const cam = nearestCamera(t);
            const limit = speedLimitAt(HIGHWAY, t);
            if (prevT < cam && t >= cam && tr.kmh > limit + 5) {
                this.fine('camera', `Speed camera: ${Math.round(tr.kmh)} in a ${limit} zone`, Math.round(((tr.kmh - limit) * 12) / 10) * 10 + 80, 5);
            }
            const forward = Math.cos(tr.yaw);
            const inBox = Math.abs(t - jt) < JUNCTION_HALF + 10;
            const wrong = !inBox && Math.abs(tr.speed) > 2 && ((tr.l > MEDIAN && forward < -0.3) || (tr.l < -MEDIAN && forward > 0.3));
            this.wrongWayTime = wrong ? this.wrongWayTime + STEP : 0;
            if (this.wrongWayTime > 2)
                this.fine('wrong-way', 'Driving the wrong way', 300, 30);
            // Changing lanes without signalling.
            const lane = this.laneIndex();
            if (lane !== 99 && this.lastLane !== 99 && lane !== this.lastLane && !inBox && Math.abs(tr.speed) > 5 && Math.sign(lane) === Math.sign(this.lastLane)) {
                const towardRight = (lane > this.lastLane) === (tr.l > 0) ? forward > 0 : forward < 0;
                const dir = towardRight ? 'right' : 'left';
                if (this.simTime - this.lastIndicated[dir] > 4)
                    this.fine('lane', 'Changed lanes without signalling', 60, 12);
                // A completed lane change cancels the indicator, as drivers expect.
                if (tr.indicator === dir)
                    tr.indicator = null;
            }
            if (lane !== 99)
                this.lastLane = lane;
        }
        else {
            const k = junctionOf(tr.road)?.index ?? 0;
            if (signalState(k, 'local', this.simTime) === 'red' && prevT > 9 && t <= 9 && tr.l < 0)
                this.fine('red', 'Ran a red light', 200);
            const forward = Math.cos(tr.yaw);
            const wrongSide = t > 30 && t < tr.road.length - DEPOT.yardFrom && Math.abs(tr.speed) > 5 && ((tr.l < -0.5 && forward > 0.3) || (tr.l > 0.5 && forward < -0.3));
            this.keepRightTime = wrongSide ? this.keepRightTime + STEP : 0;
            if (this.keepRightTime > 5)
                this.fine('keep-right', 'Driving on the wrong side of the road', 100, 20);
        }
    }
    /** The warehouse wall and yard fence stop the rig. */
    collideDepot() {
        const tr = this.truck;
        if (tr.road === HIGHWAY)
            return;
        const L = tr.road.length;
        if (tr.t < L - DEPOT.yardFrom - 30)
            return;
        for (const p of tr.bodyPoints()) {
            const inHouse = p.t > L - DEPOT.houseFrom - 1 && p.t < L - DEPOT.houseTo + 1;
            const overWall = inHouse ? p.l - (DEPOT.wall - 0.15) : -1;
            const overFence = p.t - (L + DEPOT.beyondEnd - 0.4);
            if (overWall > 0) {
                tr.l -= overWall;
                if (Math.abs(tr.speed) > 0.8)
                    this.onHit(Math.abs(tr.speed) * 2, 'Hit the dock wall!');
                tr.speed = 0;
            }
            if (overFence > 0) {
                tr.t -= overFence;
                if (Math.abs(tr.speed) > 0.8)
                    this.onHit(Math.abs(tr.speed) * 1.5, 'Hit the fence');
                tr.speed = 0;
            }
        }
    }
    /** How well the trailer is lined up with its dock: distance and angle. */
    dockAlignment() {
        const job = this.job, tr = this.truck;
        if (!job)
            return null;
        const road = destinationRoad(job);
        if (tr.road !== road || tr.t < road.length - DEPOT.yardFrom - 30)
            return null;
        const rear = tr.trailerRear();
        const p = road.project(rear.x, rear.z, tr.t);
        const facing = road.frame(p.t).heading + Math.PI / 2; // trailer nose pointing back at the road
        return { offset: p.t - dockT(road, job.dock), gap: DEPOT.wall - p.l, angle: wrapAngle(tr.trailerHeading - facing) };
    }
    isDocked() {
        const a = this.dockAlignment();
        const tr = this.truck;
        return !!a && Math.abs(a.offset) < 0.9 && a.gap < 1.4 && Math.abs(a.angle) < 0.14 && Math.abs(tr.speed) < 0.1 && tr.parkingBrake;
    }
    // ---------------------------------------------------------------- guidance and HUD
    guidance() {
        const job = this.job, tr = this.truck;
        if (!job)
            return null;
        const dest = destinationRoad(job);
        const j = junction(job.junction);
        const yardAt = dest.length - DEPOT.yardFrom;
        const dockWorld = dest.toWorld(dockT(dest, job.dock), DEPOT.wall - 8);
        const target = { x: dockWorld.x, z: dockWorld.z };
        const toDepot = { road: dest, from: 0, to: dest.length - 60 };
        if (tr.road === dest) {
            if (tr.t < yardAt)
                return { arrow: 'straight', text: `Continue to ${job.destination} depot`, distance: yardAt - tr.t, legs: [{ road: dest, from: tr.t, to: dest.length - 60 }], target };
            return { arrow: 'dock', text: `Reverse onto dock ${job.dock}`, distance: 0, legs: [], target };
        }
        if (tr.road === HIGHWAY) {
            const dir = Math.cos(tr.yaw) >= 0 ? 1 : -1;
            const ahead = (j.t - tr.t) * dir;
            if (ahead > -JUNCTION_HALF) {
                const turn = (job.side === 0) === (dir > 0) ? 'right' : 'left';
                return {
                    arrow: turn, text: `Turn ${turn} at junction ${j.index + 1} to ${job.destination}`, distance: Math.max(0, ahead),
                    legs: [{ road: HIGHWAY, from: tr.t, to: j.t }, toDepot], target,
                };
            }
            const k = junctionIndexNear(tr.t + dir * 3000);
            const next = [k - 1, k, k + 1].map(junction).filter((q) => (q.t - tr.t) * dir > JUNCTION_HALF).sort((a, b) => Math.abs(a.t - tr.t) - Math.abs(b.t - tr.t))[0];
            const at = next ? next.t : tr.t + dir * 3000;
            return { arrow: 'uturn', text: `Missed it: U-turn at junction ${(next?.index ?? 0) + 1}`, distance: Math.abs(at - tr.t), legs: [{ road: HIGHWAY, from: tr.t, to: at }], target };
        }
        const here = junctionOf(tr.road);
        if (!here)
            return null;
        const away = Math.cos(tr.yaw) > 0;
        if (away && tr.t > 20)
            return { arrow: 'uturn', text: 'Turn around and head back to the highway', distance: tr.t, legs: [{ road: tr.road, from: tr.t, to: 0 }], target };
        if (here.index === j.index) {
            return { arrow: 'straight', text: `Go straight across junction ${j.index + 1}`, distance: tr.t, legs: [{ road: tr.road, from: tr.t, to: 0 }, toDepot], target };
        }
        const wantForward = j.t > here.t;
        const fromRight = here.roads[0] === tr.road;
        const turn = fromRight === wantForward ? 'right' : 'left';
        return {
            arrow: turn, text: `Turn ${turn} onto Highway 9`, distance: tr.t,
            legs: [{ road: tr.road, from: tr.t, to: 0 }, { road: HIGHWAY, from: here.t, to: j.t }, toDepot], target,
        };
    }
    updateHud() {
        const tr = this.truck;
        this.hud.setMirrors(this.mirrorsOn && this.state !== 'menu' && this.state !== 'result');
        const g = this.guidance();
        const legsLength = g ? g.legs.reduce((a, leg) => a + Math.abs(leg.to - leg.from), 0) : 0;
        this.hud.update({
            kmh: tr.kmh, limit: speedLimitAt(tr.road, tr.t), gear: tr.gearLabel, automatic: tr.automatic, rpm: tr.rpm,
            fuel: tr.fuel, air: tr.air, damage: tr.damage, money: this.money,
            indicatorLeft: tr.blinkOn && (tr.indicator === 'left' || tr.indicator === 'hazard'),
            indicatorRight: tr.blinkOn && (tr.indicator === 'right' || tr.indicator === 'hazard'),
            parkingBrake: tr.parkingBrake, engineBrake: tr.engineBrake, lights: tr.lights,
        }, this.job, legsLength / 1000);
        if (g) {
            const d = g.distance;
            this.hud.setGps(g.arrow, g.text, g.arrow === 'dock' ? '' : d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`);
        }
        const breakLeft = MAX_DRIVE_BEFORE_BREAK * HOUR - this.driveSinceBreak;
        const dayLeft = MAX_DRIVE_PER_DAY * HOUR - this.driveToday;
        const weather = this.env.rain > 0.4 ? 'Rain' : this.env.cloud > 0.5 ? 'Overcast' : this.env.darkness > 0.5 ? 'Clear night' : 'Clear';
        this.hud.setStatus(`Day ${this.env.day} · ${this.env.clock}`, weather, `Break due ${formatClock(Math.max(0, breakLeft) / 60)} · day ${formatClock(Math.max(0, dayLeft) / 60)}`, breakLeft < 0.5 * HOUR || dayLeft < 0.5 * HOUR);
        const blink = this.fatigue > 0.3 && Math.sin(this.simTime * 0.8) > 0.93 ? this.fatigue * 0.8 : 0;
        this.hud.setFatigue(this.fatigue, blink);
        const p = tr.pose();
        this.minimap.draw(p.x, p.z, p.heading, this.highwayT, this.index.roads, g?.legs ?? [], g?.target ?? null);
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
        const dock = this.dockAlignment();
        if (dock && tr.t > destinationRoad(job).length - DEPOT.yardFrom) {
            const deg = Math.round((dock.angle * 180) / Math.PI);
            if (Math.abs(dock.offset) < 0.9 && dock.gap < 1.4 && Math.abs(dock.angle) < 0.14)
                return say(Math.abs(tr.speed) > 0.1 ? 'On the dock: stop' : 'On the dock: apply the parking brake (Space)');
            return say(`Dock ${job.dock}: ${dock.offset > 0 ? 'back' : 'forward'} ${Math.abs(dock.offset).toFixed(1)} m · ${dock.gap.toFixed(1)} m to wall · ${Math.abs(deg)}° · Enter drops the trailer here`);
        }
        if (this.wrongWayTime > 0.5)
            return say('Wrong way! Turn around');
        if (this.keepRightTime > 1.5)
            return say('Keep to the right-hand lane');
        if (this.fatigue > 0.35)
            return say('You are exhausted: rest at a truck stop (F)');
        if (tr.road === HIGHWAY) {
            const site = tr.l > HALF_WIDTH + 0.4 && Math.abs(tr.t - nearestStation(tr.t)) < 48;
            if (site) {
                if (Math.abs(tr.speed) < 0.3 && tr.parkingBrake)
                    return say(tr.fuel < 99.9 ? `Refuelling… ${Math.round(tr.fuel)}%` : 'Tank full · F to rest');
                return say('Stop and apply the parking brake to refuel or rest');
            }
            const k = junctionIndexNear(tr.t);
            const jt = junctionT(k);
            const toLine = (jt - STOP_LINE - tr.t) * (tr.l > 0 ? 1 : -1);
            const light = signalState(k, 'highway', this.simTime);
            if (toLine > 0 && toLine < 250 && light !== 'green')
                return say(light === 'amber' ? 'Amber light: stop if you safely can' : 'Red light ahead: stop at the line');
            const bend = HIGHWAY.sharpestAhead(tr.t + 40, 220);
            if (Math.abs(bend.curvature) > 1 / 420 && tr.kmh > 70)
                return say(`Sharp ${bend.curvature > 0 ? 'left' : 'right'} bend ahead: slow down`);
            const camAhead = nearestCamera(tr.t + 300) - tr.t;
            if (camAhead > 120 && camAhead < 300)
                return say(`Speed camera ahead · ${speedLimitAt(HIGHWAY, tr.t)} km/h`);
        }
        else {
            const k = junctionOf(tr.road)?.index ?? 0;
            const light = signalState(k, 'local', this.simTime);
            if (tr.t > 9 && tr.t < 160 && Math.cos(tr.yaw) < 0 && light !== 'green')
                return say('Red light at the junction: stop at the line');
            const bend = tr.road.sharpestAhead(tr.t + 20, 150);
            if (Math.abs(bend.curvature) > 1 / 200 && tr.kmh > 50 && Math.cos(tr.yaw) > 0)
                return say('Tight bend ahead: slow down');
        }
        if (tr.fuel <= 0)
            return say(`Out of fuel: press R to call a tow (${formatMoney(TOW_FEE)})`);
        if (tr.fuel < 15)
            return say(`Fuel low: next truck stop ${((nextStation(this.highwayT) - this.highwayT) / 1000).toFixed(1)} km`);
        if (this.env.darkness > 0.5 && tr.lights === 0)
            return say('It is dark: switch your headlights on (L)');
        if (this.traffic.impatience > 6)
            return say('Traffic is queuing behind you');
        say('');
    }
    // ---------------------------------------------------------------- presentation
    makeMirror(side) {
        const camera = new THREE.PerspectiveCamera(28, 150 / 220, 0.5, 2500);
        const target = new THREE.WebGLRenderTarget(192, 288, { type: THREE.HalfFloatType });
        const scene = new THREE.Scene();
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: target.texture, side: THREE.DoubleSide, toneMapped: true }));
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
            const rect = rects[i];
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
    /**
     * Lowers the render resolution if frames are consistently slow, and only raises it again
     * after a long run of fast frames, so it never flip-flops (each change costs a brief hitch).
     */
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
        const anchor = this.highwayT;
        if (Math.abs(anchor - this.indexAnchor) > 300) {
            this.indexAnchor = anchor;
            this.index = new RoadIndex(anchor);
            this.localRoads.update(this.index.roads);
        }
        tr.sync(alpha, this.env.darkness);
        this.traffic.sync(alpha);
        this.highwayMesh.update(anchor);
        this.junctions.update(anchor, this.simTime);
        this.signs.update(anchor);
        this.station.update(anchor);
        this.speedCamera.update(anchor);
        this.updateCamera(dt, alpha);
        const p = tr.pose(alpha);
        this.forest.update(this.index, { x: p.x, z: p.z, highwayT: anchor });
        this.atmosphere.update(dt, this.env, p.x, p.y, p.z, this.camera);
        this.terrain.update(p.x, p.z, this.index, this.camera);
    }
    updateCamera(dt, alpha) {
        const tr = this.truck;
        const { x, y, z, heading, trailerHeading } = tr.pose(alpha);
        const ease = (rate) => 1 - Math.exp(-dt * rate);
        this.clock += dt;
        this.shake = Math.max(0, this.shake - dt * 1.6);
        const sx = this.shake * 0.25 * Math.sin(this.clock * 31) * Math.cos(this.clock * 7);
        const sy = this.shake * 0.2 * Math.sin(this.clock * 27 + 1.3);
        const fov = (this.cameraMode === CameraMode.Cab ? 64 : 56) + Math.min(1, tr.kmh / 120) * 12;
        if (Math.abs(this.camera.fov - fov) > 0.01) {
            this.camera.fov += (fov - this.camera.fov) * ease(1.5);
            this.camera.updateProjectionMatrix();
        }
        const cam = this.camera;
        if (this.state === 'menu' || this.state === 'result') {
            this.orbit += dt * 0.08;
            const mx = x + Math.sin(heading) * 7, mz = z + Math.cos(heading) * 7;
            cam.position.set(mx + Math.sin(this.orbit + heading) * 30, y + 7, mz + Math.cos(this.orbit + heading) * 30);
            cam.lookAt(mx, y + 2.5, mz);
            this.cameraPos.copy(cam.position);
            this.cameraHeading = heading;
            return;
        }
        if (this.cameraMode === CameraMode.Cab) {
            const c = Math.cos(heading), s = Math.sin(heading);
            const lx = -0.6, ly = 3.1, lz = -2.55;
            // Glance into the turn, as a driver does.
            const look = clamp(tr.steer * 0.35, -0.35, 0.35);
            cam.position.set(x + lx * c + lz * s + sx * 0.3, y + ly + sy * 0.3, z - lx * s + lz * c);
            cam.lookAt(x + lx * c - 60 * Math.sin(heading - look), y + 2.6, z - lx * s - 60 * Math.cos(heading - look));
            this.cameraPos.copy(cam.position);
            this.cameraHeading = heading;
            return;
        }
        // In reverse the camera lifts high behind the rig so the trailer can be lined up.
        const between = trailerHeading + wrapAngle(heading - trailerHeading) * 0.6;
        this.cameraHeading += wrapAngle(between - this.cameraHeading) * ease(2.2);
        const high = this.cameraMode === CameraMode.High || tr.reverse;
        const dist = high ? 40 : 25 + Math.min(1, tr.kmh / 100) * 3;
        const height = high ? 19 : 6.4;
        const want = new THREE.Vector3(x + Math.sin(this.cameraHeading) * dist, y + height, z + Math.cos(this.cameraHeading) * dist);
        this.cameraPos.lerp(want, ease(4));
        cam.position.set(this.cameraPos.x + sx, this.cameraPos.y + sy, this.cameraPos.z);
        this.lookAt.set(x - Math.sin(this.cameraHeading) * (high ? 6 : 22), y + (high ? 1 : 3.2), z - Math.cos(this.cameraHeading) * (high ? 6 : 22));
        cam.lookAt(this.lookAt);
    }
}
