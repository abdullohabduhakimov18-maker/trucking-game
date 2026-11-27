/**
 * Synthesised truck sounds on the Web Audio API: diesel engine, engine brake, air horn,
 * indicator relay, air-brake release, tyre scrub and rain.
 */
export class EngineAudio {
    constructor() {
        this.muted = false;
        this.ctx = null;
        this.nodes = null;
    }
    /** Browsers only allow audio after a user gesture, so call this from an input handler. */
    unlock() {
        if (this.ctx) {
            if (this.ctx.state === 'suspended')
                void this.ctx.resume();
            return;
        }
        try {
            const ctx = new AudioContext();
            const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
            const data = noise.getChannelData(0);
            for (let i = 0; i < data.length; i++)
                data[i] = Math.random() * 2 - 1;
            const loopNoise = (filterType, freq, q = 0.7) => {
                const src = ctx.createBufferSource();
                src.buffer = noise;
                src.loop = true;
                const f = ctx.createBiquadFilter();
                f.type = filterType;
                f.frequency.value = freq;
                f.Q.value = q;
                const g = ctx.createGain();
                g.gain.value = 0;
                src.connect(f).connect(g).connect(ctx.destination);
                src.start();
                return g;
            };
            const engine = ctx.createOscillator();
            engine.type = 'sawtooth';
            const rumble = ctx.createOscillator();
            rumble.type = 'square';
            const rumbleLevel = ctx.createGain();
            rumbleLevel.gain.value = 0.35;
            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = 320;
            const engineGain = ctx.createGain();
            engineGain.gain.value = 0;
            engine.connect(filter);
            rumble.connect(rumbleLevel).connect(filter);
            filter.connect(engineGain).connect(ctx.destination);
            engine.start();
            rumble.start();
            const hornGain = ctx.createGain();
            hornGain.gain.value = 0;
            hornGain.connect(ctx.destination);
            for (const freq of [311, 392]) {
                const osc = ctx.createOscillator();
                osc.type = 'square';
                osc.frequency.value = freq;
                const lp = ctx.createBiquadFilter();
                lp.frequency.value = 1500;
                osc.connect(lp).connect(hornGain);
                osc.start();
            }
            this.ctx = ctx;
            this.nodes = {
                engine, rumble, filter, engineGain, hornGain, noise,
                brakeGain: loopNoise('lowpass', 260, 4),
                rainGain: loopNoise('highpass', 1800),
                scrubGain: loopNoise('bandpass', 900, 3),
            };
        }
        catch {
            this.ctx = null; // audio is optional
        }
    }
    update(s) {
        const { ctx, nodes: n } = this;
        if (!ctx || !n)
            return;
        const now = ctx.currentTime;
        const on = s.driving && !this.muted;
        n.engine.frequency.setTargetAtTime((s.rpm / 60) * 1.6, now, 0.05);
        n.rumble.frequency.setTargetAtTime((s.rpm / 60) * 0.8, now, 0.05);
        n.filter.frequency.setTargetAtTime(240 + s.throttle * 420 + s.rpm * 0.12 + s.engineBrake * 300, now, 0.08);
        n.engineGain.gain.setTargetAtTime(on ? 0.05 + s.throttle * 0.06 + s.engineBrake * 0.03 : 0, now, 0.05);
        n.hornGain.gain.setTargetAtTime(on && s.horn ? 0.08 : 0, now, 0.02);
        n.brakeGain.gain.setTargetAtTime(on ? s.engineBrake * 0.18 * (s.rpm / 1800) : 0, now, 0.1);
        n.rainGain.gain.setTargetAtTime(!this.muted ? s.rain * 0.06 : 0, now, 0.5);
        n.scrubGain.gain.setTargetAtTime(on && s.sliding ? 0.08 : 0, now, 0.05);
    }
    /** A short burst of filtered noise. */
    burst(type, freq, gain, seconds) {
        const { ctx, nodes: n } = this;
        if (!ctx || !n || this.muted)
            return;
        const src = ctx.createBufferSource();
        src.buffer = n.noise;
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = freq;
        const g = ctx.createGain();
        const now = ctx.currentTime;
        g.gain.setValueAtTime(gain, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
        src.connect(f).connect(g).connect(ctx.destination);
        src.start(now, Math.random());
        src.stop(now + seconds + 0.05);
    }
    /** Indicator relay click. */
    tick() { this.burst('highpass', 3000, 0.12, 0.03); }
    /** Air brakes releasing. */
    airHiss() { this.burst('highpass', 2500, 0.1, 0.7); }
}
