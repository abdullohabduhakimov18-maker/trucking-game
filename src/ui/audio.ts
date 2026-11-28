export interface SoundState {
  rpm: number;
  throttle: number;
  horn: boolean;
  driving: boolean;
  /** 0..1 engine-brake load. */
  engineBrake: number;
  /** 0..1 rain intensity. */
  rain: number;
  sliding: boolean;
}

const REFERENCE_RPM = 1000;
const CYLINDERS = 6;

/**
 * Renders a looping recording of a six-cylinder four-stroke diesel at 1000 rpm: each firing is a
 * short, slightly irregular pressure pulse. Played back faster or slower, it tracks engine speed
 * the way a real engine note does, instead of the buzz of a plain oscillator.
 */
function engineCycle(ctx: AudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const cycle = (2 * 60) / REFERENCE_RPM; // two crank revolutions per four-stroke cycle
  const cycles = 12;
  const buffer = ctx.createBuffer(1, Math.round(rate * cycle * cycles), rate);
  const data = buffer.getChannelData(0);
  const interval = cycle / CYLINDERS;
  let noise = 0;
  for (let c = 0; c < cycles * CYLINDERS; c++) {
    const start = Math.round((c * interval + (Math.random() - 0.5) * interval * 0.04) * rate);
    const amp = 0.75 + Math.random() * 0.3 + (c % CYLINDERS === 2 ? 0.08 : 0);
    const decay = 0.0045 + Math.random() * 0.0015;
    const len = Math.round(interval * rate * 1.6);
    for (let k = 0; k < len; k++) {
      const i = (start + k) % data.length;
      const t = k / rate;
      noise = noise * 0.6 + (Math.random() * 2 - 1) * 0.4; // brown-ish noise for the combustion rasp
      const env = Math.exp(-t / decay) * (1 - Math.exp(-t / 0.0004));
      data[i] += amp * env * (0.7 * Math.sin(2 * Math.PI * 95 * t) + 0.55 * noise);
    }
  }
  // Normalise.
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  for (let i = 0; i < data.length; i++) data[i] /= peak || 1;
  return buffer;
}

function softClip(amount: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(1024 * 4));
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

/**
 * Truck sounds on the Web Audio API: diesel engine, turbo, engine-brake bark, air horn,
 * indicator relay, air-brake release, tyre scrub and rain.
 */
export class EngineAudio {
  muted = false;
  /** Engine, turbo, intake and engine-brake sounds off; horn, signals, air brakes and crashes stay. Remembered. */
  engineMuted = ((): boolean => { try { return localStorage.getItem('longhaul-engine-muted') === '1'; } catch { return false; } })();

  toggleEngine(): boolean {
    this.engineMuted = !this.engineMuted;
    try { localStorage.setItem('longhaul-engine-muted', this.engineMuted ? '1' : '0'); } catch { /* not saved */ }
    return this.engineMuted;
  }
  /** Overall volume, 0..1. */
  volume = EngineAudio.savedVolume();
  private ctx: AudioContext | null = null;
  private n: {
    master: GainNode; engine: AudioBufferSourceNode; engineFilter: BiquadFilterNode; engineGain: GainNode;
    sub: OscillatorNode; subGain: GainNode; turbo: OscillatorNode; turboGain: GainNode;
    brake: AudioBufferSourceNode; brakeGain: GainNode; intakeGain: GainNode;
    hornGain: GainNode; rainGain: GainNode; scrubGain: GainNode; noise: AudioBuffer;
  } | null = null;

  /** Browsers only allow audio after a user gesture, so call this from an input handler. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      const ctx = new AudioContext();
      const master = ctx.createGain();
      master.gain.value = this.volume;
      master.connect(ctx.destination);
      const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const nd = noise.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      const loopNoise = (type: BiquadFilterType, freq: number, q = 0.7) => {
        const src = ctx.createBufferSource();
        src.buffer = noise; src.loop = true;
        const f = ctx.createBiquadFilter();
        f.type = type; f.frequency.value = freq; f.Q.value = q;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(f).connect(g).connect(master);
        src.start();
        return g;
      };

      // Engine: the combustion loop, gently saturated and filtered (opens up under load).
      const cycle = engineCycle(ctx);
      const engine = ctx.createBufferSource();
      engine.buffer = cycle; engine.loop = true;
      const shaper = ctx.createWaveShaper();
      shaper.curve = softClip(2.2);
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass'; engineFilter.frequency.value = 500; engineFilter.Q.value = 0.8;
      const engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engine.connect(shaper).connect(engineFilter).connect(engineGain).connect(master);
      engine.start();

      // Sub-bass body at the firing frequency.
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      const subGain = ctx.createGain();
      subGain.gain.value = 0;
      sub.connect(subGain).connect(master);
      sub.start();

      // Turbocharger whistle, only audible under load.
      const turbo = ctx.createOscillator();
      turbo.type = 'sine';
      const turboGain = ctx.createGain();
      turboGain.gain.value = 0;
      turbo.connect(turboGain).connect(master);
      turbo.start();

      // Engine brake: the same pulses through a resonant band-pass give the familiar bark.
      const brake = ctx.createBufferSource();
      brake.buffer = cycle; brake.loop = true;
      const brakeFilter = ctx.createBiquadFilter();
      brakeFilter.type = 'bandpass'; brakeFilter.frequency.value = 420; brakeFilter.Q.value = 2.5;
      const brakeGain = ctx.createGain();
      brakeGain.gain.value = 0;
      brake.connect(brakeFilter).connect(brakeGain).connect(master);
      brake.start();

      // Air horn: two detuned reeds.
      const hornGain = ctx.createGain();
      hornGain.gain.value = 0;
      const hornFilter = ctx.createBiquadFilter();
      hornFilter.type = 'lowpass'; hornFilter.frequency.value = 1800;
      hornFilter.connect(hornGain).connect(master);
      for (const freq of [233, 294]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.connect(hornFilter);
        osc.start();
      }

      this.ctx = ctx;
      this.n = {
        master, engine, engineFilter, engineGain, sub, subGain, turbo, turboGain, brake, brakeGain, hornGain, noise,
        intakeGain: loopNoise('bandpass', 700, 1.2),
        rainGain: loopNoise('highpass', 1800),
        scrubGain: loopNoise('bandpass', 900, 3),
      };
    } catch {
      this.ctx = null; // audio is optional
    }
  }

  private static savedVolume(): number {
    try { const v = Number(localStorage.getItem('longhaul-volume')); return v > 0 && v <= 1 ? v : 0.35; } catch { return 0.35; }
  }

  /** Changes the overall volume by `delta` and returns the new level, 0..1. */
  adjustVolume(delta: number): number {
    this.volume = Math.round(Math.max(0, Math.min(1, this.volume + delta)) * 100) / 100;
    try { localStorage.setItem('longhaul-volume', String(this.volume || 0.01)); } catch { /* storage unavailable */ }
    return this.volume;
  }

