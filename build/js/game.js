import * as THREE from 'three';
import { CITY_HALF, City, DIR_VEC, LINES, axisOf, headingOf, lineAt, nodePos, rightOf, signalAt, step, streetName, } from './core/city.js';
import { CITY_LIMIT, CURB_HEIGHT, MOBILE, TANK_GALLONS, LANE_W, PITCH, ROAD_HALF, SIM_HZ, STOP_LINE, TIME_SCALE } from './core/config.js';
import { Career } from './core/career.js';
import { rigInBay } from './core/depot.js';
import { Environment } from './core/environment.js';
import { setMaxAnisotropy } from './core/gfx.js';
import { PLACE_INFO, acceptOffer, makeOffers, settle } from './core/jobs.js';
import { MPH_PER_KMH, formatDuration, formatMiles, formatMoney, formatPounds, wrapAngle } from './core/math.js';
import { Navigator } from './core/navigator.js';
import { smoothstep } from './core/noise.js';
import { LAKE, ROAD_LANE, Region } from './core/region.js';
import { EngineAudio } from './ui/audio.js';
import { Hud } from './ui/hud.js';
import { Input } from './ui/input.js';
import { Minimap } from './ui/minimap.js';
import { TouchControls } from './ui/touch.js';
import { RoadTraffic } from './vehicles/roadTraffic.js';
import { Traffic } from './vehicles/traffic.js';
import { Truck } from './vehicles/truck.js';
import { CityMesh } from './world/cityMesh.js';
import { Countryside } from './world/countryside.js';
import { Debris } from './world/debris.js';
import { buildDepot } from './world/depots.js';
import { Horizon } from './world/horizon.js';
import { BayMarker } from './world/marker.js';
import { Pedestrians } from './world/pedestrians.js';
import { Atmosphere } from './world/sky.js';
import { Terrain } from './world/terrain.js';
var CameraMode;
(function (CameraMode) {
    CameraMode[CameraMode["Chase"] = 0] = "Chase";
    CameraMode[CameraMode["Cab"] = 1] = "Cab";
    CameraMode[CameraMode["High"] = 2] = "High";
})(CameraMode || (CameraMode = {}));
const STEP = 1 / SIM_HZ;
const TRUCK_RADIUS = 1.3;
const YARD_LIMIT = 20;
export class Game {
    constructor(canvas, uiRoot) {
        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(58, 1, 0.3, 20000);
        this.input = new Input();
        this.audio = new EngineAudio();
        this.touchControls = null;
        this.env = new Environment();
        this.city = new City();
        this.region = new Region();
        this.career = new Career();
        this.steamTimer = 0;
        /** Tree trunks near the rig (refreshed a few times a second), solid like walls. */
        this.trunks = [];
        this.trunkTimer = 0;
        // Fuel: average use (gallons per metre) for the range estimate, and the fill in progress.
        this.fuelRate = 0.0024;
        this.atPump = null;
        this.refuelGallons = 0;
        this.refuelCost = 0;
        this.nightMaterials = [];
        this.state = 'intro';
        this.job = null;
        this.offers = [];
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
        // Intro.
        this.shots = [];
        this.shotIndex = -1;
        this.shotTime = 0;
        // Camera and mirrors.
        this.cameraMode = CameraMode.Chase;
        this.cameraHeading = 0;
        this.orbit = 0;
        this.cameraPos = new THREE.Vector3();
        this.lookAt = new THREE.Vector3();
        this.shake = 0;
        this.clock = 0;
        this.mirrorsOn = !MOBILE;
        this.mirrorView = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
        this.frame = 0;
        /** Driving assist: off, cruise at a set speed, follow the speed limit, or autopilot on highways. */
        this.assist = 'off';
        this.cruiseSpeed = 0;
        this.throttleHeld = false;
        /** Until when a second J press drops the load. */
        this.switchArmed = 0;
        this.hitCooldown = 0;
        this.slideCooldown = 0;
        this.hudTimer = 0;
        this.accumulator = 0;
        this.lastFrame = performance.now();
        /** Never render coarser than this: below it the picture is visibly soft. */
        this.minPixelRatio = Math.min(devicePixelRatio || 1, MOBILE ? 1.5 : 1);
        this.maxPixelRatio = Math.min(devicePixelRatio || 1, 2);
        this.pixelRatio = this.maxPixelRatio;
        this.shadowSize = MOBILE ? 1024 : 2048;
        this.frameTimes = [];
        this.sinceResize = 0;
        // ---------------------------------------------------------------- simulation
        this.onSlide = () => {
            this.shake = Math.max(this.shake, 0.3);
            if (this.slideCooldown <= 0) {
                const ice = this.region.onIce(this.truck.x, this.truck.z);
                this.hud.toast(ice ? 'Sliding on the ice! Ease off' : 'Too fast for this corner!', 1.6);
                this.slideCooldown = 3;
            }
        };
        this.onWarning = (message) => { this.hud.toast(message, 2.5); };
        /** Height of the driving surface: kerbs in the city, terrain, roads and ice outside. */
        this.height = (x, z) => {
            if (this.inCity(x, z, 12))
                return this.city.isRaised(x, z) ? CURB_HEIGHT : 0;
            return this.region.surface(x, z);
        };
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
        this.renderer.setPixelRatio(this.pixelRatio);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = MOBILE ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
        this.renderer.shadowMap.autoUpdate = false;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 0.62;
        setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
        this.nav = new Navigator(this.city, this.region);
        this.allDepots = [...this.city.depots, ...this.region.depots];
        this.here = this.city.hub;
        this.atmosphere = new Atmosphere(this.scene, this.renderer);
        this.horizon = new Horizon(this.scene);
        this.terrain = new Terrain(this.scene, this.region);
        this.cityMesh = new CityMesh(this.scene, this.city);
        this.city.depots.forEach((d, i) => this.scene.add(buildDepot(d, i === 0)));
        this.countryside = new Countryside(this.scene, this.region, this.nightMaterials);
        this.pedestrians = new Pedestrians(this.scene, this.city);
        this.marker = new BayMarker(this.scene);
        this.debris = new Debris(this.scene, this.height);
        this.truck = new Truck(this.scene);
        const start = this.here.start;
        this.truck.place(start.x, start.z, start.heading);
        this.applyCareer();
        this.traffic = new Traffic(this.scene, MOBILE ? 14 : 28);
        this.traffic.reset(start.x, start.z);
        this.roadTraffic = new RoadTraffic(this.scene, this.region, MOBILE ? 10 : 16);
        this.mirrors = [-1, 1].map((side) => this.makeMirror(side));
        this.hud = new Hud(uiRoot, this.input.isTouchDevice, () => this.setPaused(false), () => this.chooseAnotherLoad());
        this.minimap = new Minimap(this.hud.minimap, this.city, this.region);
        if (this.input.isTouchDevice) {
            this.touchControls = new TouchControls(this.input, (code) => this.input.press(code), () => this.audio.unlock());
            uiRoot.append(this.touchControls.root);
        }
        this.input.onPress((code) => this.onKey(code));
        this.hud.onIntroStart(() => this.endIntro());
        addEventListener('resize', () => this.resize());
        addEventListener('blur', () => this.setPaused(true));
        this.resize();
        this.cameraHeading = start.heading;
        this.countryside.update(start.x, start.z, true);
        this.beginIntro();
        this.syncWorld(0, 1);
        void document.fonts?.ready.then(() => this.truck.setTrailer(this.truck.trailerKind, this.job?.cargo.name ?? null));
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
        return {
            truck: this.truck, city: this.city, region: this.region, env: this.env, career: this.career, nav: this.nav, traffic: this.traffic,
            state: () => this.state, job: () => this.job, offers: () => this.offers, here: () => this.here,
            guidance: () => this.guide, skipIntro: () => this.endIntro(), take: (i) => this.startJob(i),
            teleport: (x, z, heading) => { this.truck.place(x, z, heading); this.guide = null; },
        };
    }
    applyCareer() {
        this.truck.torqueScale = this.career.torqueScale;
        this.truck.brakeScale = this.career.brakeScale;
    }
    // ---------------------------------------------------------------- intro
    beginIntro() {
        const v = (x, y, z) => new THREE.Vector3(x, y, z);
        const g = (x, z) => this.region.ground(x, z);
        const hub = this.city.hub, s = hub.start;
        const town = this.region.depots.find((d) => d.place === 'Commerce City');
        const ski = this.region.depots.find((d) => d.place === 'Loveland Pass');
        const fish = this.region.depots.find((d) => d.place === 'Lake Dillon');
        const centre = (d) => ({ x: (d.lot.x0 + d.lot.x1) / 2, z: (d.lot.z0 + d.lot.z1) / 2 });
        const tc = centre(town), kc = centre(ski), fc = centre(fish);
        this.shots = [
            { from: v(-900, 380, 900), to: v(-300, 170, 420), lookFrom: v(0, 0, 0), lookTo: v(s.x, 0, s.z), seconds: 6, caption: 'Downtown Denver: sixty-four blocks, traffic lights and rush hour' },
            { from: v(900, 120, 120), to: v(tc.x - 500, g(tc.x - 500, tc.z) + 90, tc.z + 160), lookFrom: v(1800, 0, -150), lookTo: v(tc.x, g(tc.x, tc.z), tc.z), seconds: 6, caption: 'Highway 85 out to the rail yards of Commerce City' },
            { from: v(LAKE.x + 900, LAKE.level + 140, LAKE.z + 700), to: v(LAKE.x + 300, LAKE.level + 60, LAKE.z + 250), lookFrom: v(LAKE.x, LAKE.level, LAKE.z), lookTo: v(fc.x, LAKE.level, fc.z), seconds: 6, caption: 'Across frozen Lake Dillon on the ice road' },
            { from: v(kc.x - 1600, g(kc.x - 1600, kc.z + 1400) + 420, kc.z + 1400), to: v(kc.x - 500, g(kc.x - 500, kc.z + 400) + 160, kc.z + 400), lookFrom: v(3300, 500, -5700), lookTo: v(kc.x, g(kc.x, kc.z), kc.z), seconds: 6.5, caption: 'Over the Rockies on Loveland Pass, where every pound of grip counts' },
            { from: v(s.x + 90, 60, s.z + 120), to: v(s.x + 22, 9, s.z + 26), lookFrom: v(s.x, 0, s.z), lookTo: v(s.x, 2.5, s.z - 6), seconds: 5.5, caption: 'Your rig is waiting at the logistmate.uz hub' },
        ];
        this.state = 'intro';
        this.shotIndex = -1;
        this.shotTime = 0;
        this.hud.beginIntro();
    }
    updateIntro(dt) {
        if (this.shotIndex < 0 || this.shotTime >= this.shots[this.shotIndex].seconds) {
            this.shotIndex++;
            this.shotTime = 0;
            if (this.shotIndex >= this.shots.length) {
                this.endIntro();
                return;
            }
            this.hud.setIntroCaption(this.shots[this.shotIndex].caption);
        }
        this.shotTime += dt;
        const shot = this.shots[this.shotIndex];
        const k = smoothstep(0, 1, this.shotTime / shot.seconds);
        this.camera.position.lerpVectors(shot.from, shot.to, k);
        this.lookAt.lerpVectors(shot.lookFrom, shot.lookTo, k);
        this.camera.lookAt(this.lookAt);
    }
    endIntro() {
        if (this.state !== 'intro')
            return;
        this.hud.endIntro();
        this.audio.unlock();
        this.cameraPos.copy(this.camera.position);
        this.openMenu();
    }
    // ---------------------------------------------------------------- jobs
    /** The job board: loads from where the rig is now (at a depot, or wherever it stopped). */
    openMenu() {
        this.state = 'menu';
        const tr = this.truck;
        const atDepot = this.depotAt(tr.x, tr.z) === this.here;
        const x = atDepot ? this.here.start.x : tr.x, z = atDepot ? this.here.start.z : tr.z, h = atDepot ? this.here.start.heading : tr.heading;
        this.offers = makeOffers(this.allDepots, this.here, (d) => {
            const g = this.nav.guide(x, z, h, d, 1);
            return Math.max(g.remaining, Math.hypot(d.gate.x - x, d.gate.z - z) * 1.2);
        });
        this.showBoard();
    }
    /** Drops the current load (no charge) and opens the job board right where the rig is. */
    chooseAnotherLoad() {
        if (!this.job || (this.state !== 'driving' && this.state !== 'paused'))
            return;
        if (this.state === 'paused') {
            this.state = 'driving';
            this.hud.setPaused(false);
        }
        const tr = this.truck;
        tr.speed = 0;
        tr.parkingBrake = true;
        this.job = null;
        this.marker.hide();
        this.hud.setJob(null);
        this.hud.prompt('');
        this.guide = null;
        this.switchArmed = 0;
        this.openMenu();
        this.hud.toast('Load handed back: pick another', 2);
    }
    showBoard() {
        this.hud.showMenu(this.offers, this.career, {
            pick: (i) => this.startJob(i),
            more: () => { this.openMenu(); this.hud.toast('New loads posted', 1.2); },
            buy: (id) => {
                if (this.career.buy(id)) {
                    this.applyCareer();
                    this.hud.toast('Fitted in the garage', 1.6);
                }
                this.showBoard();
            },
        });
    }
    startJob(index) {
        const offer = this.offers[index];
        if (!offer || this.state !== 'menu')
            return;
        this.job = acceptOffer(offer);
        this.truck.damage = 0;
        this.truck.parkingBrake = true;
        this.truck.fuel = 100;
        this.truck.setTrailer(offer.cargo.trailer, offer.cargo.name);
        this.marker.show(offer.depot, offer.bay);
        this.hud.hideMenus();
        this.hud.setJob(this.job);
        this.state = 'driving';
        this.guide = null;
        this.audio.unlock();
        this.hud.toast(`${offer.cargo.name} (${formatPounds(offer.cargo.tonnes)}) to ${offer.depot.name}, bay ${offer.bay}`, 4);
        const info = PLACE_INFO[offer.depot.place];
        if (offer.depot.place !== 'City' && info)
            setTimeout(() => this.hud.toast(info.blurb, 3), 4200);
    }
    finishJob() {
        const job = this.job;
        if (!job)
            return;
        const s = settle(job, this.truck.damage);
        const fines = job.fines.reduce((a, f) => a + f.amount, 0);
        const levelBefore = this.career.level;
        const c = this.career.data;
        c.money += s.net;
        c.xp += s.xp;
        c.deliveries += 1;
        this.career.save();
        const rows = [
            ['Delivered to', `${job.depot.name}, bay ${job.bay}`],
            ['Cargo', `${job.cargo.name}, ${formatPounds(job.cargo.tonnes)}`],
            ['Time taken', `${formatDuration(job.elapsed)} (allowed ${formatDuration(job.deadline)})`],
            ['Job pay', formatMoney(job.pay)],
            [`Cargo damage (${Math.round(this.truck.damage)}%)`, formatMoney(-s.damageCut)],
            ['Late penalty', formatMoney(-s.lateCut)],
            ['Truck repair', formatMoney(-s.repair)],
        ];
        for (const f of job.fines)
            rows.push([`Fine: ${f.reason} (paid)`, formatMoney(-f.amount)]);
        rows.push(['Experience', `+${s.xp} XP`]);
        if (this.career.level > levelBefore)
            rows.push(['Promotion!', `Level ${this.career.level}: new destinations unlocked`]);
        rows.push(['You earned', formatMoney(s.net - fines)], ['Bank balance', formatMoney(c.money)]);
        this.here = job.depot;
        this.truck.damage = 0;
        this.job = null;
        this.marker.hide();
        this.hud.setJob(null);
        this.hud.prompt('');
        this.state = 'result';
        this.hud.showResult(s.late ? 'Delivered, but late' : 'Delivery complete!', s.stars, rows, () => this.openMenu());
    }
    fine(key, reason, amount, cooldown = 20) {
        const job = this.job;
        if (!job)
            return;
        if ((this.fineCooldown.get(key) ?? -999) > this.simTime)
            return;
        this.fineCooldown.set(key, this.simTime + cooldown);
        this.career.data.money -= amount;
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
        if (this.state === 'intro') {
            if (code === 'Enter' || code === 'Space' || code === 'Escape' || code === 'NumpadEnter')
                this.endIntro();
            return;
        }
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
            default:
                if (this.state === 'menu' && /^Digit[0-9]$/.test(code))
                    this.startJob((Number(code.slice(5)) + 9) % 10);
                break;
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
            case 'KeyK':
                this.cycleAssist();
                break;
            case 'KeyJ':
                // Twice within three seconds, so a stray key press doesn't throw the load away.
                if (performance.now() < this.switchArmed)
                    this.chooseAnotherLoad();
                else {
                    this.switchArmed = performance.now() + 3000;
                    this.hud.toast(`${this.key('J', '📋')} again to drop this load and choose another`, 2.5);
                }
                break;
            default: break;
        }
    }
    inCity(x, z, margin = 0) { return Math.max(Math.abs(x), Math.abs(z)) < CITY_HALF + margin; }
    depotAt(x, z) { return this.city.depotAt(x, z) ?? this.region.depotAt(x, z); }
    /** Puts the rig back on the nearest road lane, facing along it. */
    recover() {
        const tr = this.truck;
        if (tr.fuel <= 0.5 && Math.abs(tr.speed) < 1) {
            tr.fuel = (40 / TANK_GALLONS) * 100;
            this.career.data.money -= 350;
            this.career.save();
            this.hud.toast('Roadside service delivered 40 gal of diesel: $350', 3);
            return;
        }
        if (Math.abs(tr.speed) > 1) {
            this.hud.toast('Stop first to recover', 1.5);
            return;
        }
        const yard = this.depotAt(tr.x, tr.z);
        if (yard) {
            const s = yard.start;
            tr.place(s.x, s.z, s.heading);
            this.hud.toast('Recovered in the yard', 1.5);
            return;
        }
        if (this.inCity(tr.x, tr.z, 10)) {
            const loc = this.city.locate(tr.x, tr.z, tr.heading);
            let d = loc.kind === 'segment' ? loc.dir : ([0, 1, 2, 3].reduce((b, k) => (Math.cos(headingOf(k) - tr.heading) > Math.cos(headingOf(b) - tr.heading) ? k : b), 0));
            let node = loc.kind === 'segment' ? loc.node : step(loc.node, d);
            if (node.i < 0 || node.j < 0 || node.i >= LINES || node.j >= LINES) {
                d = ((d + 2) % 4);
                node = step(loc.node, d);
            }
            const p = nodePos(node);
            const [dx, dz] = DIR_VEC[d];
            const [rx, rz] = rightOf(d);
            const back = Math.max(STOP_LINE + 18, Math.min(PITCH - STOP_LINE - 18, loc.distance));
            const lane = ROAD_HALF - LANE_W / 2;
            tr.place(p.x - dx * back + rx * lane, p.z - dz * back + rz * lane, headingOf(d));
        }
        else {
            const near = this.region.nearest(tr.x, tr.z, 2000);
            if (!near) {
                const s = this.here.start;
                tr.place(s.x, s.z, s.heading);
                return;
            }
            const p = near.road.at(near.t);
            const dir = Math.cos(wrapAngle(tr.heading - p.heading)) >= 0 ? 1 : -1;
            const h = dir > 0 ? p.heading : p.heading + Math.PI;
            tr.place(p.x + Math.cos(h) * ROAD_LANE / 2, p.z - Math.sin(h) * ROAD_LANE / 2, h);
        }
        this.guide = null;
        this.hud.toast('Recovered onto the road', 1.5);
    }
    grip() {
        const tr = this.truck;
        if (this.inCity(tr.x, tr.z, 40))
            return this.env.grip;
        // Snow and ice outside town; rain matters less on a frozen surface.
        const surface = this.region.grip(tr.x, tr.z, tr.y, this.career.data.winterTyres);
        return Math.min(this.env.grip, 1) * surface;
    }
    hit(damage, message) {
        this.truck.damage = Math.min(100, this.truck.damage + damage);
        this.shake = Math.min(1, this.shake + damage * 0.06);
        if (this.hitCooldown <= 0 && damage > 0.6) {
            this.hud.toast(message);
            this.hitCooldown = 1.4;
            navigator.vibrate?.(Math.min(400, 60 + damage * 25)); // a jolt through the phone
        }
    }
    update(dt) {
        if (this.state === 'paused')
            return;
        this.accumulator += dt;
        let steps = 0;
        const controls = this.input.read();
        const tr = this.truck;
        while (this.accumulator >= STEP && steps < 12) {
            if (this.state === 'driving')
                this.simulate(STEP, controls);
            else {
                this.traffic.step(STEP, tr.bodyCircles(), tr.x, tr.z, this.trafficHold());
                this.roadTraffic.step(STEP, tr.bodyCircles(), tr.x, tr.z);
            }
            this.accumulator -= STEP;
            steps++;
        }
        if (steps === 12)
            this.accumulator = 0;
        this.env.step(dt);
        if (this.state === 'driving')
            this.feedback(controls);
        if (this.state === 'intro')
            this.updateIntro(dt);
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
        if (this.inCity(tr.x, tr.z, 300) || this.state === 'intro')
            this.pedestrians.update(dt, this.clock, this.traffic.time, tr.bodyCircles());
        this.debris.update(dt);
        this.steamTimer -= dt;
        if (this.steamTimer <= 0) {
            this.steamTimer = 0.18;
            for (const gen of [this.traffic.steaming(), this.roadTraffic.steaming()]) {
                for (const w of gen) {
                    const fx = -Math.sin(w.heading), fz = -Math.cos(w.heading);
                    const x = w.x + fx * w.length * 0.4, z = w.z + fz * w.length * 0.4;
                    this.debris.puff(x, this.height(x, z) + 1, z);
                }
            }
        }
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
        const fuelBefore = tr.fuel;
        controls = this.applyAssist(controls);
        tr.step(dt, controls, {
            tonnes: job.cargo.tonnes, grip: this.grip(), height: this.height,
            onSlide: this.onSlide, onWarning: this.onWarning,
        });
        this.collideSolids();
        this.railings();
        this.fuelling(dt, controls, fuelBefore);
        const body = tr.bodyCircles();
        this.traffic.step(dt, body, tr.x, tr.z, this.trafficHold());
        this.roadTraffic.step(dt, body, tr.x, tr.z);
        this.traffic.collide(body, tr.speed, tr.heading);
        this.roadTraffic.collide(body, tr.speed, tr.heading);
        this.handleCrashes();
        this.hitCooldown -= dt;
        this.slideCooldown -= dt;
        job.elapsed += dt * TIME_SCALE;
        if (tr.indicator === 'left' || tr.indicator === 'hazard')
            this.lastIndicated.left = this.simTime;
        if (tr.indicator === 'right' || tr.indicator === 'hazard')
            this.lastIndicated.right = this.simTime;
        this.checkRules(before, dt);
        if (this.inBay() && Math.abs(tr.speed) < 0.2 && tr.parkingBrake) {
            this.finishJob();
            return;
        }
        if (tr.damage >= 100) {
            this.hud.toast('The truck is badly damaged: towed back to the depot', 3);
            const s = this.here.start;
            tr.place(s.x, s.z, s.heading);
            tr.damage = 60;
        }
    }
    solidsNear(x, z) {
        const out = this.inCity(x, z, 60) ? this.city.solidsNear(x, z) : [];
        this.trunkTimer -= STEP;
        if (this.trunkTimer <= 0) {
            this.trunkTimer = 0.25;
            const pts = [];
            this.countryside.trunksNear(x, z, 45, pts);
            if (this.inCity(x, z, 60))
                for (const t of this.cityMesh.trunks)
                    if (Math.abs(t.x - x) < 45 && Math.abs(t.z - z) < 45)
                        pts.push(t);
            // A trunk is about 0.8 m across.
            this.trunks = pts.map((t) => ({ x0: t.x - 0.4, x1: t.x + 0.4, z0: t.z - 0.4, z1: t.z + 0.4 }));
        }
        const base = this.inCity(x, z, -60) ? out : [...out, ...this.region.solidsNear(x, z)];
        return this.trunks.length ? [...base, ...this.trunks] : base;
    }
    /**
     * Crashes reported by traffic: the sound, flying glass and plastic, damage to the rig and its
     * load, the rig losing speed (a car barely slows 15 tonnes; another truck does), and a fine
     * when the rig was the one moving.
     */
    handleCrashes() {
        const tr = this.truck;
        for (const list of [this.traffic.impacts, this.roadTraffic.impacts]) {
            while (list.length) {
                const c = list.shift();
                const y = this.height(c.x, c.z);
                this.audio.crash(c.speed);
                this.debris.burst(c.x, y + 0.7, c.z, c.dx, c.dz, c.speed * 0.6, c.paint, 18 + Math.round(c.speed * 6));
                if (c.speed > 6)
                    for (let k = 0; k < 3; k++)
                        this.debris.puff(c.x, y + 0.6, c.z, true);
                const near = Math.hypot(c.x - tr.x, c.z - tr.z) < 25;
                if (!near)
                    continue; // a pile-up further along, not the rig itself
                this.hit((c.speed - 1.5) * (c.heavy ? 2.2 : 1.2), c.speed > 9 ? 'Serious crash!' : 'Collision!');
                tr.speed *= c.heavy ? 0.55 : 0.92;
                this.shake = Math.min(1, this.shake + c.speed * 0.05);
                navigator.vibrate?.(Math.min(500, 80 + c.speed * 30));
                if (Math.abs(tr.speed) > 2 && c.speed > 3)
                    this.fine('crash', 'Caused a collision', 250, 6);
            }
        }
    }
    /** K: off → cruise at the current speed → follow the speed limit → autopilot (highways) → off. */
    cycleAssist() {
        const tr = this.truck;
        const next = { off: 'cruise', cruise: 'limit', limit: 'auto', auto: 'off' }[this.assist];
        if (next === 'auto' && !this.autopilotHere()) {
            this.assist = 'off';
            this.hud.toast('Autopilot works on highways only: driving assist off', 2.2);
            return;
        }
        this.assist = next;
        if (next === 'cruise')
            this.cruiseSpeed = Math.max(Math.abs(tr.speed), 4.5);
        if (next !== 'off' && tr.parkingBrake)
            tr.parkingBrake = false;
        this.hud.toast(next === 'off' ? 'Driving assist off' : next === 'cruise' ? `Cruise control: ${Math.round(this.cruiseSpeed * 2.23694)} mph` : next === 'limit' ? 'Following the speed limit' : 'Autopilot: keeping the lane and the limit', 1.8);
    }
    /** Autopilot needs a highway under the wheels: not in town, a yard, a truck stop or on the ice. */
    autopilotHere() {
        const tr = this.truck;
        if (this.inCity(tr.x, tr.z, 40) || this.depotAt(tr.x, tr.z) || this.region.stationAt(tr.x, tr.z) || this.region.onIce(tr.x, tr.z))
            return false;
        const near = this.region.nearest(tr.x, tr.z, 8);
        return !!near && !near.road.section(near.t);
    }
    /**
     * Driving assist. Gas and brake are worked for you to hold the set speed (or the posted limit),
     * slowing for traffic ahead, for bends and for red lights. Braking cancels it; holding the gas
     * overrides it and sets a new cruise speed when let go. Autopilot also steers along the right
     * lane, handing back before junctions, towns and when you turn the wheel yourself.
     */
    applyAssist(c) {
        if (this.assist === 'off')
            return c;
        const tr = this.truck;
        if (c.brake) {
            this.assist = 'off';
            this.hud.toast('Driving assist off', 1.2);
            return c;
        }
        if (tr.reverse || tr.fuel <= 0)
            return c;
        const out = { ...c };
        // Steering.
        if (this.assist === 'auto') {
            const driverSteers = c.left || c.right || (c.steer !== undefined && Math.abs(c.steer) > 0.2);
            const near = this.region.nearest(tr.x, tr.z, 12);
            let reason = driverSteers ? 'you are steering' : !near || !this.autopilotHere() ? 'off the highway' : '';
            if (near && !reason) {
                const p = near.road.at(near.t);
                const dir = Math.cos(wrapAngle(tr.heading - p.heading)) >= 0 ? 1 : -1;
                const toEnd = dir > 0 ? near.road.length - near.t : near.t;
                const ahead = near.road.section(near.t + dir * 150);
                if (toEnd < 160)
                    reason = 'junction ahead';
                else if (ahead)
                    reason = `${ahead.name ?? 'town'} ahead`;
                else {
                    const look = 10 + Math.abs(tr.speed) * 1.1;
                    const q = near.road.at(near.t + dir * look);
                    const h = dir > 0 ? q.heading : q.heading + Math.PI;
                    const tx = q.x + Math.cos(h) * ROAD_LANE / 2, tz = q.z - Math.sin(h) * ROAD_LANE / 2;
                    const err = wrapAngle(Math.atan2(-(tx - tr.x), -(tz - tr.z)) - tr.heading);
                    out.steer = Math.max(-1, Math.min(1, -err * 2.4));
                    out.left = out.right = false;
                }
            }
            if (reason) {
                this.assist = 'limit';
                this.hud.toast(`Autopilot off: ${reason}. Still following the limit`, 2.4);
            }
        }
        // Speed.
        if (c.throttle) {
            this.throttleHeld = true;
            return out;
        }
        if (this.throttleHeld) {
            this.throttleHeld = false;
            if (this.assist === 'cruise') {
                this.cruiseSpeed = Math.abs(tr.speed);
                this.hud.toast(`Cruise set: ${Math.round(this.cruiseSpeed * 2.23694)} mph`, 1.2);
            }
        }
        let target = this.assist === 'cruise' ? this.cruiseSpeed : this.limit(tr.x, tr.z) * 0.44704;
        const v = Math.abs(tr.speed);
        // Traffic ahead: keep a two-second gap.
        const lead = [this.traffic.ahead(tr.x, tr.z, tr.heading, 90), this.roadTraffic.ahead(tr.x, tr.z, tr.heading, 90)]
            .filter((a) => !!a).sort((a, b) => a.gap - b.gap)[0];
        if (lead) {
            const gap = lead.gap - 3.5, safe = 8 + v * 2;
            if (gap < safe)
                target = Math.min(target, lead.speed - (safe - gap) * 0.35);
        }
        // Bends: no faster than the tyres can take, with margin.
        if (!this.inCity(tr.x, tr.z, 10)) {
            const near = this.region.nearest(tr.x, tr.z, 12);
            if (near) {
                const p = near.road.at(near.t);
                const dir = Math.cos(wrapAngle(tr.heading - p.heading)) >= 0 ? 1 : -1;
                const bend = Math.abs(wrapAngle(near.road.at(near.t + dir * 70).heading - p.heading));
                if (bend > 0.05)
                    target = Math.min(target, Math.sqrt((2.6 * this.grip() * 70) / bend));
            }
        }
        else {
            // Red and amber lights.
            const loc = this.city.locate(tr.x, tr.z, tr.heading);
            if (loc.kind === 'segment' && signalAt(loc.node.i, loc.node.j, axisOf(loc.dir), this.traffic.time) !== 'green') {
                const toLine = loc.distance - STOP_LINE - 3.5;
                if (toLine > -2 && toLine < 80)
                    target = Math.min(target, Math.sqrt(Math.max(0, toLine) * 2 * 2.2));
            }
        }
        out.throttle = v < target - 0.25;
        // Brake firmly only when well over; never at a standstill (holding the brake stopped selects reverse).
        out.brake = v > 1 && v > target + 2.5;
        return out;
    }
    /** Bridge parapets keep the rig on the deck. */
    railings() {
        const tr = this.truck;
        if (this.inCity(tr.x, tr.z, 30))
            return;
        let worst = 0;
        for (const c of tr.bodyCircles()) {
            const r = this.region.railing(c.x, c.z);
            if (!r)
                continue;
            tr.shove(r.nx * (r.depth + 0.05), r.nz * (r.depth + 0.05));
            const into = Math.abs((-Math.sin(tr.heading)) * r.nx + (-Math.cos(tr.heading)) * r.nz);
            worst = Math.max(worst, Math.abs(tr.speed) * into);
            tr.speed *= 1 - 0.3 * into;
        }
        if (worst > 2) {
            this.hit((worst - 1.8) * 1.5, 'Hit the bridge rail!');
            this.audio.crash(worst);
        }
    }
    /**
     * Diesel: tracks how much the rig is using for the range estimate; fills the tanks while F (or
     * the pump button) is held beside a pump, charging the station's price; reports the fill after.
     */
    fuelling(dt, controls, before) {
        const tr = this.truck;
        const used = ((before - tr.fuel) / 100) * TANK_GALLONS, metres = Math.abs(tr.speed) * dt;
        if (metres > 0.05 && used > 0)
            this.fuelRate += (used / metres - this.fuelRate) * Math.min(1, metres / 4000);
        const station = this.inCity(tr.x, tr.z, 30) ? null : this.region.stationAt(tr.x, tr.z);
        const body = tr.bodyCircles();
        this.atPump = station && Math.abs(tr.speed) < 0.4 && station.pumps.some((p) => body.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < 5.5)) ? station : null;
        if (this.atPump && controls.refuel && tr.fuel < 99.95) {
            const gallons = Math.min(14 * dt, ((100 - tr.fuel) / 100) * TANK_GALLONS);
            tr.fuel += (gallons / TANK_GALLONS) * 100;
            this.refuelGallons += gallons;
            this.refuelCost += gallons * this.atPump.price;
            this.career.data.money -= gallons * this.atPump.price;
        }
        else if (this.refuelGallons > 0 && (!controls.refuel || !this.atPump || tr.fuel >= 99.95)) {
            this.hud.toast(`Filled ${Math.round(this.refuelGallons)} gal of diesel: ${formatMoney(this.refuelCost)}`, 3);
            this.career.save();
            this.refuelGallons = 0;
            this.refuelCost = 0;
        }
    }
    get gallons() { return (this.truck.fuel / 100) * TANK_GALLONS; }
    /** Miles the fuel left will go at the recent rate of use. */
    get rangeMiles() { return this.gallons / Math.max(0.0008, this.fuelRate) / 1609.344; }
    /** Nearest truck stop as the crow flies. */
    nearestStation() {
        const tr = this.truck;
        let best = null;
        for (const s of this.region.stations) {
            const d = Math.hypot(s.x - tr.x, s.z - tr.z);
            if (!best || d < best.metres)
                best = { station: s, metres: d };
        }
        return best;
    }
    /** Buildings, fences and warehouses are solid; the rig slides along them. */
    collideSolids() {
        const tr = this.truck;
        const solids = this.solidsNear(tr.x, tr.z);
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
        if (worst > 2) {
            this.hit((worst - 1.8) * 2, 'Crashed!');
            this.audio.crash(worst);
        }
        else if (worst > 0.4 && this.hitCooldown <= 0) {
            this.hud.toast('Scraping the wall: back up and swing wider', 1.6);
            this.hitCooldown = 1.6;
        }
    }
    /** Speed limit for the truck here, mph. */
    limit(x, z) {
        if (this.depotAt(x, z))
            return YARD_LIMIT;
        if (this.inCity(x, z, 20))
            return CITY_LIMIT;
        return this.region.limit(x, z);
    }
    /** Red lights, signalling, speeding, pavements and lane discipline. */
    checkRules(before, dt) {
        const tr = this.truck;
        const fx = -Math.sin(tr.heading), fz = -Math.cos(tr.heading);
        const city = this.inCity(tr.x, tr.z, 10);
        if (city) {
            const loc = this.city.locate(tr.x, tr.z, tr.heading);
            // Front of the cab crossing a stop line on red.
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
        }
        else {
            this.pavementTime = 0;
            this.boxEntryHeading = null;
            const near = this.depotAt(tr.x, tr.z) ? null : this.region.nearest(tr.x, tr.z, 12);
            if (near) {
                const p = near.road.at(near.t);
                const dir = Math.cos(wrapAngle(tr.heading - p.heading)) >= 0 ? 1 : -1;
                this.wrongSideTime = near.l * dir < -0.8 && tr.speed > 3 ? this.wrongSideTime + dt : 0;
            }
            else
                this.wrongSideTime = 0;
        }
        if (this.wrongSideTime > 3)
            this.fine('wrong-side', 'Driving on the wrong side of the road', 150, 20);
        // Speeding (police radar outside town, cameras in the city).
        const limit = this.limit(tr.x, tr.z);
        const mph = tr.kmh * MPH_PER_KMH;
        this.speedingTime = mph > limit + 7 ? this.speedingTime + dt : 0;
        if (this.speedingTime > 3)
            this.fine('speed', `Speeding: ${Math.round(mph)} mph in a ${limit} zone`, 150, 30);
    }
    /** Points traffic must stop short of: the depot gate marshal's line and people on crosswalks. */
    trafficHold() {
        const out = this.holdTraffic();
        this.pedestrians.crossing(out);
        return out;
    }
    /**
     * While the rig is in a city depot or pulling out of its gate, a yard marshal holds traffic on the
     * street outside: invisible markers across both carriageways each side of the gate.
     */
    holdTraffic() {
        const tr = this.truck;
        const d = this.city.depots.find((dp) => dp.lot && (this.city.depotAt(tr.x, tr.z) === dp || Math.hypot(tr.x - dp.gate.x, tr.z - dp.gate.z) < 34));
        if (!d)
            return [];
        const ns = d.gateSide === 'north' || d.gateSide === 'south';
        const out = [];
        if (ns) {
            const zs = lineAt(Math.round((d.gate.z + CITY_HALF) / PITCH));
            for (const side of [-1, 1])
                for (let l = -ROAD_HALF + 1; l < ROAD_HALF; l += 2)
                    out.push({ x: d.gate.x + side * (d.gateHalf + 30), z: zs + l });
        }
        else {
            const xs = lineAt(Math.round((d.gate.x + CITY_HALF) / PITCH));
            for (const side of [-1, 1])
                for (let l = -ROAD_HALF + 1; l < ROAD_HALF; l += 2)
                    out.push({ x: xs + l, z: d.gate.z + side * (d.gateHalf + 30) });
        }
        return out;
    }
    /** The whole rig is inside the job's bay. */
    inBay() {
        const job = this.job;
        if (!job)
            return false;
        return rigInBay(job.depot.bays[job.bay - 1], this.truck.bodyCircles());
    }
    // ---------------------------------------------------------------- guidance and HUD
    placeName(x, z) {
        const d = this.depotAt(x, z);
        if (d)
            return d.name;
        if (this.inCity(x, z, 10)) {
            const loc = this.city.locate(x, z, this.truck.heading);
            return loc.kind === 'segment' ? streetName(loc.node, loc.dir) : 'City centre';
        }
        const near = this.region.nearest(x, z, 80);
        if (!near)
            return 'Off road';
        return near.road.section(near.t)?.name ?? near.road.name;
    }
    updateHud() {
        const tr = this.truck;
        const job = this.job;
        this.guideTimer -= 0.08;
        if (job && (this.guideTimer <= 0 || !this.guide)) {
            this.guide = this.nav.guide(tr.x, tr.z, tr.heading, job.depot, job.bay);
            this.guideTimer = 0.4;
        }
        const g = job ? this.guide : null;
        const showMirrors = this.mirrorsOn && (this.state === 'driving' || this.state === 'paused');
        this.hud.setMirrors(showMirrors);
        this.hud.update({
            kmh: tr.kmh * MPH_PER_KMH, limit: this.limit(tr.x, tr.z), gear: tr.gearLabel, automatic: tr.automatic, rpm: tr.rpm,
            fuel: tr.fuel, air: tr.air, damage: tr.damage, money: this.career.data.money,
            fuelText: `Fuel ${Math.round(this.gallons)} gal · ${Math.round(this.rangeMiles)} mi`,
            indicatorLeft: tr.blinkOn && (tr.indicator === 'left' || tr.indicator === 'hazard'),
            indicatorRight: tr.blinkOn && (tr.indicator === 'right' || tr.indicator === 'hazard'),
            parkingBrake: tr.parkingBrake, engineBrake: tr.engineBrake, lights: tr.lights,
        }, job, g?.remaining ?? 0, this.env.seconds);
        this.touchControls?.sync({
            left: tr.indicator === 'left', right: tr.indicator === 'right', hazard: tr.indicator === 'hazard',
            park: tr.parkingBrake, eb: tr.engineBrake, lights: tr.lights, cruise: this.assist !== 'off',
        });
        this.hud.setCruise(this.assist === 'off' ? '' : this.assist === 'cruise' ? `CRUISE ${Math.round(this.cruiseSpeed * 2.23694)}` : this.assist === 'limit' ? 'FOLLOW LIMIT' : 'AUTOPILOT');
        if (g) {
            const d = g.distance;
            this.hud.setGps(g.arrow, g.text, d < 5 ? '' : formatMiles(d));
        }
        const snowy = !this.inCity(tr.x, tr.z, 200) && this.region.snow(tr.x, tr.z, tr.y) > 0.5;
        const weather = this.env.rain > 0.4 ? (snowy ? 'Snow' : 'Rain') : this.env.cloud > 0.5 ? 'Overcast' : this.env.darkness > 0.5 ? 'Clear night' : snowy ? 'Frosty' : 'Clear';
        this.hud.setStatus(`Day ${this.env.day} · ${this.env.clock}`, this.placeName(tr.x, tr.z), weather);
        const p = tr.pose();
        const bay = job ? job.depot.bays[job.bay - 1] : null;
        this.minimap.draw(p.x, p.z, p.heading, g?.route ?? [], bay ? { x: bay.x, z: bay.z } : null);
    }
    /** A control's name as the player sees it: the key, or the on-screen button on a phone. */
    key(keyName, button) { return this.touchControls ? `${button} button` : keyName; }
    /** Context prompts, most important first. */
    feedback(controls) {
        const tr = this.truck, job = this.job;
        if (!job)
            return;
        const say = (text) => this.hud.prompt(text);
        if (tr.fuel <= 0)
            return say(`Out of fuel! ${this.key('R', '↺')}: call roadside fuel delivery ($350)`);
        if (this.atPump) {
            return say(this.refuelGallons > 0
                ? `Refuelling: ${Math.round(this.gallons)} / ${TANK_GALLONS} gal · ${formatMoney(this.refuelCost)}`
                : tr.fuel >= 99.5 ? 'Tanks are full' : `Hold ${this.key('F', '⛽')} to fill up: diesel $${this.atPump.price.toFixed(2)}/gal`);
        }
        if (tr.parkingBrake && controls.throttle)
            return say(`Release the parking brake: ${this.key('Space', 'P')}`);
        if (tr.air < 5.5)
            return say(`Low air pressure ${tr.air.toFixed(1)} bar: ease off the brakes`);
        if (this.inBay())
            return say(Math.abs(tr.speed) > 0.2 ? `In bay ${job.bay}: stop` : `Apply the parking brake (${this.key('Space', 'P')}) to deliver`);
        const yard = this.depotAt(tr.x, tr.z);
        if (yard === job.depot)
            return say(`Line the whole rig up inside bay ${job.bay} (forwards or reversing), then stop`);
        if (this.wrongSideTime > 1)
            return say('Keep to the right-hand side of the road');
        if (this.pavementTime > 0.4)
            return say('You are on the pavement!');
        if (this.inCity(tr.x, tr.z, 5)) {
            const loc = this.city.locate(tr.x, tr.z, tr.heading);
            if (loc.kind === 'segment' && loc.distance < 70 && tr.speed > 0.5) {
                const light = signalAt(loc.node.i, loc.node.j, axisOf(loc.dir), this.traffic.time);
                if (light !== 'green')
                    return say(light === 'amber' ? 'Amber light: stop if you safely can' : 'Red light: stop at the line');
            }
        }
        else {
            if (this.region.onIce(tr.x, tr.z)) {
                if (tr.kmh * MPH_PER_KMH > 33)
                    return say('Ice road: 30 mph, no sudden braking or steering');
            }
            else if (!this.career.data.winterTyres && this.region.snow(tr.x, tr.z, tr.y) > 0.5 && tr.kmh > 25) {
                return say('Snow on the road: take it slowly (winter tyres are in the garage)');
            }
            if (tr.pitch < -0.05 && tr.speed > 8 && !tr.engineBrake)
                return say(`Steep descent: switch the engine brake on (${this.key('B', 'EB')})`);
        }
        if (this.guide && this.guide.distance < 120 && (this.guide.arrow === 'left' || this.guide.arrow === 'right')) {
            const dir = this.guide.arrow;
            if (this.simTime - this.lastIndicated[dir] > 1)
                return say(`Signal ${dir} (${dir === 'left' ? this.key('Q', '◀') : this.key('E', '▶')}) before you turn, and swing wide with the trailer`);
        }
        if (tr.fuel < 22) {
            const n = this.nearestStation();
            return say(`Fuel low: ${Math.round(this.gallons)} gal, about ${Math.round(this.rangeMiles)} mi left.${n ? ` Nearest truck stop: ${n.station.name}, ${formatMiles(n.metres)}` : ''}`);
        }
        if (!this.inCity(tr.x, tr.z, 30) && this.region.stationAt(tr.x, tr.z) && Math.abs(tr.speed) < 3)
            return say('Stop alongside a pump to refuel');
        if (this.env.darkness > 0.5 && tr.lights === 0)
            return say(`It is dark: switch your headlights on (${this.key('L', '💡')})`);
        if (this.traffic.impatience > 6)
            return say('Traffic is queuing behind you');
        say('');
    }
    // ---------------------------------------------------------------- presentation
    makeMirror(side) {
        const camera = new THREE.PerspectiveCamera(30, 150 / 220, 0.5, 450);
        const target = new THREE.WebGLRenderTarget(192, 288, { type: THREE.HalfFloatType });
        const scene = new THREE.Scene();
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: target.texture, side: THREE.DoubleSide }));
        quad.scale.x = -1; // a mirror shows the world reversed left to right
        scene.add(quad);
        return { camera, target, scene, side };
    }
    render() {
        const r = this.renderer;
        this.frame++;
        // Shadows follow the rig every frame on a computer, every other frame on a phone.
        r.shadowMap.needsUpdate = !MOBILE || this.frame % 2 === 0;
        r.render(this.scene, this.camera);
        if (!this.mirrorsOn || (this.state !== 'driving' && this.state !== 'paused'))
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
            // Each mirror redraws the world on alternate frames (30 updates a second is plenty for a mirror).
            if (this.frame % 2 === i) {
                m.camera.position.copy(pos);
                m.camera.lookAt(look);
                m.camera.aspect = rect.w / rect.h;
                m.camera.updateProjectionMatrix();
                r.setRenderTarget(m.target);
                r.render(this.scene, m.camera);
                r.setRenderTarget(null);
            }
            r.setViewport(rect.x, rect.y, rect.w, rect.h);
            r.setScissor(rect.x, rect.y, rect.w, rect.h);
            r.setScissorTest(true);
            r.render(m.scene, this.mirrorView);
        });
        r.setScissorTest(false);
        r.setViewport(0, 0, innerWidth, innerHeight);
    }
    resize() {
        // Sizing the canvas style to the visible window exactly: no stretching, so no blur.
        this.renderer.setSize(innerWidth, innerHeight, true);
        this.camera.aspect = innerWidth / innerHeight;
        this.camera.updateProjectionMatrix();
    }
    /**
     * Keeps the frame rate up without going blurry: if frames are consistently slow it first trims the
     * render resolution (never below the screen's own pixels), then the shadow detail. Both come back
     * after a long good run.
     */
    adaptResolution(elapsed) {
        this.frameTimes.push(elapsed);
        this.sinceResize += elapsed;
        if (this.frameTimes.length < 120)
            return;
        const sorted = [...this.frameTimes].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)];
        this.frameTimes = [];
        let next = this.pixelRatio;
        const slow = median > 1 / (MOBILE ? 30 : 40), fast = median < 1 / 58 && this.sinceResize > 12;
        if (slow) {
            if (this.pixelRatio > this.minPixelRatio + 0.01)
                next = Math.max(this.minPixelRatio, this.pixelRatio - 0.25);
            else if (this.shadowSize > 512) {
                this.shadowSize /= 2;
                this.atmosphere.setShadowSize(this.shadowSize);
                this.sinceResize = 0;
            }
        }
        else if (fast) {
            if (this.shadowSize < (MOBILE ? 1024 : 2048)) {
                this.shadowSize *= 2;
                this.atmosphere.setShadowSize(this.shadowSize);
                this.sinceResize = 0;
            }
            else
                next = Math.min(this.maxPixelRatio, this.pixelRatio + 0.25);
        }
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
        const night = this.env.darkness;
        tr.sync(alpha, night);
        this.traffic.sync(alpha, night);
        this.roadTraffic.sync(alpha, night);
        this.cityMesh.update(this.traffic.time, night);
        for (const m of this.nightMaterials)
            m.emissiveIntensity = night * 1.6;
        this.updateCamera(dt, alpha);
        tr.setInterior(this.cameraMode === CameraMode.Cab && this.state === 'driving');
        const p = tr.pose(alpha);
        // The world streams in around whatever the camera is looking at.
        const focus = this.state === 'intro' ? this.lookAt : new THREE.Vector3(p.x, p.y, p.z);
        const fx = this.state === 'intro' ? (this.camera.position.x + focus.x) / 2 : focus.x;
        const fz = this.state === 'intro' ? (this.camera.position.z + focus.z) / 2 : focus.z;
        this.terrain.update(fx, fz);
        this.countryside.update(fx, fz);
        this.marker.update(this.clock, p.x, p.z);
        this.atmosphere.update(dt, this.env, focus.x, focus.y, focus.z, this.camera);
        this.horizon.follow(this.camera);
    }
    updateCamera(dt, alpha) {
        if (this.state === 'intro')
            return;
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
            const want = new THREE.Vector3(mx + Math.sin(this.orbit + heading) * 30, y + 9, mz + Math.cos(this.orbit + heading) * 30);
            this.cameraPos.lerp(want, ease(2));
            cam.position.copy(this.cameraPos);
            cam.lookAt(mx, y + 2.5, mz);
            this.cameraHeading = heading;
            return;
        }
        if (this.cameraMode === CameraMode.Cab) {
            const c = Math.cos(heading), s = Math.sin(heading);
            const lx = -0.6, ly = 3.1, lz = -2.55;
            // Glance into the turn, as a driver does.
            const look = Math.max(-0.45, Math.min(0.45, -tr.steer * 0.45));
            cam.position.set(x + lx * c + lz * s + sx * 0.3, y + ly + sy * 0.3, z - lx * s + lz * c);
            cam.lookAt(x + lx * c - 60 * Math.sin(heading + look), y + 2.6 + Math.tan(tr.pitch) * 60, z - lx * s - 60 * Math.cos(heading + look));
            this.cameraPos.copy(cam.position);
            this.cameraHeading = heading;
            return;
        }
        const between = trailerHeading + wrapAngle(heading - trailerHeading) * 0.6;
        this.cameraHeading += wrapAngle(between - this.cameraHeading) * ease(2.2);
        const high = this.cameraMode === CameraMode.High || tr.reverse;
        const dist = high ? 34 : 22 + Math.min(1, tr.kmh / 60) * 3;
        const height = high ? 22 : 7;
        const wx = x + Math.sin(this.cameraHeading) * dist, wz = z + Math.cos(this.cameraHeading) * dist;
        // Never let the chase camera dip into a hillside behind the rig.
        const wy = Math.max(y + height, this.height(wx, wz) + 2.5);
        const want = new THREE.Vector3(wx, wy, wz);
        this.cameraPos.lerp(want, ease(4));
        cam.position.set(this.cameraPos.x + sx, this.cameraPos.y + sy, this.cameraPos.z);
        this.lookAt.set(x - Math.sin(this.cameraHeading) * (high ? 4 : 18), y + (high ? 1 : 3.2), z - Math.cos(this.cameraHeading) * (high ? 4 : 18));
        cam.lookAt(this.lookAt);
    }
}
