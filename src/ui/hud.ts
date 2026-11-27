import type { Job, JobOffer } from '../core/jobs';
import { clamp, formatClock, formatKm, formatMoney } from '../core/math';
import { KEY_HELP } from './input';

type Child = Node | string;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

const kbd = (key: string) => el('kbd', '', key);

class Meter {
  readonly root: HTMLElement;
  private readonly fill: HTMLElement;
  constructor(id: string) {
    this.fill = el('i');
    this.root = el('div', 'bar', this.fill);
    this.root.id = id;
  }
  set(percent: number, warn = false): void {
    this.fill.style.width = `${clamp(percent, 0, 100)}%`;
    this.fill.classList.toggle('warn', warn);
  }
}

export interface TouchButtons { left: HTMLElement; right: HTMLElement; brake: HTMLElement; throttle: HTMLElement }

export interface DashReadout {
  kmh: number; limit: number; gear: string; automatic: boolean; rpm: number; fuel: number; air: number; damage: number; money: number;
  indicatorLeft: boolean; indicatorRight: boolean; parkingBrake: boolean; engineBrake: boolean; lights: number;
}

export type GpsArrow = 'left' | 'right' | 'straight' | 'uturn' | 'dock' | 'arrive';

const ARROWS: Record<GpsArrow, string> = { left: '↰', right: '↱', straight: '↑', uturn: '↶', dock: '⇩', arrive: '◎' };

/** Builds and updates every piece of on-screen UI. */
export class Hud {
  readonly touch: TouchButtons;
  readonly minimap: HTMLCanvasElement = el('canvas', 'minimap');
  private readonly jobSign = el('div', 'sign job hidden');
  private readonly jobDest = el('span');
  private readonly jobKm = el('span');
  private readonly jobCargo = el('span');
  private readonly jobClock = el('b');
  private readonly gps = el('div', 'gps hidden');
  private readonly gpsArrow = el('div', 'arrow');
  private readonly gpsText = el('div', 'text');
  private readonly gpsDist = el('div', 'dist');
  private readonly cash = el('div', 'sign cash');
  private readonly status = el('div', 'status');
  private readonly statusClock = el('b');
  private readonly statusWeather = el('span');
  private readonly statusDrive = el('span');
  private readonly toastEl = el('div', 'toast');
  private readonly promptEl = el('div', 'prompt');
  private readonly speed = el('b');
  private readonly limit = el('div', 'limit');
  private readonly gear = el('span');
  private readonly gearMode = el('small');
  private readonly rpm = new Meter('rpm');
  private readonly fuel = new Meter('fuel');
  private readonly air = new Meter('air');
  private readonly damage = new Meter('dmg');
  private readonly icons = {
    left: el('span', 'ico ind', '◀'), park: el('span', 'ico park', 'P'), eb: el('span', 'ico eb', 'EB'),
    lights: el('span', 'ico lights', '◐'), right: el('span', 'ico ind', '▶'),
  };
  private readonly mirrors = [el('div', 'mirror left'), el('div', 'mirror right')];
  private readonly vignette = el('div', 'vignette');
  private readonly fadeEl = el('div', 'fade');
  private readonly helpCard: HTMLElement;
  private readonly menu: HTMLElement;
  private readonly offerGrid = el('div', 'jobs');
  private readonly result: HTMLElement;
  private readonly resultTitle = el('h2');
  private readonly resultRows = el('div');
  private readonly resultButton = el('button', 'btn', 'Find next job');
  private readonly pauseLayer: HTMLElement;
  private toastTimer = 0;
  private promptText = '';