  update(s: SoundState): void {
    const { ctx, n } = this;
    if (!ctx || !n) return;
    const now = ctx.currentTime;
    n.master.gain.setTargetAtTime(this.volume, now, 0.05);
    const on = s.driving && !this.muted;
    const engineOn = on && !this.engineMuted;
    const load = s.throttle;
    const rate = s.rpm / REFERENCE_RPM;
    n.engine.playbackRate.setTargetAtTime(rate, now, 0.06);
    n.brake.playbackRate.setTargetAtTime(rate, now, 0.06);
    n.engineFilter.frequency.setTargetAtTime(260 + load * 1100 + s.rpm * 0.25, now, 0.08);
    n.engineGain.gain.setTargetAtTime(engineOn ? 0.16 + load * 0.2 : 0, now, 0.08);
    n.sub.frequency.setTargetAtTime((s.rpm / 60) * (CYLINDERS / 2), now, 0.06);
    n.subGain.gain.setTargetAtTime(engineOn ? 0.1 + load * 0.08 : 0, now, 0.1);
    n.turbo.frequency.setTargetAtTime(1600 + s.rpm * 1.3, now, 0.3);
    n.turboGain.gain.setTargetAtTime(engineOn ? load * (s.rpm / 2100) ** 2 * 0.012 : 0, now, 0.25);
    n.intakeGain.gain.setTargetAtTime(engineOn ? load * 0.035 * (s.rpm / 1500) : 0, now, 0.1);
    n.brakeGain.gain.setTargetAtTime(engineOn ? s.engineBrake * 0.3 * Math.min(1, s.rpm / 1500) : 0, now, 0.12);
    n.hornGain.gain.setTargetAtTime(on && s.horn ? 0.07 : 0, now, 0.02);
    n.rainGain.gain.setTargetAtTime(!this.muted ? s.rain * 0.06 : 0, now, 0.5);
    n.scrubGain.gain.setTargetAtTime(on && s.sliding ? 0.08 : 0, now, 0.05);
  }

  private burst(type: BiquadFilterType, freq: number, gain: number, seconds: number): void {
    const { ctx, n } = this;
    if (!ctx || !n || this.muted) return;
    const src = ctx.createBufferSource();
    src.buffer = n.noise;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    src.connect(f).connect(g).connect(n.master);
    src.start(now, Math.random());
    src.stop(now + seconds + 0.05);
  }

  /** Indicator relay click. */
  tick(): void { this.burst('highpass', 3000, 0.12, 0.03); }

  /** Air brakes releasing. */
  airHiss(): void { this.burst('highpass', 2500, 0.1, 0.7); }

  /**
   * A collision: a low crunch of bodywork, a sharp crack of breaking glass and the ring of
   * struck metal, all louder for a harder hit (`speed` in m/s).
   */
  crash(speed: number): void {
    const { ctx, n } = this;
    if (!ctx || !n || this.muted) return;
    const k = Math.min(1, speed / 12);
    this.burst('lowpass', 380, 0.6 + k * 0.9, 0.35 + k * 0.5); // crunch
    this.burst('bandpass', 1400, 0.25 + k * 0.5, 0.25 + k * 0.3); // tearing panels
    if (speed > 3) this.burst('highpass', 5000, 0.2 + k * 0.35, 0.5 + k * 0.6); // glass
    const now = ctx.currentTime;
    for (const f of [212, 331, 497, 743]) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f * (0.9 + Math.random() * 0.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.05 + k * 0.08, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.4 + k * 0.6);
      o.connect(g).connect(n.master);
      o.start(now);
      o.stop(now + 1.2);
    }
  }
}
