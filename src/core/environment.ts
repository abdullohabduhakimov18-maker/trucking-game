import { TIME_SCALE } from './config';
import { rand } from './math';
import { smoothstep } from './noise';

export type WeatherKind = 'clear' | 'cloudy' | 'rain';

interface WeatherTarget { cloud: number; rain: number }

const TARGETS: Record<WeatherKind, WeatherTarget> = {
  clear: { cloud: 0.05, rain: 0 },
  cloudy: { cloud: 0.7, rain: 0 },
  rain: { cloud: 1, rain: 1 },
};

/**
 * Game clock and weather. Game time runs {@link TIME_SCALE}x real time. Weather drifts between
 * clear, cloudy and rain; the road gets wet during rain and dries slowly afterwards.
 */
export class Environment {
  /** Seconds since midnight of day 1, in game time. */
  seconds = 14 * 3600;
  cloud = 0.05;
  rain = 0;
  wetness = 0;
  kind: WeatherKind = 'clear';
  private target: WeatherTarget = TARGETS.clear;
  private nextChange = rand(300, 600); // real seconds

  /** Advances by `dt` real seconds. */
  step(dt: number): void {
    this.seconds += dt * TIME_SCALE;
    this.nextChange -= dt;
    if (this.nextChange <= 0) {
      const r = Math.random();
      this.setWeather(r < 0.5 ? 'clear' : r < 0.75 ? 'cloudy' : 'rain');
      this.nextChange = rand(360, 900);
    }
    const ease = 1 - Math.exp(-dt / 25);
    this.cloud += (this.target.cloud - this.cloud) * ease;
    this.rain += (this.target.rain - this.rain) * ease;
    // Roads soak quickly in rain and dry over a few minutes once it stops.
    const wetTarget = smoothstep(0.15, 0.6, this.rain);
    this.wetness += (wetTarget - this.wetness) * (1 - Math.exp(-dt / (wetTarget > this.wetness ? 15 : 120)));
  }

  setWeather(kind: WeatherKind): void {
    this.kind = kind;
    this.target = TARGETS[kind];
  }

  /** Skips game time forward (resting), in game seconds. */
  skip(gameSeconds: number): void {
    this.seconds += gameSeconds;
  }

  get hour(): number { return (this.seconds / 3600) % 24; }
  get day(): number { return Math.floor(this.seconds / 86400) + 1; }

  /** Sun elevation in radians: rises at 06:00, peaks at 13:00 around 55 degrees, sets at 20:00. */
  get sunElevation(): number {
    const h = this.hour;
    return Math.sin(((h - 6.5) / 14) * Math.PI) * 0.96 - (h < 6.5 || h > 20.5 ? 0.25 : 0);
  }

  /** Sun azimuth in radians: east in the morning, south at noon, west in the evening. */
  get sunAzimuth(): number { return Math.PI * 0.5 + ((this.hour - 6) / 12) * Math.PI; }

  /** 0 in full daylight, 1 at night; in between at dawn and dusk. */
  get darkness(): number { return 1 - smoothstep(-0.12, 0.08, this.sunElevation); }

  /** Tyre grip multiplier from road wetness. */
  get grip(): number { return 1 - 0.32 * this.wetness; }

  get clock(): string {
    const total = Math.floor(this.seconds / 60);
    const h = Math.floor(total / 60) % 24, m = total % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}
