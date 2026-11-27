/** The driver's career: money, experience, level, garage upgrades. Saved in this browser. */
export interface CareerData {
  money: number;
  xp: number;
  deliveries: number;
  engine: number;
  brakes: number;
  winterTyres: boolean;
}

const KEY = 'longhaul-career';
const LEVELS = [0, 600, 1500, 2800, 4500, 7000, 10000, 14000];

export interface Upgrade { id: 'engine' | 'brakes' | 'winterTyres'; name: string; detail: string; level: number; max: number; cost: number | null }

export class Career {
  data: CareerData = { money: 2000, xp: 0, deliveries: 0, engine: 0, brakes: 0, winterTyres: false };

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) this.data = { ...this.data, ...JSON.parse(raw) as Partial<CareerData> };
      else {
        const legacy = Number(localStorage.getItem('longhaul-money'));
        if (legacy) this.data.money += legacy;
      }
    } catch { /* storage unavailable: start fresh */ }
  }

  save(): void {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage unavailable */ }
  }

  get level(): number {
    let l = 1;
    for (let i = 0; i < LEVELS.length; i++) if (this.data.xp >= LEVELS[i]) l = i + 1;
    return l;
  }

  /** Progress through the current level, 0..1, and XP needed for the next. */
  get progress(): { fraction: number; toNext: number } {
    const l = this.level;
    const lo = LEVELS[l - 1], hi = LEVELS[l] ?? lo + 5000;
    return { fraction: (this.data.xp - lo) / (hi - lo), toNext: hi - this.data.xp };
  }

  get torqueScale(): number { return 1 + this.data.engine * 0.12; }
  get brakeScale(): number { return 1 + this.data.brakes * 0.12; }

  upgrades(): Upgrade[] {
    const d = this.data;
    const step = (lvl: number, costs: number[]) => (lvl < costs.length ? costs[lvl] : null);
    return [
      { id: 'engine', name: 'Engine remap', detail: `+12% pulling power per stage (stage ${d.engine}/3)`, level: d.engine, max: 3, cost: step(d.engine, [2500, 5000, 9000]) },
      { id: 'brakes', name: 'Brake upgrade', detail: `+12% stopping power per stage (stage ${d.brakes}/3)`, level: d.brakes, max: 3, cost: step(d.brakes, [1500, 3500, 6000]) },
      { id: 'winterTyres', name: 'Winter tyres', detail: d.winterTyres ? 'Fitted: far better grip on snow and ice' : 'Studded tyres for snow and the ice road', level: d.winterTyres ? 1 : 0, max: 1, cost: d.winterTyres ? null : 3000 },
    ];
  }

  buy(id: Upgrade['id']): boolean {
    const u = this.upgrades().find((x) => x.id === id);
    if (!u || u.cost === null || this.data.money < u.cost) return false;
    this.data.money -= u.cost;
    if (id === 'winterTyres') this.data.winterTyres = true;
    else this.data[id] += 1;
    this.save();
    return true;
  }
}