  constructor(root: HTMLElement, isTouch: boolean, onResume: () => void) {
    if (isTouch) document.body.classList.add('touch');

    this.jobSign.append(el('div', 'to', this.jobDest, this.jobKm), el('div', 'sub', this.jobCargo, this.jobClock));
    this.gps.append(this.gpsArrow, el('div', 'body', this.gpsText, this.gpsDist));
    this.status.append(this.statusClock, this.statusWeather, this.statusDrive);

    const dash = el('div', 'dash',
      el('div', 'spd', this.speed, el('span', '', 'km/h')),
      this.limit,
      el('div', 'gear', this.gear, this.gearMode),
      el('div', 'gauges',
        el('span', '', 'RPM'), this.rpm.root, el('span', '', 'Fuel'), this.fuel.root,
        el('span', '', 'Air'), this.air.root, el('span', '', 'Damage'), this.damage.root),
      el('div', 'icons', this.icons.left, this.icons.park, this.icons.eb, this.icons.lights, this.icons.right));

    const help = el('div', 'help', 'Press ', kbd('F1'), ' for controls');
    this.helpCard = el('div', 'overlay hidden', el('div', 'sign res keycard',
      el('h2', '', 'Controls'),
      ...KEY_HELP.map(([k, v]) => el('div', 'row', el('span', '', v), el('b', '', k))),
      el('p', 'small', 'Press F1 or Esc to close')));

    const touchBtn = (label: string, side: string) => el('div', `tb ${side}`, label);
    this.touch = { left: touchBtn('◀', 'l1'), right: touchBtn('▶', 'l2'), brake: touchBtn('BRAKE', 'r2'), throttle: touchBtn('GAS', 'r1') };
    const touchLayer = el('div', 'touch-controls', this.touch.left, this.touch.right, this.touch.brake, this.touch.throttle);

    this.menu = el('div', 'overlay', el('div', 'panel',
      el('h1', '', 'Long Haul'),
      el('p', 'lead', 'Haul freight down Highway 9, turn off at the right junction and reverse your trailer onto the loading dock. Obey the lights and limits, watch fuel, air and driving hours, and rest when you are tired.'),
      this.offerGrid,
      el('div', 'keys', 'Press ', kbd('1'), '–', kbd('3'), ' to take a job · ', kbd('F1'), ' for all controls')));

    this.result = el('div', 'overlay hidden', el('div', 'sign res', this.resultTitle, this.resultRows, el('div', 'actions', this.resultButton)));

    const resume = el('button', 'btn', 'Resume');
    resume.addEventListener('click', onResume);
    this.pauseLayer = el('div', 'overlay hidden', el('div', 'sign res centred', el('h2', '', 'Paused'), el('p', '', 'The road will wait.'), resume));

    root.append(this.vignette, ...this.mirrors, this.jobSign, this.gps, this.cash, this.status, this.toastEl, this.promptEl,
      dash, this.minimap, help, touchLayer, this.fadeEl, this.menu, this.result, this.pauseLayer, this.helpCard);
  }

  showOffers(offers: readonly JobOffer[], onPick: (index: number) => void): void {
    this.offerGrid.replaceChildren(...offers.map((o, i) => {
      const row = (label: string, value: string) => el('div', 'row', el('span', '', label), el('b', '', value));
      const card = el('button', 'sign',
        el('span', 'k', String(i + 1)),
        el('div', 'tier', o.tier),
        el('div', 'd', o.destination),
        row(o.cargo, `${o.tonnes} t`),
        row('Route', `Jct ${o.junction + 1}, ${o.side === 0 ? 'right' : 'left'}`),
        row('Distance', `${o.km} km`),
        row('Deliver within', formatClock(o.deadline / 60) + ' h'),
        row('Pays', formatMoney(o.pay)));
      card.addEventListener('click', () => onPick(i));
      return card;
    }));
    this.result.classList.add('hidden');
    this.menu.classList.remove('hidden');
  }

  hideMenus(): void {
    this.menu.classList.add('hidden');
    this.result.classList.add('hidden');
  }

  showResult(title: string, rows: ReadonlyArray<readonly [string, string]>, onNext: () => void): void {
    this.resultTitle.textContent = title;
    this.resultRows.replaceChildren(...rows.map(([k, v], i) =>
      el('div', i === rows.length - 1 ? 'row tot' : 'row', el('span', '', k), el('b', '', v))));
    this.resultButton.onclick = onNext;
    this.result.classList.remove('hidden');
    this.resultButton.focus();
  }

