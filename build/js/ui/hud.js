import { clamp, formatClock, formatKm, formatMoney } from '../core/math.js';
import { KEY_HELP } from './input.js';
function el(tag, className = '', ...children) {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    node.append(...children);
    return node;
}
const kbd = (key) => el('kbd', '', key);
class Meter {
    constructor(id) {
        this.fill = el('i');
        this.root = el('div', 'bar', this.fill);
        this.root.id = id;
    }
    set(percent, warn = false) {
        this.fill.style.width = `${clamp(percent, 0, 100)}%`;
        this.fill.classList.toggle('warn', warn);
    }
}
const ARROWS = { left: '↰', right: '↱', straight: '↑', uturn: '↶', dock: '⇩', arrive: '◎' };
/** Builds and updates every piece of on-screen UI. */
export class Hud {
    constructor(root, isTouch, onResume) {
        this.minimap = el('canvas', 'minimap');
        this.jobSign = el('div', 'sign job hidden');
        this.jobDest = el('span');
        this.jobKm = el('span');
        this.jobCargo = el('span');
        this.jobClock = el('b');
        this.gps = el('div', 'gps hidden');
        this.gpsArrow = el('div', 'arrow');
        this.gpsText = el('div', 'text');
        this.gpsDist = el('div', 'dist');
        this.cash = el('div', 'sign cash');
        this.status = el('div', 'status');
        this.statusClock = el('b');
        this.statusWeather = el('span');
        this.statusDrive = el('span');
        this.toastEl = el('div', 'toast');
        this.promptEl = el('div', 'prompt');
        this.speed = el('b');
        this.limit = el('div', 'limit');
        this.gear = el('span');
        this.gearMode = el('small');
        this.rpm = new Meter('rpm');
        this.fuel = new Meter('fuel');
        this.air = new Meter('air');
        this.damage = new Meter('dmg');
        this.icons = {
            left: el('span', 'ico ind', '◀'), park: el('span', 'ico park', 'P'), eb: el('span', 'ico eb', 'EB'),
            lights: el('span', 'ico lights', '◐'), right: el('span', 'ico ind', '▶'),
        };
        this.mirrors = [el('div', 'mirror left'), el('div', 'mirror right')];
        this.vignette = el('div', 'vignette');
        this.fadeEl = el('div', 'fade');
        this.offerGrid = el('div', 'jobs');
        this.resultTitle = el('h2');
        this.resultRows = el('div');
        this.resultButton = el('button', 'btn', 'Find next job');
        this.toastTimer = 0;
        this.promptText = '';
        if (isTouch)
            document.body.classList.add('touch');
        this.jobSign.append(el('div', 'to', this.jobDest, this.jobKm), el('div', 'sub', this.jobCargo, this.jobClock));
        this.gps.append(this.gpsArrow, el('div', 'body', this.gpsText, this.gpsDist));
        this.status.append(this.statusClock, this.statusWeather, this.statusDrive);
        const dash = el('div', 'dash', el('div', 'spd', this.speed, el('span', '', 'km/h')), this.limit, el('div', 'gear', this.gear, this.gearMode), el('div', 'gauges', el('span', '', 'RPM'), this.rpm.root, el('span', '', 'Fuel'), this.fuel.root, el('span', '', 'Air'), this.air.root, el('span', '', 'Damage'), this.damage.root), el('div', 'icons', this.icons.left, this.icons.park, this.icons.eb, this.icons.lights, this.icons.right));
        const help = el('div', 'help', 'Press ', kbd('F1'), ' for controls');
        this.helpCard = el('div', 'overlay hidden', el('div', 'sign res keycard', el('h2', '', 'Controls'), ...KEY_HELP.map(([k, v]) => el('div', 'row', el('span', '', v), el('b', '', k))), el('p', 'small', 'Press F1 or Esc to close')));
        const touchBtn = (label, side) => el('div', `tb ${side}`, label);
        this.touch = { left: touchBtn('◀', 'l1'), right: touchBtn('▶', 'l2'), brake: touchBtn('BRAKE', 'r2'), throttle: touchBtn('GAS', 'r1') };
        const touchLayer = el('div', 'touch-controls', this.touch.left, this.touch.right, this.touch.brake, this.touch.throttle);
        this.menu = el('div', 'overlay', el('div', 'panel', el('h1', '', 'Long Haul'), el('p', 'lead', 'Haul freight down Highway 9, turn off at the right junction and reverse your trailer onto the loading dock. Obey the lights and limits, watch fuel, air and driving hours, and rest when you are tired.'), this.offerGrid, el('div', 'keys', 'Press ', kbd('1'), '–', kbd('3'), ' to take a job · ', kbd('F1'), ' for all controls')));
        this.result = el('div', 'overlay hidden', el('div', 'sign res', this.resultTitle, this.resultRows, el('div', 'actions', this.resultButton)));
        const resume = el('button', 'btn', 'Resume');
        resume.addEventListener('click', onResume);
        this.pauseLayer = el('div', 'overlay hidden', el('div', 'sign res centred', el('h2', '', 'Paused'), el('p', '', 'The road will wait.'), resume));
        root.append(this.vignette, ...this.mirrors, this.jobSign, this.gps, this.cash, this.status, this.toastEl, this.promptEl, dash, this.minimap, help, touchLayer, this.fadeEl, this.menu, this.result, this.pauseLayer, this.helpCard);
    }
    showOffers(offers, onPick) {
        this.offerGrid.replaceChildren(...offers.map((o, i) => {
            const row = (label, value) => el('div', 'row', el('span', '', label), el('b', '', value));
            const card = el('button', 'sign', el('span', 'k', String(i + 1)), el('div', 'tier', o.tier), el('div', 'd', o.destination), row(o.cargo, `${o.tonnes} t`), row('Route', `Jct ${o.junction + 1}, ${o.side === 0 ? 'right' : 'left'}`), row('Distance', `${o.km} km`), row('Deliver within', formatClock(o.deadline / 60) + ' h'), row('Pays', formatMoney(o.pay)));
            card.addEventListener('click', () => onPick(i));
            return card;
        }));
        this.result.classList.add('hidden');
        this.menu.classList.remove('hidden');
    }
    hideMenus() {
        this.menu.classList.add('hidden');
        this.result.classList.add('hidden');
    }
    showResult(title, rows, onNext) {
        this.resultTitle.textContent = title;
        this.resultRows.replaceChildren(...rows.map(([k, v], i) => el('div', i === rows.length - 1 ? 'row tot' : 'row', el('span', '', k), el('b', '', v))));
        this.resultButton.onclick = onNext;
        this.result.classList.remove('hidden');
        this.resultButton.focus();
    }
    setPaused(paused) { this.pauseLayer.classList.toggle('hidden', !paused); }
    toggleHelp(force) {
        const show = force ?? this.helpCard.classList.contains('hidden');
        this.helpCard.classList.toggle('hidden', !show);
        return show;
    }
    setJob(job) {
        this.jobSign.classList.toggle('hidden', !job);
        this.gps.classList.toggle('hidden', !job);
    }
    setMirrors(on) { for (const m of this.mirrors)
        m.classList.toggle('hidden', !on); }
    /** Screen rectangles (CSS pixels, from the bottom-left) where the mirror views are drawn. */
    mirrorRects() {
        return this.mirrors.filter((m) => !m.classList.contains('hidden')).map((m) => {
            const r = m.getBoundingClientRect();
            return { x: r.left + 4, y: innerHeight - r.bottom + 4, w: r.width - 8, h: r.height - 8 };
        });
    }
    toast(message, seconds = 2.2) {
        this.toastEl.textContent = message;
        this.toastEl.classList.add('show');
        this.toastTimer = seconds;
    }
    prompt(text) {
        if (text === this.promptText)
            return;
        this.promptText = text;
        this.promptEl.textContent = text;
        this.promptEl.classList.toggle('show', !!text);
    }
    setGps(arrow, text, distance) {
        this.gpsArrow.textContent = ARROWS[arrow];
        this.gpsText.textContent = text;
        this.gpsDist.textContent = distance;
    }
    setStatus(clock, weather, drive, driveWarn) {
        this.statusClock.textContent = clock;
        this.statusWeather.textContent = weather;
        this.statusDrive.textContent = drive;
        this.statusDrive.classList.toggle('warn', driveWarn);
    }
    /** 0 alert, 1 falling asleep. */
    setFatigue(level, blink) {
        this.vignette.style.opacity = String(clamp(level * 0.55 + blink, 0, 0.97));
    }
    fade(text) {
        this.fadeEl.textContent = text ?? '';
        this.fadeEl.classList.toggle('show', text !== null);
    }
    tick(dt) {
        if (this.toastTimer > 0) {
            this.toastTimer -= dt;
            if (this.toastTimer <= 0)
                this.toastEl.classList.remove('show');
        }
    }
    update(d, job, kmLeft) {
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
