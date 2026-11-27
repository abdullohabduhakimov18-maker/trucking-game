import * as THREE from 'three';
import { BARRIER_HALF, FINAL_DRIVE, GEAR_RATIOS, GRIP_LIMIT, HALF_TRUCK_WIDTH, IDLE_RPM, REDLINE_RPM, SPEED_LIMITER, TRACTOR_MASS, TRAILER_LENGTH, TRAILER_MASS, WHEELBASE, WHEEL_RADIUS, } from '../core/config.js';
import { PaintedTexture, emissive, wheelParts } from '../core/gfx.js';
import { groundHeightOn } from '../core/ground.js';
import { clamp, wrapAngle } from '../core/math.js';
import { valueNoise } from '../core/noise.js';
import { HIGHWAY, laneCentre } from '../core/road.js';
import { TRACTOR_WHEELS, TRAILER_WHEELS, paintTrailerSide, tractorBody, trailerBodyMaterials, trailerChassis, } from './models.js';
const GRAVITY = 9.81;
const BARRIER_CLEARANCE = BARRIER_HALF + HALF_TRUCK_WIDTH + 0.1;
const SHIFT_TIME = 0.32;
const RPM_PER_MS = (ratio) => (ratio * FINAL_DRIVE * 60) / (2 * Math.PI * WHEEL_RADIUS);
/** Torque curve of a 13-litre diesel, N·m at full load. */
function engineTorque(rpm) {
    if (rpm < 600)
        return 1400;
    if (rpm < 1000)
        return 1400 + ((rpm - 600) / 400) * 1600;
    if (rpm < 1450)
        return 3000;
    if (rpm < 1900)
        return 3000 - ((rpm - 1450) / 450) * 700;
    if (rpm < REDLINE_RPM)
        return 2300 - ((rpm - 1900) / 200) * 500;
    return 0;
}
/**
 * The player's tractor unit and articulated trailer: drivetrain, air brakes, steering, trailer
 * kinematics and lights. Physics run in road coordinates on the road the truck is currently on:
 * `t` along it, `l` to the right of its centreline, `yaw` relative to its direction.
 */
