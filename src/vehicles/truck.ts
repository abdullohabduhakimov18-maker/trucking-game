import * as THREE from 'three';
import {
  FINAL_DRIVE, GEAR_RATIOS, GRIP_LIMIT, IDLE_RPM, REDLINE_RPM,
  SPEED_LIMITER, TRACTOR_MASS, TRAILER_LENGTH, TRAILER_MASS, WHEELBASE, WHEEL_RADIUS,
} from '../core/config';
import { FONT, MAT, PaintedTexture, PartBuilder, emissive, halo, standard, wheelParts } from '../core/gfx';
import { buildTrailerBody, type TrailerKind } from './trailers';
import { clamp, wrapAngle } from '../core/math';
import type { Controls } from '../ui/input';
import {
  TRACTOR_WHEELS, TRAILER_REAR_Z, TRAILER_WHEELS, drawLogistmateWordmark, tractorBody, trailerChassis,
} from './models';

export interface DriveContext {
  tonnes: number;
  /** Tyre grip multiplier (1 dry, about 0.7 soaked). */
  grip: number;
  /** Ground height under a point (road, pavement, terrain or ice). */
  height(x: number, z: number): number;
  onSlide(): void;
  onWarning(message: string): void;
}

export type Indicator = 'left' | 'right' | 'hazard' | null;

const GRAVITY = 9.81;
const SHIFT_TIME = 0.32;
const HITCH = 2.2;
const TRAILER_BOX = TRAILER_REAR_Z;
const RPM_PER_MS = (ratio: number) => (ratio * FINAL_DRIVE * 60) / (2 * Math.PI * WHEEL_RADIUS);

/** Torque curve of a 13-litre diesel, N·m at full load. */
function engineTorque(rpm: number): number {
  if (rpm < 600) return 1400;
  if (rpm < 1000) return 1400 + ((rpm - 600) / 400) * 1600;
  if (rpm < 1450) return 3000;
  if (rpm < 1900) return 3000 - ((rpm - 1450) / 450) * 700;
  if (rpm < REDLINE_RPM) return 2300 - ((rpm - 1900) / 200) * 500;
  return 0;
}

/**
 * The player's tractor unit and articulated trailer, driven freely in world space:
 * drivetrain, air brakes, bicycle-model steering, trailer kinematics and lights.
 */
/** Windscreen glass seen from the driver's seat: almost clear. */
const CLEAR_GLASS = new THREE.MeshPhysicalMaterial({ color: 0x9fb4bf, transparent: true, opacity: 0.08, roughness: 0.05, metalness: 0, depthWrite: false });

export class Truck {
  x = 0;
  z = 0;
  heading = 0;
  speed = 0;
  steer = 0;
  trailerHeading = 0;
  fuel = 100;
  damage = 0;

  // Drivetrain.
  rpm = IDLE_RPM;
  gear = 0;
  reverse = false;
  automatic = true;
  engineBrake = true;
  private shiftTimer = 0;
  private pendingGear = 0;
  private reverseHold = 0;

  // Brakes.
  parkingBrake = true;
  air = 8.5;
  private springBrakes = false;
  private lastBrake = 0;

  // Lights.
  indicator: Indicator = null;
  lights = 0;
  private indicatorHeading = 0;
  private indicatorTurned = false;
  private blink = 0;