  setPaused(paused: boolean): void { this.pauseLayer.classList.toggle('hidden', !paused); }

  toggleHelp(force?: boolean): boolean {
    const show = force ?? this.helpCard.classList.contains('hidden');
    this.helpCard.classList.toggle('hidden', !show);
    return show;
  }

  setJob(job: Job | null): void {
    this.jobSign.classList.toggle('hidden', !job);
    this.gps.classList.toggle('hidden', !job);
  }

  setMirrors(on: boolean): void { for (const m of this.mirrors) m.classList.toggle('hidden', !on); }

  /** Screen rectangles (CSS pixels, from the bottom-left) where the mirror views are drawn. */
  mirrorRects(): Array<{ x: number; y: number; w: number; h: number }> {
    return this.mirrors.filter((m) => !m.classList.contains('hidden')).map((m) => {
      const r = m.getBoundingClientRect();
      return { x: r.left + 4, y: innerHeight - r.bottom + 4, w: r.width - 8, h: r.height - 8 };
    });
  }

  toast(message: string, seconds = 2.2): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('show');
    this.toastTimer = seconds;
  }

  prompt(text: string): void {
    if (text === this.promptText) return;
    this.promptText = text;
    this.promptEl.textContent = text;
    this.promptEl.classList.toggle('show', !!text);
  }

  setGps(arrow: GpsArrow, text: string, distance: string): void {
    this.gpsArrow.textContent = ARROWS[arrow];
    this.gpsText.textContent = text;
    this.gpsDist.textContent = distance;
  }

  setStatus(clock: string, weather: string, drive: string, driveWarn: boolean): void {
    this.statusClock.textContent = clock;
    this.statusWeather.textContent = weather;
    this.statusDrive.textContent = drive;
    this.statusDrive.classList.toggle('warn', driveWarn);
  }

  /** 0 alert, 1 falling asleep. */
  setFatigue(level: number, blink: number): void {
    this.vignette.style.opacity = String(clamp(level * 0.55 + blink, 0, 0.97));
  }

  fade(text: string | null): void {
    this.fadeEl.textContent = text ?? '';
    this.fadeEl.classList.toggle('show', text !== null);
  }

  tick(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
    }
  }

  update(d: DashReadout, job: Job | null, kmLeft: number): void {
    this.speed.textContent = String(Math.round(d.kmh));
    this.speed.classList.toggle('over', d.kmh > d.limit + 4);
    this.limit.textContent = String(d.limit);
    this.gear.textContent = d.gear;
    this.gearMode.textContent = d.automatic ? 'auto' : 'manual';
    this.rpm.set(((d.rpm - 500) / 1700) * 100, d.rpm > 1950);
    this.fuel.set(d.fuel, d.fuel < 15);
    this.air.set((d.air / 8.5) * 100, d.air < 5.5);
    this.damage.set(d.damage);
    this.icons.left.classList.toggle('on', d.indicatorLeft);
    this.icons.right.classList.toggle('on', d.indicatorRight);
    this.icons.park.classList.toggle('on', d.parkingBrake);
    this.icons.eb.classList.toggle('on', d.engineBrake);
    this.icons.lights.classList.toggle('on', d.lights > 0);
    this.icons.lights.classList.toggle('high', d.lights > 1);
    this.cash.textContent = formatMoney(d.money);
    if (job) {
      const remaining = job.deadline - job.elapsed;
      this.jobDest.textContent = job.destination;
      this.jobKm.textContent = `${formatKm(Math.max(0, kmLeft))} km`;
      this.jobCargo.textContent = `${job.cargo} · ${job.tonnes} t · dock ${job.dock}`;
      this.jobClock.textContent = remaining >= 0 ? `${formatClock(remaining / 60)} h left` : `Late ${formatClock(-remaining / 60)} h`;
      this.jobClock.classList.toggle('late', remaining < 0);
    }
  }
}
