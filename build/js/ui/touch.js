import { clamp } from '../core/math.js';
const el = (tag, cls = '', text = '') => {
    const e = document.createElement(tag);
    if (cls)
        e.className = cls;
    if (text)
        e.textContent = text;
    return e;
};
/** How far the wheel turns at full lock, degrees, and the drag distance that gives full lock, px. */
const WHEEL_LOCK = 270;
const DRAG_FULL = 95;
/** Phone tilt giving full lock, degrees. */
const TILT_FULL = 28;
const ACTIONS = [
    { id: 'left', label: '◀', key: 'KeyQ', title: 'Left signal' },
    { id: 'hazard', label: '⚠', key: 'KeyX', title: 'Hazards' },
    { id: 'right', label: '▶', key: 'KeyE', title: 'Right signal' },
    { id: 'park', label: 'P', key: 'Space', title: 'Parking brake' },
    { id: 'eb', label: 'EB', key: 'KeyB', title: 'Engine brake' },
    { id: 'lights', label: '💡', key: 'KeyL', title: 'Headlights' },
    { id: 'horn', label: '📯', title: 'Horn', hold: 'horn' },
    { id: 'cam', label: '🎥', key: 'KeyC', title: 'Camera' },
    { id: 'recover', label: '↺', key: 'KeyR', title: 'Recover onto the road' },
    { id: 'pause', label: 'II', key: 'KeyP', title: 'Pause' },
];
/**
 * Phone and tablet controls: a steering wheel you drag (or steer by tilting the phone),
 * gas and brake pedals, and a row of buttons for everything on the keyboard.
 */
export class TouchControls {
    constructor(input, press, onFirstTouch) {
        this.input = input;
        this.press = press;
        this.root = el('div', 'touch-controls');
        this.wheel = el('div', 'twheel');
        this.wheelRim = el('div', 'rim');
        this.tiltBtn = el('button', 'tilt', 'Tilt: off');
        this.buttons = new Map();
        this.dragId = null;
        this.dragX = 0;
        this.dragSteer = 0;
        this.tilt = false;
        this.tiltSteer = 0;
        this.unlocked = false;
        /** Holding the phone sideways like a wheel: rolling it steers. */
        this.onTilt = (e) => {
            const angle = (screen.orientation?.angle ?? window.orientation ?? 90);
            const roll = angle === 90 ? (e.beta ?? 0) : angle === 270 || angle === -90 ? -(e.beta ?? 0) : (e.gamma ?? 0);
            const dead = Math.abs(roll) < 2.5 ? 0 : roll - Math.sign(roll) * 2.5;
            this.tiltSteer = clamp(dead / TILT_FULL, -1, 1);
            this.apply();
        };
        // Steering wheel.
        this.wheelRim.append(el('i', 'spoke a'), el('i', 'spoke b'), el('i', 'spoke c'), el('i', 'hub'));
        this.wheel.append(this.wheelRim);
        const zone = el('div', 'steerzone');
        zone.append(this.wheel, this.tiltBtn);
        zone.addEventListener('pointerdown', (e) => {
            if (e.target === this.tiltBtn || this.dragId !== null)
                return;
            e.preventDefault();
            this.dragId = e.pointerId;
            this.dragX = e.clientX - this.dragSteer * DRAG_FULL;
            zone.setPointerCapture(e.pointerId);
            onFirstTouch();
        });
        zone.addEventListener('pointermove', (e) => {
            if (e.pointerId !== this.dragId)
                return;
            this.dragSteer = clamp((e.clientX - this.dragX) / DRAG_FULL, -1, 1);
            this.apply();
        });
        const release = (e) => {
            if (e.pointerId !== this.dragId)
                return;
            this.dragId = null;
            this.dragSteer = 0;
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
            if (a.hold)
                input.bindTouchButton(b, a.hold, onFirstTouch);
            else
                b.addEventListener('pointerdown', (e) => { e.preventDefault(); onFirstTouch(); this.press(a.key); });
            this.buttons.set(a.id, b);
            bar.append(b);
        }
        this.root.append(zone, pedals, bar);
        // The first touch goes full screen and holds landscape where the browser allows it.
        addEventListener('pointerdown', () => this.immersive(), { once: true });
        // No pinch zoom or double-tap zoom while playing.
        document.addEventListener('gesturestart', (e) => e.preventDefault());
        document.addEventListener('dblclick', (e) => e.preventDefault());
    }
    immersive() {
        if (this.unlocked)
            return;
        this.unlocked = true;
        const doc = document.documentElement;
        try {
            const p = doc.requestFullscreen?.({ navigationUI: 'hide' }) ?? doc.webkitRequestFullscreen?.();
            void Promise.resolve(p).then(() => screen.orientation.lock?.('landscape')).catch(() => undefined);
        }
        catch { /* not allowed here: play in the page */ }
    }
    async toggleTilt() {
        if (!this.tilt) {
            const DOE = DeviceOrientationEvent;
            try {
                if (DOE.requestPermission && (await DOE.requestPermission()) !== 'granted') {
                    this.tiltBtn.textContent = 'Tilt: blocked';
                    return;
                }
            }
            catch {
                this.tiltBtn.textContent = 'Tilt: blocked';
                return;
            }
            addEventListener('deviceorientation', this.onTilt);
            this.tilt = true;
        }
        else {
            removeEventListener('deviceorientation', this.onTilt);
            this.tilt = false;
            this.tiltSteer = 0;
        }
        this.tiltBtn.textContent = this.tilt ? 'Tilt: on' : 'Tilt: off';
        this.tiltBtn.classList.toggle('on', this.tilt);
        this.apply();
    }
    apply() {
        const steer = this.dragId !== null ? this.dragSteer : this.tilt ? this.tiltSteer : 0;
        this.input.setSteer(this.dragId !== null || this.tilt ? steer : null);
        this.wheelRim.style.transform = `rotate(${steer * WHEEL_LOCK}deg)`;
        this.wheel.classList.toggle('on', this.dragId !== null);
    }
    /** Lights up the buttons whose function is switched on. */
    sync(state) {
        const set = (id, on) => this.buttons.get(id)?.classList.toggle('on', on);
        set('left', state.left);
        set('right', state.right);
        set('hazard', state.hazard);
        set('park', state.park);
        set('eb', state.eb);
        set('lights', state.lights > 0);
    }
}