  /** Smoothed pedal positions and yaw rate: a loaded rig responds progressively, never instantly. */
  throttle = 0;
  brakeLevel = 0;
  yawRate = 0;
  sliding = false;
  /** True on the step the air brakes released after a firm application (for the hiss). */
  airRelease = false;
  /** Ground height and slope under the cab and trailer, and visual suspension sway. */
  y = 0;
  private trailerY = 0;
  pitch = 0;
  private trailerPitch = 0;
  private swayPitch = 0;
  private swayRoll = 0;
  private swayPitchV = 0;
  private swayRollV = 0;
  /** Garage upgrades: engine power and brake force multipliers. */
  torqueScale = 1;
  brakeScale = 1;
  trailerKind: TrailerKind = 'box';
  private body: THREE.Group | null = null;
  private readonly interior = new THREE.Group();
  private readonly cabGlass: THREE.Mesh[] = [];
  private readonly gauges = new PaintedTexture(512, 256);
  private readonly wheel = new THREE.Group();
  private gaugeTimer = 0;
  private wheelSpin = 0;
  private readonly prev = { x: 0, z: 0, heading: 0, trailerHeading: 0, wheelSpin: 0, steer: 0, y: 0, trailerY: 0 };

  readonly cab = new THREE.Group();
  readonly trailer = new THREE.Group();
  private readonly wheels: THREE.Object3D[] = [];
  private readonly steered: THREE.Object3D[] = [];
  private readonly doorTex = new PaintedTexture(512, 128);
  private readonly brakeLights: THREE.MeshStandardMaterial[] = [];
  private readonly indicatorMats = { left: emissive(0xff9a1a, 0), right: emissive(0xff9a1a, 0) };
  private readonly reverseMat = emissive(0xffffff, 0);
  private readonly headLens = emissive(0xfff4dc, 0.3);
  private readonly beams: THREE.SpotLight[] = [];
  private readonly glows = { head: [] as THREE.Sprite[], tail: [] as THREE.Sprite[], left: [] as THREE.Sprite[], right: [] as THREE.Sprite[] };

