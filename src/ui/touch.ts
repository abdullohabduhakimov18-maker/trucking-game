import { clamp } from '../core/math';
import type { Input } from './input';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

/** Turning the on-screen wheel this far (degrees) gives full lock; it is drawn turning the same amount. */
const WHEEL_LOCK = 200;
/** How fast the wheel spins back to centre when let go, lock per second (like a truck's self-centring). */
const RETURN_RATE = 2.2;
/** Phone tilt giving full lock, degrees. */
const TILT_FULL = 28;

interface Action { id: string; label: string; key?: string; title: string; hold?: 'horn' | 'refuel' }

const ACTIONS: Action[] = [
  { id: 'left', label: '◀', key: 'KeyQ', title: 'Left signal' },
  { id: 'hazard', label: '⚠', key: 'KeyX', title: 'Hazards' },
  { id: 'right', label: '▶', key: 'KeyE', title: 'Right signal' },
  { id: 'park', label: 'P', key: 'Space', title: 'Parking brake' },
  { id: 'eb', label: 'EB', key: 'KeyB', title: 'Engine brake' },
  { id: 'lights', label: '💡', key: 'KeyL', title: 'Headlights' },
  { id: 'horn', label: '📯', title: 'Horn', hold: 'horn' },
  { id: 'fuel', label: '⛽', title: 'Hold at a pump to refuel', hold: 'refuel' },
  { id: 'cam', label: '🎥', key: 'KeyC', title: 'Camera' },
  { id: 'recover', label: '↺', key: 'KeyR', title: 'Recover onto the road' },
  { id: 'switch', label: '📋', key: 'KeyJ', title: 'Choose another load' },
  { id: 'cruise', label: '⏩', key: 'KeyK', title: 'Cruise, speed limit, autopilot' },
  { id: 'engine', label: '🔇', key: 'KeyN', title: 'Engine sound on or off' },
  { id: 'pause', label: 'II', key: 'KeyP', title: 'Pause' },
];

/**
 * Phone and tablet controls: a steering wheel you drag (or steer by tilting the phone),
 * gas and brake pedals, and a row of buttons for everything on the keyboard.
 */
export class TouchControls {
  readonly root = el('div', 'touch-controls');
  private readonly wheel = el('div', 'twheel');
  private readonly wheelRim = el('div', 'rim');
  private readonly tiltBtn = el('button', 'tilt', 'Tilt: off');
  private readonly buttons = new Map<string, HTMLElement>();
  private dragId: number | null = null;
  /** Finger angle around the wheel centre at the last move, radians. */
  private lastAngle: number | null = null;
  private dragSteer = 0;
  private lastTime = performance.now();
  private tilt = false;
  private tiltSteer = 0;
  private unlocked = false;

