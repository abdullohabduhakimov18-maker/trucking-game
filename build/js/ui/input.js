const BINDINGS = {
    throttle: ['KeyW', 'ArrowUp'],
    brake: ['KeyS', 'ArrowDown'],
    left: ['KeyA', 'ArrowLeft'],
    right: ['KeyD', 'ArrowRight'],
    horn: ['KeyH'],
};
/** Keys whose browser default (scrolling, focus moves) must not fire while driving. */
const CAPTURED = new Set([...Object.values(BINDINGS).flat(), 'Space', 'Tab', 'ShiftLeft', 'ShiftRight']);
/** Keyboard (W A S D or arrows) plus on-screen touch buttons. */
export class Input {
    constructor() {
        this.held = new Set();
        this.touch = new Set();
        this.pressHandlers = [];
        this.isTouchDevice = matchMedia('(pointer: coarse)').matches;
        addEventListener('keydown', (e) => {
            if (CAPTURED.has(e.code))
                e.preventDefault();
            this.held.add(e.code);
            if (!e.repeat)
                for (const h of this.pressHandlers)
                    h(e.code);
        });
        addEventListener('keyup', (e) => this.held.delete(e.code));
        addEventListener('blur', () => { this.held.clear(); this.touch.clear(); });
    }
    /** Called once per key press (not on auto-repeat). */
    onPress(handler) { this.pressHandlers.push(handler); }
    bindTouchButton(el, control, onFirstTouch) {
        const down = (e) => { e.preventDefault(); this.touch.add(control); el.classList.add('on'); onFirstTouch(); };
        const up = (e) => { e.preventDefault(); this.touch.delete(control); el.classList.remove('on'); };
        el.addEventListener('pointerdown', down);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
        el.addEventListener('pointerleave', up);
    }
    read() {
        const any = (k) => BINDINGS[k].some((code) => this.held.has(code));
        return {
            throttle: any('throttle') || this.touch.has('throttle'),
            brake: any('brake') || this.touch.has('brake'),
            left: any('left') || this.touch.has('left'),
            right: any('right') || this.touch.has('right'),
            horn: any('horn'),
        };
    }
}
/** Every key the game uses, for the help card. */
export const KEY_HELP = [
    ['W / S', 'Gas / brake (hold S when stopped to reverse)'],
    ['A / D', 'Steer'],
    ['Q / E', 'Left / right indicator'],
    ['X', 'Hazard lights'],
    ['Space', 'Parking brake on / off'],
    ['B', 'Engine brake on / off'],
    ['G', 'Automatic / manual gearbox'],
    ['Shift / Z', 'Shift up / down (manual)'],
    ['L', 'Headlights: off, dipped, main beam'],
    ['V', 'Mirrors on / off'],
    ['C', 'Camera: chase, cab, high'],
    ['F', 'Rest at a truck stop or depot'],
    ['Enter', 'Drop the trailer in the depot yard'],
    ['H', 'Horn'],
    ['R', 'Recover onto the road / call a tow'],
    ['M', 'Sound on / off'],
    ['P', 'Pause'],
];
