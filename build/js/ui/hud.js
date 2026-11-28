import { PLACE_INFO } from '../core/jobs.js';
import { clamp, formatDuration, formatMiles, formatMoney, formatPounds, formatTimeOfDay } from '../core/math.js';
import { KEY_HELP } from './input.js';
function el(tag, className = '', ...children) {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    node.append(...children);
    return node;
}
const kbd = (key) => el('kbd', '', key);
/** The logistmate.uz wordmark as styled text. */
const wordmark = (size) => el('span', `wordmark ${size}`, el('i', '', '›'), el('b', '', 'logist'), el('em', '', 'mate'), el('span', '', '.uz'));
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
const ARROWS = { left: '↰', right: '↱', straight: '↑', uturn: '↶', arrive: '◎' };
const TRAILER_NAMES = {
    box: 'Box trailer', reefer: 'Refrigerated', 'flatbed-timber': 'Flatbed', 'flatbed-steel': 'Flatbed', 'flatbed-pipes': 'Flatbed', tanker: 'Tanker', container: 'Container',
};
/** Builds and updates every piece of on-screen UI. */
export class Hud {
    constructor(root, isTouch, onResume, onSwitchLoad = () => undefined) {
        this.fuelLabel = el('span', 'fuellabel', 'Fuel');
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
        this.statusPlace = el('span');
        this.toastEl = el('div', 'toast');
        this.promptEl = el('div', 'prompt');
        this.speed = el('b');
        this.limit = el('div', 'limit');
        this.cruise = el('div', 'cruise hidden');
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
        this.offerGrid = el('div', 'jobs');
        this.careerBox = el('div', 'career');
        this.garage = el('div', 'garage');
        this.resultTitle = el('h2');
        this.resultStars = el('div', 'stars');
        this.resultRows = el('div');
        this.resultButton = el('button', 'btn', 'Back to the job board');
        this.introLayer = el('div', 'intro');
        this.introCaption = el('p', 'caption');
        this.introStart = el('button', 'btn big', 'Start your shift');
        this.toastTimer = 0;
        this.promptText = '';
        this.menuHandlers = null;
        if (isTouch)
            document.body.classList.add('touch');
        this.jobSign.append(el('div', 'to', this.jobDest, this.jobKm), el('div', 'sub', this.jobCargo, this.jobClock));
        this.gps.append(this.gpsArrow, el('div', 'body', this.gpsText, this.gpsDist));
        this.status.append(this.statusClock, this.statusPlace, this.statusWeather);
        const dash = el('div', 'dash', el('div', 'spd', this.speed, el('span', '', 'mph')), this.limit, this.cruise, el('div', 'gear', this.gear, this.gearMode), el('div', 'gauges', el('span', '', 'RPM'), this.rpm.root, this.fuelLabel, this.fuel.root, el('span', '', 'Air'), this.air.root, el('span', '', 'Damage'), this.damage.root), el('div', 'icons', this.icons.left, this.icons.park, this.icons.eb, this.icons.lights, this.icons.right));
        const help = el('div', 'help', 'Press ', kbd('F1'), ' for controls');
        this.helpCard = el('div', 'overlay hidden', el('div', 'sign res keycard', el('h2', '', 'Controls'), ...KEY_HELP.map(([k, v]) => el('div', 'row', el('span', '', v), el('b', '', k))), el('p', 'small', 'Press F1 or Esc to close')));
        const rotate = el('div', 'rotate', el('div', 'phone'), el('p', '', 'Turn your phone sideways to drive'));
        const moreLoads = el('button', 'btn ghost small moreloads', '↻ Show other loads');
        moreLoads.addEventListener('click', () => this.menuHandlers?.more());
        this.menu = el('div', 'overlay hidden', el('div', 'panel board', el('div', 'boardhead', wordmark('md'), el('h1', '', 'Job board'), moreLoads), el('div', 'boardgrid', el('div', '', el('h3', '', 'Available loads'), this.offerGrid), el('div', 'side', this.careerBox, el('h3', '', 'Garage'), this.garage)), isTouch ? el('div', 'keys', 'Tap a load to take it') : el('div', 'keys', 'Press ', kbd('1'), '–', kbd('0'), ' to take a load · ', kbd('F1'), ' for all controls')));
        this.result = el('div', 'overlay hidden', el('div', 'sign res', this.resultTitle, this.resultStars, this.resultRows, el('div', 'actions', this.resultButton)));
        const resume = el('button', 'btn', 'Resume');
        resume.addEventListener('click', onResume);
        const switchLoad = el('button', 'btn ghost', 'Choose another load');
        switchLoad.addEventListener('click', onSwitchLoad);
        this.pauseLayer = el('div', 'overlay hidden', el('div', 'sign res centred', el('h2', '', 'Paused'), el('p', '', 'The road will wait.'), isTouch ? el('p', 'small touchhelp', 'Drag the wheel or turn Tilt on to steer · hold GAS and BRAKE (hold BRAKE when stopped to reverse) · P parking brake · EB engine brake · ↺ back onto the road · 📋 choose another load') : '', el('div', 'pausebtns', resume, switchLoad)));
        this.introLayer.append(el('div', 'introbrand', wordmark('lg'), el('div', 'presents', 'presents')), el('h1', 'introtitle', 'Long Haul'), el('p', 'introsub', 'Denver streets · Colorado highways · the Rocky Mountains · frozen Lake Dillon'), this.introCaption, el('div', 'introactions', this.introStart, isTouch ? '' : el('span', 'small', 'or press Enter')));
        root.append(...this.mirrors, el('div', 'topleft', this.jobSign, this.gps), this.cash, this.status, this.toastEl, this.promptEl, dash, this.minimap, help, this.menu, this.result, this.pauseLayer, this.helpCard, this.introLayer, rotate);
    }
    // ---------------------------------------------------------------- intro
    onIntroStart(fn) { this.introStart.addEventListener('click', fn); }
    setIntroCaption(text) {
        this.introCaption.classList.remove('show');
        void this.introCaption.offsetWidth;
        this.introCaption.textContent = text;
        this.introCaption.classList.add('show');
    }
    endIntro() { this.introLayer.classList.add('gone'); document.body.classList.remove('in-intro'); }
    beginIntro() { document.body.classList.add('in-intro'); }
    // ---------------------------------------------------------------- job board
    showMenu(offers, career, handlers) {
        this.menuHandlers = handlers;
        const lvl = career.level;
        this.offerGrid.replaceChildren(...offers.map((o, i) => {
            const locked = false; // every load is open to every driver
            const row = (label, value) => el('div', 'row', el('span', '', label), el('b', '', value));
            const info = PLACE_INFO[o.depot.place];
            const card = el('button', `sign offer${locked ? ' locked' : ''}`, el('span', 'k', locked ? `Level ${o.level}` : String(i + 1)), el('div', 'tier', `${o.depot.place === 'City' ? 'Denver' : o.depot.place} · ${info?.blurb ?? ''}`), el('div', 'd', o.depot.name), row(`${o.cargo.name} · ${formatPounds(o.cargo.tonnes)}`, TRAILER_NAMES[o.cargo.trailer] ?? ''), row('Distance', `about ${formatMiles(o.metres)}`), row('Deliver within', formatDuration(o.deadline)), row('Pays', formatMoney(o.pay)));
            card.disabled = locked;
            if (!locked)
                card.addEventListener('click', () => handlers.pick(i));
            return card;
        }));
        const p = career.progress;
        const bar = el('div', 'xpbar', el('i'));
        bar.firstChild.style.width = `${clamp(p.fraction * 100, 0, 100)}%`;
        this.careerBox.replaceChildren(el('div', 'lvl', el('b', '', `Level ${lvl}`), el('span', '', `${career.data.deliveries} deliveries`)), bar, el('div', 'small', `${p.toNext} XP to level ${lvl + 1}`), el('div', 'money', formatMoney(career.data.money)));
        this.garage.replaceChildren(...career.upgrades().map((u) => {
            const btn = el('button', 'btn small', u.cost === null ? (u.max === 1 ? 'Fitted' : 'Maxed') : `Buy ${formatMoney(u.cost)}`);
            btn.disabled = u.cost === null || career.data.money < u.cost;
            btn.addEventListener('click', () => handlers.buy(u.id));
            return el('div', 'upgrade', el('div', '', el('b', '', u.name), el('div', 'small', u.detail)), btn);
        }));
        this.result.classList.add('hidden');
        this.menu.classList.remove('hidden');
    }
    hideMenus() {
        this.menu.classList.add('hidden');
        this.result.classList.add('hidden');
    }
    showResult(title, stars, rows, onNext) {
        this.resultTitle.textContent = title;
        this.resultTitle.classList.add('success');
        this.resultStars.textContent = '★'.repeat(stars) + '☆'.repeat(5 - stars);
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
    setStatus(clock, place, weather) {
        this.statusClock.textContent = clock;
        this.statusPlace.textContent = place;
        this.statusWeather.textContent = weather;
    }
    tick(dt) {
        if (this.toastTimer > 0) {
            this.toastTimer -= dt;
            if (this.toastTimer <= 0)
                this.toastEl.classList.remove('show');
        }
    }
    /** The driving-assist badge by the speedometer: '' hides it. */
    setCruise(text) {
        if (this.cruise.textContent !== text)
            this.cruise.textContent = text;
        this.cruise.classList.toggle('hidden', !text);
    }
    /** `now` is the game clock in seconds, for the delivery due time. */
    update(d, job, metresLeft, now = 0) {
        this.speed.textContent = String(Math.round(d.kmh));
        this.speed.classList.toggle('over', d.kmh > d.limit + 4);
        this.limit.textContent = String(d.limit);
        this.gear.textContent = d.gear;
        this.gearMode.textContent = d.automatic ? 'auto' : 'manual';
        this.rpm.set(((d.rpm - 500) / 1700) * 100, d.rpm > 1950);
        this.fuel.set(d.fuel, d.fuel < 15);
        if (d.fuelText !== undefined && this.fuelLabel.textContent !== d.fuelText)
            this.fuelLabel.textContent = d.fuelText;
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
            this.jobDest.textContent = job.depot.name;
            this.jobKm.textContent = formatMiles(metresLeft);
            this.jobCargo.textContent = `${job.cargo.name} · ${formatPounds(job.cargo.tonnes)} · bay ${job.bay}`;
            this.jobClock.textContent = remaining >= 0
                ? `Due by ${formatTimeOfDay(now + remaining)} · ${formatDuration(remaining)} left`
                : `Late by ${formatDuration(-remaining)}`;
            this.jobClock.classList.toggle('late', remaining < 0);
        }
    }
}