  constructor(scene: THREE.Scene) {
    const shell = tractorBody(0xa3161a).build();
    // The cab's glass, so it can turn clear when you sit inside (see setInterior).
    shell.traverse((o: THREE.Object3D) => { if (o instanceof THREE.Mesh && o.material === MAT.glass) this.cabGlass.push(o); });
    this.cab.add(shell);
    for (const [x, z, steered] of TRACTOR_WHEELS) {
      const w = wheelParts(0.53, steered ? 0.38 : 0.6).build();
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.53, z);
      pivot.add(w);
      this.cab.add(pivot);
      this.wheels.push(w);
      if (steered) this.steered.push(pivot);
    }
    this.trailer.add(trailerChassis().build());
    for (const [x, z] of TRAILER_WHEELS) {
      const w = wheelParts(0.5, 0.55).build();
      w.position.set(x, 0.5, z);
      this.trailer.add(w);
      this.wheels.push(w);
    }
    this.trailer.traverse((o: THREE.Object3D) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.emissive.r > 0.9 && o.material.emissive.g < 0.2) {
        o.material = o.material.clone();
        this.brakeLights.push(o.material);
      }
    });
    this.addLamps();
    this.buildInterior();
    this.cab.rotation.order = this.trailer.rotation.order = 'YXZ';
    this.setTrailer('box', null);
    scene.add(this.cab, this.trailer);
  }

  private addLamps(): void {
    const lamp = (parent: THREE.Object3D, mat: THREE.Material, w: number, h: number, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), mat);
      m.position.set(x, y, z);
      parent.add(m);
    };
    // logistmate.uz panels on both cab doors.
    const doorMat = new THREE.MeshStandardMaterial({ map: this.doorTex.texture, roughness: 0.35, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const side of [-1, 1]) {
      const door = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.38), doorMat);
      door.position.set(side * 1.285, 1.8, -2.1);
      door.rotation.y = side * Math.PI / 2;
      this.cab.add(door);
    }
    for (const [side, mat] of [[-1, this.indicatorMats.left], [1, this.indicatorMats.right]] as const) {
      lamp(this.cab, mat, 0.14, 0.12, side * 1.2, 1.42, -5.52);
      const repeater = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.16), mat);
      repeater.position.set(side * 1.27, 1.6, -2.95);
      this.cab.add(repeater);
      lamp(this.trailer, mat, 0.16, 0.15, side * 1.18, 1.05, TRAILER_REAR_Z + 0.08);
      lamp(this.trailer, this.reverseMat, 0.14, 0.12, side * 0.62, 1.05, TRAILER_REAR_Z + 0.08);
      // Halos so lamps read as light sources, especially after dark.
      const head = halo(0xfff1dc, 1.6); head.position.set(side * 1.0, 1.42, -5.65); this.cab.add(head); this.glows.head.push(head);
      const tail = halo(0xff2a1a, 1.1); tail.position.set(side * 0.95, 1.05, TRAILER_REAR_Z + 0.2); this.trailer.add(tail); this.glows.tail.push(tail);
      const front = halo(0xffa31a, 1.0); front.position.set(side * 1.2, 1.42, -5.65); this.cab.add(front);
      const rear = halo(0xffa31a, 0.9); rear.position.set(side * 1.18, 1.05, TRAILER_REAR_Z + 0.2); this.trailer.add(rear);
      (side < 0 ? this.glows.left : this.glows.right).push(front, rear);
      lamp(this.cab, this.headLens, 0.4, 0.2, side * 1.0, 1.42, -5.54);
      const beam = new THREE.SpotLight(0xfff1dc, 0, 140, 0.42, 0.55, 1.6);
      beam.position.set(side * 1.0, 1.45, -5.6);
      beam.target.position.set(side * 1.5, 0, -40);
      this.cab.add(beam, beam.target);
      this.beams.push(beam);
    }
  }

  /** Puts the rig at a position, straight, stopped. */
  place(x: number, z: number, heading: number): void {
    Object.assign(this, { x, z, heading, trailerHeading: heading, speed: 0, steer: 0, yawRate: 0, reverse: false });
    this.snapshot();
  }

  get kmh(): number { return Math.abs(this.speed) * 3.6; }

  get gearLabel(): string {
    if (this.reverse) return 'R';
    if (Math.abs(this.speed) < 0.1 && this.throttle < 0.05) return 'N';
    return String(this.gear + 1);
  }

  mass(tonnes: number): number { return TRACTOR_MASS + TRAILER_MASS + tonnes * 1000; }

  // ---------------------------------------------------------------- driver controls

  shiftUp(): boolean {
    if (this.reverse) { this.reverse = false; return true; }
    if (this.gear >= GEAR_RATIOS.length - 1) return false;
    this.beginShift(this.gear + 1);
    return true;
  }

  shiftDown(): boolean {
    if (this.gear === 0) {
      if (Math.abs(this.speed) < 0.5) { this.reverse = true; return true; }
      return false;
    }
    const rpm = Math.abs(this.speed) * RPM_PER_MS(GEAR_RATIOS[this.gear - 1]);
    if (rpm > REDLINE_RPM - 50) return false; // the gearbox refuses an over-rev downshift
    this.beginShift(this.gear - 1);
    return true;
  }

  private beginShift(to: number): void {
    this.pendingGear = to;
    this.shiftTimer = SHIFT_TIME;
  }

  toggleIndicator(which: 'left' | 'right' | 'hazard'): void {
    this.indicator = this.indicator === which ? null : which;
    this.indicatorHeading = this.heading;
    this.indicatorTurned = false;
    this.blink = 0;
  }

  get blinkOn(): boolean { return this.indicator !== null && this.blink % 0.76 < 0.4; }

  // ---------------------------------------------------------------- geometry

  snapshot(): void {
    Object.assign(this.prev, { x: this.x, z: this.z, heading: this.heading, trailerHeading: this.trailerHeading, wheelSpin: this.wheelSpin, steer: this.steer, y: this.y, trailerY: this.trailerY });
  }

  private blended(alpha: number) {
    const p = this.prev, a = alpha;
    return {
      x: p.x + (this.x - p.x) * a,
      z: p.z + (this.z - p.z) * a,
      heading: p.heading + wrapAngle(this.heading - p.heading) * a,
      trailerHeading: p.trailerHeading + wrapAngle(this.trailerHeading - p.trailerHeading) * a,
      wheelSpin: p.wheelSpin + (this.wheelSpin - p.wheelSpin) * a,
      steer: p.steer + (this.steer - p.steer) * a,
      y: p.y + (this.y - p.y) * a,
      trailerY: p.trailerY + (this.trailerY - p.trailerY) * a,
    };
  }

  /** World pose interpolated `alpha` of the way into the current simulation step. */
  pose(alpha = 1): { x: number; y: number; z: number; heading: number; trailerHeading: number } {
    const b = this.blended(alpha);
    return { x: b.x, y: b.y, z: b.z, heading: b.heading, trailerHeading: b.trailerHeading };
  }

  /**
   * Circles of radius 1.3 m along the rig's centreline, from the front bumper back to the trailer
   * doors, used for collisions with buildings and traffic.
   */
  bodyCircles(): Array<{ x: number; z: number }> {
    const out: Array<{ x: number; z: number }> = [];
    const fx = -Math.sin(this.heading), fz = -Math.cos(this.heading);
    // Long-hood tractor: from the bumper back over the sleeper.
    for (const s of [4.4, 2.6, 0.8, -1.0]) out.push({ x: this.x + fx * s, z: this.z + fz * s });
    const hx = this.x - fx * HITCH, hz = this.z - fz * HITCH;
    const tx = Math.sin(this.trailerHeading), tz = Math.cos(this.trailerHeading);
    for (let d = 0.8; d <= TRAILER_BOX - 1; d += 2.1) out.push({ x: hx + tx * d, z: hz + tz * d });
    out.push({ x: hx + tx * (TRAILER_BOX - 1.1), z: hz + tz * (TRAILER_BOX - 1.1) });
    return out;
  }

  /** Moves the whole rig sideways (collision response). */
  shove(dx: number, dz: number): void {
    this.x += dx;
    this.z += dz;
  }

  // ---------------------------------------------------------------- simulation

  step(dt: number, input: Controls, ctx: DriveContext): void {
    this.snapshot();
    this.airRelease = false;
    const mass = this.mass(ctx.tonnes);
    const v = this.speed;

    // Pedals ease in and out, like a smooth driver on a heavy vehicle. In reverse, S drives back and W brakes.
    const wantGas = input.throttle && this.fuel > 0 ? 1 : 0;
    const wantBrake = input.brake ? 1 : 0;
    const gasPedal = this.reverse ? wantBrake : wantGas;
    const brakePedal = this.reverse ? (input.throttle ? 1 : 0) : wantBrake;
    this.throttle += (gasPedal - this.throttle) * (1 - Math.exp(-dt * (gasPedal ? 2.2 : 4)));
    this.brakeLevel += (brakePedal - this.brakeLevel) * (1 - Math.exp(-dt * (brakePedal ? 3.5 : 6)));
    if (this.lastBrake > 0.35 && this.brakeLevel < 0.1) this.airRelease = true;

    // Air system: each application uses air, the compressor refills it.
    this.air = Math.min(8.5, this.air + dt * 0.32 - Math.max(0, this.brakeLevel - this.lastBrake) * 0.55);
    this.lastBrake = this.brakeLevel;
    if (this.air < 4.5 && !this.springBrakes) { this.springBrakes = true; ctx.onWarning('Low air pressure: spring brakes applied'); }
    if (this.air > 6 && this.springBrakes) this.springBrakes = false;

    // Reverse: hold S at a standstill. W at a standstill selects drive again.
    if (!this.reverse && input.brake && Math.abs(v) < 0.2) {
      this.reverseHold += dt;
      if (this.reverseHold > 0.6) { this.reverse = true; this.throttle = 0; }
    } else this.reverseHold = 0;
    if (this.reverse && input.throttle && v > -0.2) { this.reverse = false; this.throttle = 0; this.brakeLevel = 0; }

    // Gearbox.
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) this.gear = this.pendingGear;
    } else if (this.automatic && !this.reverse) this.autoShift(Math.abs(v));
    const shifting = this.shiftTimer > 0;
    const ratio = this.reverse ? 13 : GEAR_RATIOS[this.gear];
    const wheelRpm = Math.abs(v) * RPM_PER_MS(ratio);
    const slipping = wheelRpm < 950 && this.throttle > 0.02; // the automated clutch slips to pull away
    const engineRpm = shifting ? Math.max(IDLE_RPM, wheelRpm * 0.8) : Math.max(IDLE_RPM, slipping ? Math.max(wheelRpm, 900 + this.throttle * 300) : wheelRpm);

    // Driving force, with the 90 km/h limiter and the tyres' traction limit.
    let drive = 0;
    if (!shifting && this.throttle > 0.01 && !this.parkingBrake) {
      const limiter = this.reverse ? clamp((5 + v) / 1, 0, 1) : clamp((SPEED_LIMITER + 0.3 - v) / 0.6, 0, 1);
      const torque = engineTorque(engineRpm) * this.throttle * limiter * this.torqueScale;
      drive = (torque * ratio * FINAL_DRIVE * 0.92) / WHEEL_RADIUS;
      drive = Math.min(drive, ctx.grip * 0.7 * GRAVITY * mass * 0.45);
      if (this.reverse) drive = -drive * 0.6;
    }

    // Everything that resists motion.
    let resist = 0.0065 * GRAVITY * mass + 0.5 * 1.2 * 0.62 * 9.5 * v * v;
    resist += this.brakeLevel * mass * 7.2 * Math.min(1, ctx.grip * this.brakeScale) * (this.air < 5.5 ? 0.6 : 1);
    if (this.parkingBrake || this.springBrakes) resist += mass * 4.5;
    if (this.engineBrake && !this.reverse && !shifting && this.throttle < 0.05 && Math.abs(v) > 1.5) {
      resist += ((2600 * ratio * FINAL_DRIVE * clamp(engineRpm / 1900, 0.3, 1)) / WHEEL_RADIUS) * 0.55;
    }
    // Gravity along the slope under the cab.
    const grade = Math.tan(this.pitch);
    let next = v + (drive / mass - GRAVITY * grade * 0.9) * dt;
    const r = (resist / mass) * dt;
    if (Math.abs(next) <= r) next = 0;
    else next -= Math.sign(next) * r;
    this.speed = next;

    this.rpm += (engineRpm - this.rpm) * (1 - Math.exp(-dt * 8));
    if (this.fuel > 0) this.fuel = Math.max(0, this.fuel - dt * (0.008 + this.throttle * (engineRpm / 1500) * 0.05 * (mass / 25000)));

    // Steering: the wheel turns at a steady rate and self-centres; lock reduces with speed.
    const analog = input.steer !== undefined;
    const steerInput = analog ? input.steer! : (input.right ? 1 : 0) - (input.left ? 1 : 0);
    // A touch wheel or tilt says exactly where the wheel is: follow it briskly.
    const steerRate = analog ? 5 : steerInput ? 1.5 : 2.4;
    this.steer += clamp(steerInput - this.steer, -steerRate * dt, steerRate * dt);
    const lock = 0.75 / (1 + Math.abs(this.speed) * 0.09); // about 43° at walking pace
    // Positive steer turns right, which lowers the heading.
    const target = -(this.speed * Math.tan(this.steer * lock)) / WHEELBASE;
    this.yawRate += (target - this.yawRate) * (1 - Math.exp(-dt * 6));
    let yawRate = this.yawRate;
    const lateralG = Math.abs(yawRate * this.speed);
    const limit = GRIP_LIMIT * ctx.grip;
    this.sliding = lateralG > limit && Math.abs(this.speed) > 6;
    if (this.sliding) {
      const excess = lateralG / limit;
      yawRate /= excess;
      this.speed -= Math.sign(this.speed) * (excess - 1) * 6 * dt;
      ctx.onSlide();
    }

    this.heading = wrapAngle(this.heading + yawRate * dt);
    this.x += -Math.sin(this.heading) * this.speed * dt;
    this.z += -Math.cos(this.heading) * this.speed * dt;
    // Follow the ground: height under the cab and the slope between front and rear axles.
    const fwdX = -Math.sin(this.heading), fwdZ = -Math.cos(this.heading);
    const hf = ctx.height(this.x + fwdX * 4.3, this.z + fwdZ * 4.3), hb = ctx.height(this.x - fwdX * 1.6, this.z - fwdZ * 1.6);
    this.y += ((hf + hb) / 2 - this.y) * (1 - Math.exp(-dt * 18));
    this.pitch = Math.atan2(hf - hb, 3.8);
    const hx = this.x - fwdX * HITCH, hz = this.z - fwdZ * HITCH;
    const tx = Math.sin(this.trailerHeading), tz = Math.cos(this.trailerHeading);
    const ht = ctx.height(hx + tx * (TRAILER_BOX - 1.8), hz + tz * (TRAILER_BOX - 1.8));
    this.trailerY = this.y;
    this.trailerPitch = Math.atan2(this.y - ht, TRAILER_BOX - 1.8);
    // Suspension sway: the cab pitches under braking and acceleration and rolls in corners.
    const longAcc = (this.speed - v) / dt, latAcc = this.yawRate * this.speed;
    this.swayPitchV += (-this.swayPitch * 60 - this.swayPitchV * 9 - longAcc * 0.004) * dt;
    this.swayRollV += (-this.swayRoll * 50 - this.swayRollV * 8 + latAcc * 0.006) * dt;
    this.swayPitch += this.swayPitchV * dt;
    this.swayRoll += this.swayRollV * dt;

    // Trailer kinematics: stable going forward, unstable in reverse (it jack-knifes if neglected).
    const articulation = wrapAngle(this.heading - this.trailerHeading);
    this.trailerHeading = wrapAngle(this.trailerHeading + (this.speed / TRAILER_LENGTH) * Math.sin(articulation) * dt);
    const after = wrapAngle(this.heading - this.trailerHeading);
    if (Math.abs(after) > 1.45) {
      this.trailerHeading = wrapAngle(this.heading - Math.sign(after) * 1.45);
      if (Math.abs(this.speed) > 0.5) ctx.onWarning('Jack-knifed! Pull forward to straighten up');
      this.speed *= 0.3;
    }

    // Indicators cancel themselves once a turn is complete.
    this.blink += dt;
    if (this.indicator === 'left' || this.indicator === 'right') {
      if (Math.abs(wrapAngle(this.heading - this.indicatorHeading)) > 0.6) this.indicatorTurned = true;
      if (this.indicatorTurned && Math.abs(this.steer) < 0.08 && Math.abs(this.yawRate) < 0.04) this.indicator = null;
    }
    this.wheelSpin += (this.speed * dt) / WHEEL_RADIUS;
  }

  private autoShift(v: number): void {
    const rpmIn = (g: number) => v * RPM_PER_MS(GEAR_RATIOS[g]);
    const rpm = rpmIn(this.gear);
    const engineBraking = this.engineBrake && this.throttle < 0.05 && v > 3;
    const up = 1350 + this.throttle * 350 + (engineBraking ? 300 : 0);
    const down = 950 + this.throttle * 200 + (engineBraking ? 350 : 0);
    if (v < 0.5) { if (this.gear > 1) this.gear = 1; return; }
    if (rpm > up && this.gear < GEAR_RATIOS.length - 1) {
      let g = this.gear + 1;
      while (g < GEAR_RATIOS.length - 1 && rpmIn(g + 1) > 1150 && this.throttle < 0.7) g++;
      this.beginShift(g);
    } else if (rpm < down && this.gear > 0) {
      let g = this.gear - 1;
      while (g > 0 && rpmIn(g) < 1100) g--;
      this.beginShift(g);
    }
  }

  // ---------------------------------------------------------------- presentation

  sync(alpha: number, night: number): void {
    const b = this.blended(alpha);
    this.cab.position.set(b.x, b.y, b.z);
    this.cab.rotation.set(this.pitch + this.swayPitch, b.heading, this.swayRoll);
    const hx = b.x + Math.sin(b.heading) * HITCH, hz = b.z + Math.cos(b.heading) * HITCH;
    this.trailer.position.set(hx, b.trailerY + Math.sin(this.pitch) * HITCH * 0, hz);
    this.trailer.rotation.set(this.trailerPitch, b.trailerHeading, this.swayRoll * 0.7);
    for (const w of this.wheels) w.rotation.x = -b.wheelSpin;
    for (const w of this.steered) w.rotation.y = -b.steer * 0.6;
    this.wheel.rotation.z = -b.steer * 2.6;
    this.gaugeTimer -= 1 / 60;
    if (this.interior.visible && this.gaugeTimer <= 0) { this.gaugeTimer = 0.1; this.drawGauges(); }

    const braking = (this.brakeLevel > 0.15 && Math.abs(this.speed) > 0.2) || this.parkingBrake;
    for (const m of this.brakeLights) m.emissiveIntensity = braking ? 7 : this.lights ? 2.2 : 0.4;
    const on = this.blinkOn;
    this.indicatorMats.left.emissiveIntensity = on && (this.indicator === 'left' || this.indicator === 'hazard') ? 6 : 0.02;
    this.indicatorMats.right.emissiveIntensity = on && (this.indicator === 'right' || this.indicator === 'hazard') ? 6 : 0.02;
    this.reverseMat.emissiveIntensity = this.reverse ? 5 : 0;
    this.headLens.emissiveIntensity = this.lights ? 9 : 0.3 + night;
    const op = (s: THREE.Sprite, v: number) => { (s.material as THREE.SpriteMaterial).opacity = v; };
    for (const g of this.glows.head) op(g, this.lights ? 0.35 + night * 0.6 : 0);
    for (const g of this.glows.tail) op(g, braking ? 0.5 + night * 0.4 : this.lights ? 0.15 + night * 0.4 : 0);
    for (const g of this.glows.left) op(g, on && (this.indicator === 'left' || this.indicator === 'hazard') ? 0.55 + night * 0.4 : 0);
    for (const g of this.glows.right) op(g, on && (this.indicator === 'right' || this.indicator === 'hazard') ? 0.55 + night * 0.4 : 0);
    for (const beam of this.beams) {
      beam.intensity = this.lights === 0 ? 0 : this.lights === 1 ? 90 : 210;
      beam.distance = this.lights === 2 ? 260 : 140;
      beam.angle = this.lights === 2 ? 0.34 : 0.45;
      beam.target.position.y = this.lights === 2 ? 0.8 : 0;
    }
  }

  /** Hitches a trailer body for the job's cargo (or the empty box trailer). */
  setTrailer(kind: TrailerKind, cargo: string | null): void {
    if (this.body) {
      this.trailer.remove(this.body);
      this.body.traverse((o: THREE.Object3D) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    }
    this.trailerKind = kind;
    this.body = buildTrailerBody(kind, cargo ?? 'City deliveries');
    this.trailer.add(this.body);
    this.doorTex.paint((ctx, w, h) => {
      ctx.fillStyle = '#f6f6f3';
      ctx.fillRect(0, 0, w, h);
      drawLogistmateWordmark(ctx, 16, h * 0.7, 60);
    });
  }

  /** Shows the dashboard and steering wheel (cab camera only). */
  /**
   * Cab view on or off. From inside, the dark tinted glass that looks right from outside would
   * hide the road, so the windows switch to clear glass with a faint tint and reflection.
   */
  setInterior(visible: boolean): void {
    if (this.interior.visible === visible) return;
    this.interior.visible = visible;
    for (const m of this.cabGlass) m.material = visible ? CLEAR_GLASS : MAT.glass;
  }

  private buildInterior(): void {
    const g = this.interior;
    const dash = new PartBuilder()
      .box(2.3, 0.5, 0.7, standard(0x2a2c30, 0.8), { y: 2.3, z: -2.55 }, 0.08)
      .box(2.3, 0.08, 0.5, standard(0x1d1f22, 0.7), { y: 2.57, z: -2.68 }, 0.03)
      .box(0.08, 1.15, 0.12, standard(0x2a2c30, 0.8), { x: -1.18, y: 2.92, z: -2.79, rx: 0.42 })
      .box(0.08, 1.15, 0.12, standard(0x2a2c30, 0.8), { x: 1.18, y: 2.92, z: -2.79, rx: 0.42 })
      .box(0.1, 1.15, 0.08, standard(0x2a2c30, 0.8), { y: 2.92, z: -2.78, rx: 0.42 })
      .box(2.36, 0.1, 1.2, standard(0x3a3d42, 0.8), { y: 3.4, z: -2.0 })
      .build(false, false);
    g.add(dash);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.31), new THREE.MeshBasicMaterial({ map: this.gauges.texture }));
    panel.position.set(-0.6, 2.62, -2.36);
    panel.rotation.x = -0.45;
    g.add(panel);
    // Steering wheel on its column, tilted towards the driver.
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.025, 10, 32), standard(0x18191b, 0.6));
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 16).rotateX(Math.PI / 2), standard(0x18191b, 0.6));
    this.wheel.add(rim, hub);
    for (const a of [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.02), standard(0x18191b, 0.6));
      spoke.position.set(Math.cos(a) * 0.11, Math.sin(a) * 0.11, 0);
      spoke.rotation.z = a;
      this.wheel.add(spoke);
    }
    const mount = new THREE.Group();
    mount.position.set(-0.6, 2.62, -2.12);
    mount.rotation.x = -0.55;
    mount.add(this.wheel);
    g.add(mount);
    g.visible = false;
    this.cab.add(g);
  }

  /** Speedometer and tachometer on the dashboard. */
  private drawGauges(): void {
    const kmh = this.kmh, rpm = this.rpm;
    this.gauges.paint((ctx, w, h) => {
      ctx.fillStyle = '#0c0e10'; ctx.fillRect(0, 0, w, h);
      const dial = (cx: number, value: number, max: number, label: string, ticks: number) => {
        const r = 100, cy = 130;
        ctx.strokeStyle = '#3a3f45'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(cx, cy, r, 0.75 * Math.PI, 2.25 * Math.PI); ctx.stroke();
        ctx.strokeStyle = '#e8e8e8'; ctx.lineWidth = 3;
        for (let i = 0; i <= ticks; i++) {
          const a = 0.75 * Math.PI + (i / ticks) * 1.5 * Math.PI;
          ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * (r - 14), cy + Math.sin(a) * (r - 14)); ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); ctx.stroke();
        }
        const a = 0.75 * Math.PI + Math.min(1, value / max) * 1.5 * Math.PI;
        ctx.strokeStyle = '#f26b1d'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * (r - 18), cy + Math.sin(a) * (r - 18)); ctx.stroke();
        ctx.fillStyle = '#e8e8e8'; ctx.font = FONT(800, 30); ctx.textAlign = 'center'; ctx.fillText(label, cx, cy + 62);
      };
      dial(128, kmh, 125, `${Math.round(kmh)} km/h`, 12);
      dial(384, rpm, 2500, `${Math.round(rpm / 10) * 10} rpm`, 10);
    });
  }
}
