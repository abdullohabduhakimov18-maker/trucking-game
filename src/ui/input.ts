export interface Controls {
  throttle: boolean;
  /** Service brake (and the reverse "gas" once reverse is engaged). */
  brake: boolean;
  left: boolean;
  right: boolean;
  horn: boolean;
  /** Held at a pump to fill the tanks. */
  refuel: boolean;
  /** Analogue steering from a touch wheel or phone tilt, -1 (left) to 1 (right), when in use. */
  steer?: number;
}

type Bound = Exclude<keyof Controls, 'steer'>;

const BINDINGS: Record<Bound, readonly string[]> = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  horn: ['KeyH'],
  refuel: ['KeyF'],
};

/** Keys whose browser default (scrolling, focus moves) must not fire while driving. */
const CAPTURED = new Set([...Object.values(BINDINGS).flat(), 'Space', 'Tab', 'ShiftLeft', 'ShiftRight']);

type TouchControl = 'throttle' | 'brake' | 'left' | 'right' | 'horn' | 'refuel';

/** Keyboard (W A S D or arrows) plus on-screen touch buttons. */
export class Input {
  private readonly held = new Set<string>();
  private readonly touch = new Set<TouchControl>();
  private readonly pressHandlers: Array<(code: string) => void> = [];
  private analogSteer: number | null = null;
  readonly isTouchDevice = matchMedia('(pointer: coarse)').matches;

  constructor() {
    addEventListener('keydown', (e) => {
      if (CAPTURED.has(e.code)) e.preventDefault();
      this.held.add(e.code);
      if (!e.repeat) for (const h of this.pressHandlers) h(e.code);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => { this.held.clear(); this.touch.clear(); });
  }

  /** Called once per key press (not on auto-repeat). */
  onPress(handler: (code: string) => void): void { this.pressHandlers.push(handler); }

  bindTouchButton(el: HTMLElement, control: TouchControl, onFirstTouch: () => void): void {
    const down = (e: PointerEvent) => { e.preventDefault(); this.touch.add(control); el.classList.add('on'); onFirstTouch(); };
    const up = (e: PointerEvent) => { e.preventDefault(); this.touch.delete(control); el.classList.remove('on'); };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
  }

  setSteer(value: number | null): void { this.analogSteer = value; }

  /** Runs the same actions as a key press (used by on-screen buttons). */
  press(code: string): void { for (const h of this.pressHandlers) h(code); }

  read(): Controls {
    const any = (k: Bound) => BINDINGS[k].some((code) => this.held.has(code));
    return {
      throttle: any('throttle') || this.touch.has('throttle'),
      brake: any('brake') || this.touch.has('brake'),
      left: any('left') || this.touch.has('left'),
      right: any('right') || this.touch.has('right'),
      horn: any('horn') || this.touch.has('horn'),
      refuel: any('refuel') || this.touch.has('refuel'),
      steer: this.analogSteer ?? undefined,
    };
  }
}

/** Every key the game uses, for the help card. */
export const KEY_HELP: ReadonlyArray<readonly [string, string]> = [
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
  ['H', 'Horn'],
  ['F', 'Hold at a truck-stop pump to refuel'],
  ['R', 'Recover the truck onto the road'],
  ['J', 'Choose another load (press twice)'],
  ['N', 'Engine sound on or off'],
  ['K', 'Driving assist: cruise → follow speed limit → autopilot (highways) → off'],
  ['M', 'Sound on / off'],
  ['− / =', 'Volume down / up'],
  ['P', 'Pause'],
];