export class Truck {
    constructor(scene) {
        this.road = HIGHWAY;
        this.t = 60;
        this.l = laneCentre(2);
        this.yaw = 0;
        this.speed = 0;
        this.steer = 0;
        this.trailerHeading = 0;
        this.fuel = 100;
        this.damage = 0;
        // Drivetrain.
        this.rpm = IDLE_RPM;
        this.gear = 0;
        this.reverse = false;
        this.automatic = true;
        this.engineBrake = true;
        this.shiftTimer = 0;
        this.pendingGear = 0;
        this.reverseHold = 0;
        // Brakes.
        this.parkingBrake = true;
        this.air = 8.5;
        this.springBrakes = false;
        this.lastBrake = 0;
        // Lights.
        this.indicator = null;
        this.lights = 0;
        this.indicatorHeading = 0;
        this.indicatorTurned = false;
        this.blink = 0;
        /** Smoothed pedal positions and yaw rate: a loaded rig responds progressively, never instantly. */
        this.throttle = 0;
        this.brakeLevel = 0;
        this.yawRate = 0;
        this.sliding = false;
        this.paved = true;
        /** True on the step the air brakes released after a firm application (for the hiss). */
        this.airRelease = false;
        this.groundBlend = 0;
        this.wheelSpin = 0;
        this.prev = { t: 60, l: laneCentre(2), yaw: 0, trailerHeading: 0, wheelSpin: 0, steer: 0, ground: 0 };
        this.cab = new THREE.Group();
        this.trailer = new THREE.Group();
        this.wheels = [];
        this.steered = [];
        this.sideTex = new PaintedTexture(1024, 256);
        this.brakeLights = [];
        this.indicatorMats = { left: emissive(0xff9a1a, 0), right: emissive(0xff9a1a, 0) };
        this.reverseMat = emissive(0xffffff, 0);
        this.headLens = emissive(0xfff4dc, 0.3);
        this.beams = [];
        this.cab.add(tractorBody(0xa3161a).build());
        for (const [x, z, steered] of TRACTOR_WHEELS) {
            const w = wheelParts(0.53, steered ? 0.38 : 0.6).build();
            const pivot = new THREE.Group();
            pivot.position.set(x, 0.53, z);
            pivot.add(w);
            this.cab.add(pivot);
            this.wheels.push(w);
            if (steered)
                this.steered.push(pivot);
        }
        this.trailer.add(trailerChassis().build());
        for (const [x, z] of TRAILER_WHEELS) {
            const w = wheelParts(0.5, 0.55).build();
            w.position.set(x, 0.5, z);
            this.trailer.add(w);
            this.wheels.push(w);
        }
        const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.95, 13.6), trailerBodyMaterials(this.sideTex.texture));
        box.position.set(0, 2.92, 6.6);
        box.castShadow = true;
        this.trailer.add(box);
        this.trailer.traverse((o) => {
            if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.emissive.r > 0.9 && o.material.emissive.g < 0.2) {
                o.material = o.material.clone();
                this.brakeLights.push(o.material);
            }
        });
        this.addLamps();
        this.cab.rotation.order = this.trailer.rotation.order = 'YXZ';
        this.paintTrailer(null);
        scene.add(this.cab, this.trailer);
        this.trailerHeading = this.road.frame(this.t).heading;
        this.snapshot();
    }
    addLamps() {
        const lamp = (parent, mat, w, h, x, y, z) => {
            const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), mat);
            m.position.set(x, y, z);
            parent.add(m);
        };
        for (const [side, mat] of [[-1, this.indicatorMats.left], [1, this.indicatorMats.right]]) {
            lamp(this.cab, mat, 0.16, 0.13, side * 1.21, 1.27, -3.15);
            const repeater = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.16), mat);
            repeater.position.set(side * 1.27, 1.6, -1.6);
            this.cab.add(repeater);
            lamp(this.trailer, mat, 0.16, 0.15, side * 1.18, 1.05, 13.7);
            lamp(this.trailer, this.reverseMat, 0.14, 0.12, side * 0.62, 1.05, 13.7);
            lamp(this.cab, this.headLens, 0.48, 0.18, side * 0.92, 1.27, -3.16);
            // Headlight beams.
            const beam = new THREE.SpotLight(0xfff1dc, 0, 140, 0.42, 0.55, 1.6);
            beam.position.set(side * 0.92, 1.3, -3.2);
            beam.target.position.set(side * 1.5, 0, -40);
            this.cab.add(beam, beam.target);
            this.beams.push(beam);
        }
    }
    get kmh() { return Math.abs(this.speed) * 3.6; }
    /** Heading of the cab in world space. */
    get worldHeading() { return this.road.frame(this.t).heading - this.yaw; }
    get gearLabel() {
        if (this.reverse)
            return 'R';
        if (Math.abs(this.speed) < 0.1 && this.throttle < 0.05)
            return 'N';
        return String(this.gear + 1);
    }
    /** Mass of the whole rig, kg. */
    mass(tonnes) { return TRACTOR_MASS + TRAILER_MASS + tonnes * 1000; }
    // ---------------------------------------------------------------- driver controls
    shiftUp() {
        if (this.reverse) {
            this.reverse = false;
            return true;
        }
        if (this.gear >= GEAR_RATIOS.length - 1)
            return false;
        this.beginShift(this.gear + 1);
        return true;
    }
    shiftDown() {
        if (this.gear === 0) {
            if (Math.abs(this.speed) < 0.5) {
                this.reverse = true;
                return true;
            }
            return false;
        }
        const rpm = Math.abs(this.speed) * RPM_PER_MS(GEAR_RATIOS[this.gear - 1]);
        if (rpm > REDLINE_RPM - 50)
            return false; // the gearbox refuses an over-rev downshift
        this.beginShift(this.gear - 1);
        return true;
    }
    beginShift(to) {
        this.pendingGear = to;
        this.shiftTimer = SHIFT_TIME;
    }
    toggleIndicator(which) {
        this.indicator = this.indicator === which ? null : which;
        this.indicatorHeading = this.worldHeading;
        this.indicatorTurned = false;
        this.blink = 0;
    }
    get blinkOn() { return this.indicator !== null && this.blink % 0.76 < 0.4; }
    // ---------------------------------------------------------------- interpolation
    snapshot() {
        Object.assign(this.prev, { t: this.t, l: this.l, yaw: this.yaw, trailerHeading: this.trailerHeading, wheelSpin: this.wheelSpin, steer: this.steer, ground: this.groundBlend });
    }
    /** Moves the truck onto another road, keeping its world position and heading. */
    attach(road, t, l) {
        const heading = this.worldHeading;
        this.road = road;
        this.t = t;
        this.l = l;
        this.yaw = wrapAngle(road.frame(t).heading - heading);
        this.snapshot();
    }
    resetToLane() {
        if (this.road === HIGHWAY)
            this.l = laneCentre(2);
        else
            this.l = 1.75;
        this.yaw = 0;
        this.speed = 0;
        this.yawRate = 0;
        this.trailerHeading = this.road.frame(this.t).heading;
        this.snapshot();
    }
    blended(alpha) {
        const p = this.prev, a = alpha;
        return {
            t: p.t + (this.t - p.t) * a,
            l: p.l + (this.l - p.l) * a,
            yaw: p.yaw + wrapAngle(this.yaw - p.yaw) * a,
            trailerHeading: p.trailerHeading + wrapAngle(this.trailerHeading - p.trailerHeading) * a,
            wheelSpin: p.wheelSpin + (this.wheelSpin - p.wheelSpin) * a,
            steer: p.steer + (this.steer - p.steer) * a,
            ground: p.ground + (this.groundBlend - p.ground) * a,
        };
    }
    /** World position and heading of the cab, interpolated `alpha` of the way into the current step. */
    pose(alpha = 1) {
        const b = this.blended(alpha);
        const w = this.road.toWorld(b.t, b.l);
        let y = w.y;
        if (b.ground > 0) {
            const g = groundHeightOn(this.road, b.t, b.l) + (valueNoise(b.t * 0.25, b.l * 0.25) - 0.5) * 0.1;
            y += (Math.max(g, w.y - 1.2) - w.y) * b.ground;
        }
        return { x: w.x, y, z: w.z, heading: w.heading - b.yaw, t: b.t, trailerHeading: b.trailerHeading };
    }
    /** World position of the trailer's rear doors. */
    trailerRear() {
        const { x, z, heading } = this.pose();
        const hx = x + Math.sin(heading) * 2.2, hz = z + Math.cos(heading) * 2.2;
        return { x: hx + Math.sin(this.trailerHeading) * 13.45, z: hz + Math.cos(this.trailerHeading) * 13.45 };
    }
    /**
     * Points along the rig's centreline, from the front bumper back to the trailer doors, in the
     * coordinates of `road`. Traffic uses these to see the whole rig even when it is jack-knifed,
     * turning at a junction or stopped across lanes.
     */
    bodyPoints(road = this.road, guess = this.t) {
        const { x, z, heading } = this.pose();
        const world = [];
        for (const s of [3.0, 1.0, -1.0])
            world.push([x - Math.sin(heading) * s, z - Math.cos(heading) * s]);
        const hx = x + Math.sin(heading) * 2.2, hz = z + Math.cos(heading) * 2.2;
        for (let d = 0.5; d <= 13.8; d += 2.2)
            world.push([hx + Math.sin(this.trailerHeading) * d, hz + Math.cos(this.trailerHeading) * d]);
        if (road === this.road) {
            const f = road.frame(this.t);
            return world.map(([px, pz]) => {
                const along = (px - x) * f.rightZ - (pz - z) * f.rightX;
                const across = (px - x) * f.rightX + (pz - z) * f.rightZ;
                return { t: this.t + along, l: this.l + across };
            });
        }
        return world.map(([px, pz]) => road.project(px, pz, guess));
    }
    // ---------------------------------------------------------------- simulation
    step(dt, input, ctx) {
        this.snapshot();
        this.airRelease = false;
        const mass = this.mass(ctx.tonnes);
        const v = this.speed;
        // Pedals ease in and out, like a smooth driver on a heavy vehicle.
        const wantGas = input.throttle && this.fuel > 0 ? 1 : 0;
        const wantBrake = input.brake ? 1 : 0;
        // In reverse, S drives backwards and W brakes.
        const gasPedal = this.reverse ? wantBrake : wantGas;
        const brakePedal = this.reverse ? (input.throttle ? 1 : 0) : wantBrake;
        this.throttle += (gasPedal - this.throttle) * (1 - Math.exp(-dt * (gasPedal ? 2.2 : 4)));
        this.brakeLevel += (brakePedal - this.brakeLevel) * (1 - Math.exp(-dt * (brakePedal ? 3.5 : 6)));
        if (this.lastBrake > 0.35 && this.brakeLevel < 0.1)
            this.airRelease = true;
        // Air system: each application uses air, the compressor refills it.
        this.air = Math.min(8.5, this.air + dt * 0.32 - Math.max(0, this.brakeLevel - this.lastBrake) * 0.55);
        this.lastBrake = this.brakeLevel;
        if (this.air < 4.5 && !this.springBrakes) {
            this.springBrakes = true;
            ctx.onWarning('Low air pressure: spring brakes applied');
        }
        if (this.air > 6 && this.springBrakes)
            this.springBrakes = false;
        // Engage reverse by holding S at a standstill; W at a standstill selects drive again.
        if (!this.reverse && input.brake && Math.abs(v) < 0.2) {
            this.reverseHold += dt;
            if (this.reverseHold > 0.6) {
                this.reverse = true;
                this.throttle = 0;
            }
        }
        else
            this.reverseHold = 0;
        if (this.reverse && input.throttle && v > -0.2) {
            this.reverse = false;
            this.throttle = 0;
            this.brakeLevel = 0;
        }
        // Gearbox.
        if (this.shiftTimer > 0) {
            this.shiftTimer -= dt;
            if (this.shiftTimer <= 0)
                this.gear = this.pendingGear;
        }
        else if (this.automatic && !this.reverse)
            this.autoShift(Math.abs(v));
        const shifting = this.shiftTimer > 0;
        const ratio = this.reverse ? 13 : GEAR_RATIOS[this.gear];
        const wheelRpm = Math.abs(v) * RPM_PER_MS(ratio);
        const slipping = wheelRpm < 950 && this.throttle > 0.02; // the automated clutch slips to pull away
        const engineRpm = shifting ? Math.max(IDLE_RPM, wheelRpm * 0.8) : Math.max(IDLE_RPM, slipping ? Math.max(wheelRpm, 900 + this.throttle * 300) : wheelRpm);
        // Driving force, with the 90 km/h limiter and the tyres' traction limit.
        let drive = 0;
        if (!shifting && this.throttle > 0.01 && !this.parkingBrake) {
            const limiter = this.reverse ? clamp((5 + v) / 1, 0, 1) : clamp((SPEED_LIMITER + 0.3 - v) / 0.6, 0, 1);
            const torque = engineTorque(engineRpm) * this.throttle * limiter;
            drive = (torque * ratio * FINAL_DRIVE * 0.92) / WHEEL_RADIUS;
            drive = Math.min(drive, ctx.grip * 0.7 * GRAVITY * mass * 0.45);
            if (this.reverse)
                drive = -drive * 0.6;
        }
        const grade = this.road.grade(this.t) * Math.cos(this.yaw);
        const push = (drive - mass * GRAVITY * grade) / mass;
        // Everything that resists motion.
        const limits = ctx.limits(this.road, this.t, this.l);
        const grass = !limits.paved;
        let resist = 0.0065 * GRAVITY * mass + 0.5 * 1.2 * 0.62 * 9.5 * v * v;
        if (grass)
            resist += 0.06 * GRAVITY * mass + 300 * v * v;
        resist += this.brakeLevel * mass * 7.2 * ctx.grip * (this.air < 5.5 ? 0.6 : 1);
        if (this.parkingBrake || this.springBrakes)
            resist += mass * 4.5;
        if (this.engineBrake && !this.reverse && !shifting && this.throttle < 0.05 && Math.abs(v) > 1.5) {
            resist += (2600 * ratio * FINAL_DRIVE * clamp(engineRpm / 1900, 0.3, 1)) / WHEEL_RADIUS * 0.55;
        }
        let next = v + push * dt;
        const r = (resist / mass) * dt;
        if (Math.abs(next) <= r)
            next = 0;
        else
            next -= Math.sign(next) * r;
        this.speed = next;
        // Engine speed for the gauge and sound.
        this.rpm += (engineRpm - this.rpm) * (1 - Math.exp(-dt * 8));
        if (this.fuel > 0)
            this.fuel = Math.max(0, this.fuel - dt * (0.012 + this.throttle * (engineRpm / 1500) * 0.07 * (mass / 25000)));
        // Steering: the wheel turns at a steady rate and self-centres; lock reduces with speed.
        const steerInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        const steerRate = steerInput ? 1.7 : 2.6;
        this.steer += clamp(steerInput - this.steer, -steerRate * dt, steerRate * dt);
        const lock = 0.62 / (1 + Math.abs(this.speed) * 0.11);
        const targetYawRate = (this.speed * Math.tan(this.steer * lock)) / WHEELBASE + ctx.drift;
        this.yawRate += (targetYawRate - this.yawRate) * (1 - Math.exp(-dt * 5));
        let yawRate = this.yawRate;
        // Tyre grip: past the limit the rig understeers and scrubs off speed.
        const turnRate = this.road.curvature(this.t) * this.speed * Math.cos(this.yaw) - yawRate;
        const lateralG = Math.abs(turnRate * this.speed);
        const limit = GRIP_LIMIT * ctx.grip * (grass ? 0.6 : 1);
        this.sliding = lateralG > limit && Math.abs(this.speed) > 8;
        if (this.sliding) {
            const excess = lateralG / limit;
            yawRate /= excess;
            this.speed -= Math.sign(this.speed) * (excess - 1) * 6 * dt;
            ctx.onSlide();
        }
        // Move along the road.
        this.yaw += yawRate * dt;
        const headingBefore = this.road.frame(this.t).heading;
        this.t += this.speed * Math.cos(this.yaw) * dt;
        this.l += this.speed * Math.sin(this.yaw) * dt;
        // Holding a straight line while the road bends changes the angle relative to the road.
        this.yaw = wrapAngle(this.yaw + wrapAngle(this.road.frame(this.t).heading - headingBefore));
        // Median barrier and verges.
        const after = ctx.limits(this.road, this.t, this.l);
        if (after.barrier && Math.abs(this.l) < BARRIER_CLEARANCE) {
            const side = Math.sign(this.prev.l) || 1;
            const lateral = this.speed * Math.sin(this.yaw);
            const impact = Math.abs(lateral);
            this.l = side * BARRIER_CLEARANCE;
            if (Math.sign(lateral) === -side)
                this.yaw = Truck.glance(this.yaw);
            this.speed *= 1 - Math.min(0.35, 0.03 + impact * 0.04);
            ctx.onHit(impact * 1.6, 'Scraped the barrier');
        }
        if (this.l > after.max || this.l < after.min) {
            const lateral = this.speed * Math.sin(this.yaw);
            this.l = clamp(this.l, after.min, after.max);
            if ((this.l >= after.max && lateral > 0) || (this.l <= after.min && lateral < 0))
                this.yaw = Truck.glance(this.yaw);
            this.speed *= 1 - Math.min(0.3, Math.abs(lateral) * 0.04);
            ctx.onHit(Math.abs(lateral) * 0.8, 'Too close to the trees');
        }
        this.paved = after.paved;
        this.groundBlend += ((this.paved ? 0 : 1) - this.groundBlend) * (1 - Math.exp(-dt * 4));
        // Trailer kinematics: stable going forward, unstable in reverse (it jack-knifes if neglected).
        const cabHeading = this.road.frame(this.t).heading - this.yaw;
        const articulation = wrapAngle(cabHeading - this.trailerHeading);
        this.trailerHeading = wrapAngle(this.trailerHeading + (this.speed / TRAILER_LENGTH) * Math.sin(articulation) * dt);
        const after2 = wrapAngle(cabHeading - this.trailerHeading);
        if (Math.abs(after2) > 1.45) {
            this.trailerHeading = wrapAngle(cabHeading - Math.sign(after2) * 1.45);
            if (Math.abs(this.speed) > 0.5)
                ctx.onHit(4 + Math.abs(this.speed), 'Jack-knifed!');
            this.speed *= 0.3;
        }
        // Indicators cancel themselves once a turn is complete.
        this.blink += dt;
        if (this.indicator === 'left' || this.indicator === 'right') {
            if (Math.abs(wrapAngle(cabHeading - this.indicatorHeading)) > 0.5)
                this.indicatorTurned = true;
            if (this.indicatorTurned && Math.abs(this.steer) < 0.08 && Math.abs(this.yawRate) < 0.04)
                this.indicator = null;
        }
        this.wheelSpin += (this.speed * dt) / WHEEL_RADIUS;
    }
    /** Deflects the heading off a wall or barrier: the sideways part of the motion is mostly absorbed. */
    static glance(yaw) {
        return Math.atan2(-Math.sin(yaw) * 0.2, Math.cos(yaw));
    }
    autoShift(v) {
        const rpmIn = (g) => v * RPM_PER_MS(GEAR_RATIOS[g]);
        const rpm = rpmIn(this.gear);
        const engineBraking = this.engineBrake && this.throttle < 0.05 && v > 3;
        const up = 1350 + this.throttle * 350 + (engineBraking ? 300 : 0);
        const down = 950 + this.throttle * 200 + (engineBraking ? 350 : 0);
        if (v < 0.5) {
            if (this.gear > 1)
                this.gear = 1;
            return;
        }
        if (rpm > up && this.gear < GEAR_RATIOS.length - 1) {
            let g = this.gear + 1;
            // Skip gears when lightly loaded, as an automated gearbox does.
            while (g < GEAR_RATIOS.length - 1 && rpmIn(g + 1) > 1150 && this.throttle < 0.7)
                g++;
            this.beginShift(g);
        }
        else if (rpm < down && this.gear > 0) {
            let g = this.gear - 1;
            while (g > 0 && rpmIn(g) < 1100)
                g--;
            this.beginShift(g);
        }
    }
    // ---------------------------------------------------------------- presentation
    sync(alpha, night) {
        const b = this.blended(alpha);
        const { x, y, z, heading } = this.pose(alpha);
        const grade = this.road.grade(b.t);
        const roll = clamp(-this.yawRate * Math.abs(this.speed) * 0.006, -0.05, 0.05);
        const pitch = Math.atan(grade * Math.cos(b.yaw)) + clamp(-this.brakeLevel * Math.sign(this.speed) * 0.012 + this.throttle * 0.006, -0.02, 0.02);
        this.cab.position.set(x, y, z);
        this.cab.rotation.set(pitch, heading, roll);
        this.trailer.position.set(x + Math.sin(heading) * 2.2, y, z + Math.cos(heading) * 2.2);
        this.trailer.rotation.set(Math.atan(this.road.grade(b.t - 8) * Math.cos(b.yaw)), b.trailerHeading, roll * 0.8);
        for (const w of this.wheels)
            w.rotation.x = -b.wheelSpin;
        for (const w of this.steered)
            w.rotation.y = -b.steer * 0.55;
        const braking = (this.brakeLevel > 0.15 && Math.abs(this.speed) > 0.2) || this.parkingBrake;
        for (const m of this.brakeLights)
            m.emissiveIntensity = braking ? 7 : this.lights ? 2.2 : 0.4;
        const on = this.blinkOn;
        const left = on && (this.indicator === 'left' || this.indicator === 'hazard');
        const right = on && (this.indicator === 'right' || this.indicator === 'hazard');
        this.indicatorMats.left.emissiveIntensity = left ? 6 : 0.02;
        this.indicatorMats.right.emissiveIntensity = right ? 6 : 0.02;
        this.reverseMat.emissiveIntensity = this.reverse ? 5 : 0;
        this.headLens.emissiveIntensity = this.lights ? 9 : 0.3 + night;
        for (const beam of this.beams) {
            beam.intensity = this.lights === 0 ? 0 : this.lights === 1 ? 90 : 210;
            beam.distance = this.lights === 2 ? 260 : 140;
            beam.angle = this.lights === 2 ? 0.34 : 0.45;
            beam.target.position.y = this.lights === 2 ? 0.8 : 0;
        }
    }
    paintTrailer(cargo) {
        paintTrailerSide(this.sideTex, 'LONG HAUL', cargo ? `Now carrying: ${cargo}` : 'Freight since 1998', '#00693e');
    }
}