  constructor(private readonly input: Input, private readonly press: (code: string) => void, onFirstTouch: () => void) {
    // Steering wheel.
    this.wheelRim.append(el('i', 'spoke a'), el('i', 'spoke b'), el('i', 'spoke c'), el('i', 'hub'));
    this.wheel.append(this.wheelRim);
    const zone = el('div', 'steerzone');
    zone.append(this.wheel, this.tiltBtn);
    // Grab the wheel anywhere and turn it round its centre, as you would a real one. Dragging
    // sideways also works: the angle is measured from the wheel's centre, which sits low and left.
    const angleOf = (e: PointerEvent) => {
      const r = this.wheel.getBoundingClientRect();
      return Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2)));
    };
    zone.addEventListener('pointerdown', (e) => {
      if (e.target === this.tiltBtn || this.dragId !== null) return;
      e.preventDefault();
      this.dragId = e.pointerId;
      this.lastAngle = this.offHub(e) ? angleOf(e) : null;
      try { zone.setPointerCapture(e.pointerId); } catch { /* fine without capture */ }
      onFirstTouch();
      this.apply();
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.dragId) return;
      // Near the hub the angle jumps about: only measure the turn once the finger is clear of it.
      if (!this.offHub(e)) { this.lastAngle = null; return; }
      const a = angleOf(e);
      if (this.lastAngle !== null) {
        let delta = a - this.lastAngle;
        if (delta > Math.PI) delta -= Math.PI * 2;
        if (delta < -Math.PI) delta += Math.PI * 2;
        this.dragSteer = clamp(this.dragSteer + (delta * 180) / Math.PI / WHEEL_LOCK, -1, 1);
      }
      this.lastAngle = a;
      this.apply();
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== this.dragId) return;
      this.dragId = null;
      this.apply();
    };
    zone.addEventListener('pointerup', release);
    zone.addEventListener('pointercancel', release);
    this.tiltBtn.addEventListener('click', () => void this.toggleTilt());

    // Pedals.
    const brake = el('div', 'pedal brake', 'BRAKE');
    const gas = el('div', 'pedal gas', 'GAS');
    input.bindTouchButton(brake, 'brake', onFirstTouch);
    input.bindTouchButton(gas, 'throttle', onFirstTouch);
    const pedals = el('div', 'pedals');
    pedals.append(brake, gas);

    // Buttons.
    const bar = el('div', 'tbar');
    for (const a of ACTIONS) {
      const b = el('div', `tbtn ${a.id}`, a.label);
      b.title = a.title;
      b.setAttribute('aria-label', a.title);
      if (a.hold) input.bindTouchButton(b, a.hold, onFirstTouch);
      else b.addEventListener('pointerdown', (e) => { e.preventDefault(); onFirstTouch(); this.press(a.key!); });
      this.buttons.set(a.id, b);
      bar.append(b);
    }

    this.root.append(zone, pedals, bar);
    const tick = () => {
      requestAnimationFrame(tick);
      const now = performance.now();
      const dt = Math.min(0.1, (now - this.lastTime) / 1000);
      this.lastTime = now;
      if (this.dragId === null && !this.tilt && this.dragSteer !== 0) {
        const step = RETURN_RATE * dt;
        this.dragSteer = Math.abs(this.dragSteer) <= step ? 0 : this.dragSteer - Math.sign(this.dragSteer) * step;
        this.apply();
      }
    };
    requestAnimationFrame(tick);
    // The first touch goes full screen and holds landscape where the browser allows it.
    addEventListener('pointerdown', () => this.immersive(), { once: true });
    // No pinch zoom or double-tap zoom while playing.
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('dblclick', (e) => e.preventDefault());
  }

  private offHub(e: PointerEvent): boolean {
    const r = this.wheel.getBoundingClientRect();
    return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) > r.width * 0.15;
  }

  private immersive(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    const doc = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    try {
      const p = doc.requestFullscreen?.({ navigationUI: 'hide' }) ?? doc.webkitRequestFullscreen?.();
      void Promise.resolve(p).then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape')).catch(() => undefined);
    } catch { /* not allowed here: play in the page */ }
  }

  private async toggleTilt(): Promise<void> {
    if (!this.tilt) {
      const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      try {
        if (DOE.requestPermission && (await DOE.requestPermission()) !== 'granted') { this.tiltBtn.textContent = 'Tilt: blocked'; return; }
      } catch { this.tiltBtn.textContent = 'Tilt: blocked'; return; }
      addEventListener('deviceorientation', this.onTilt);
      this.tilt = true;
    } else {
      removeEventListener('deviceorientation', this.onTilt);
      this.tilt = false;
      this.tiltSteer = 0;
    }
    this.tiltBtn.textContent = this.tilt ? 'Tilt: on' : 'Tilt: off';
    this.tiltBtn.classList.toggle('on', this.tilt);
    this.apply();
  }

  /** Holding the phone sideways like a wheel: rolling it steers. */
  private readonly onTilt = (e: DeviceOrientationEvent): void => {
    const angle = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 90) as number;
    const roll = angle === 90 ? (e.beta ?? 0) : angle === 270 || angle === -90 ? -(e.beta ?? 0) : (e.gamma ?? 0);
    const dead = Math.abs(roll) < 2.5 ? 0 : roll - Math.sign(roll) * 2.5;
    this.tiltSteer = clamp(dead / TILT_FULL, -1, 1);
    this.apply();
  };

  private apply(): void {
    const steer = this.tilt && this.dragId === null ? this.tiltSteer : this.dragSteer;
    this.input.setSteer(this.dragId !== null || this.tilt || this.dragSteer !== 0 ? steer : null);
    this.wheelRim.style.transform = `rotate(${steer * WHEEL_LOCK}deg)`;
    this.wheel.classList.toggle('on', this.dragId !== null);
  }

  /** Lights up the buttons whose function is switched on. */
  sync(state: { left: boolean; right: boolean; hazard: boolean; park: boolean; eb: boolean; lights: number; cruise?: boolean; engineMuted?: boolean }): void {
    const set = (id: string, on: boolean) => this.buttons.get(id)?.classList.toggle('on', on);
    set('left', state.left); set('right', state.right); set('hazard', state.hazard);
    set('park', state.park); set('eb', state.eb); set('lights', state.lights > 0); set('cruise', !!state.cruise); set('engine', !!state.engineMuted);
  }
}
