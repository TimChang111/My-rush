import { VehicleType } from './types';

/**
 * Zero-dependency Web Audio synthesizer for Chongqing Rush.
 * Synthesizes engine hum (car vs scooter), drift screech, nitro whoosh,
 * guardrail scrape sparks, AI bump thud, and vehicle horn.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  private engOsc1: OscillatorNode | null = null;
  private engOsc2: OscillatorNode | null = null;
  private engFilter: BiquadFilterNode | null = null;
  private engGain: GainNode | null = null;

  private driftFilter: BiquadFilterNode | null = null;
  private driftGain: GainNode | null = null;

  private nitroFilter: BiquadFilterNode | null = null;
  private nitroGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private unlocked = false;
  private lastScrapeAt = 0;
  private lastBumpAt = 0;
  private lastHornAt = 0;

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.45;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Shared white noise buffer for tire screech, nitro whoosh, and guardrail scrape
      const sampleRate = ctx.sampleRate;
      const buf = ctx.createBuffer(1, sampleRate * 2, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Engine synth (dual oscillators + lowpass)
      const engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 260;
      engFilter.Q.value = 2.0;

      const engGain = ctx.createGain();
      engGain.gain.value = 0.0;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 62;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 124;

      osc1.connect(engFilter);
      osc2.connect(engFilter);
      engFilter.connect(engGain);
      engGain.connect(master);
      osc1.start();
      osc2.start();

      this.engOsc1 = osc1;
      this.engOsc2 = osc2;
      this.engFilter = engFilter;
      this.engGain = engGain;

      // Drift tire screech loop
      const driftSrc = ctx.createBufferSource();
      driftSrc.buffer = buf;
      driftSrc.loop = true;
      const driftFilter = ctx.createBiquadFilter();
      driftFilter.type = 'bandpass';
      driftFilter.frequency.value = 1450;
      driftFilter.Q.value = 3.8;
      const driftGain = ctx.createGain();
      driftGain.gain.value = 0.0;
      driftSrc.connect(driftFilter);
      driftFilter.connect(driftGain);
      driftGain.connect(master);
      driftSrc.start();
      this.driftFilter = driftFilter;
      this.driftGain = driftGain;

      // Nitro whoosh loop
      const nitroSrc = ctx.createBufferSource();
      nitroSrc.buffer = buf;
      nitroSrc.loop = true;
      const nitroFilter = ctx.createBiquadFilter();
      nitroFilter.type = 'bandpass';
      nitroFilter.frequency.value = 650;
      nitroFilter.Q.value = 1.4;
      const nitroGain = ctx.createGain();
      nitroGain.gain.value = 0.0;
      nitroSrc.connect(nitroFilter);
      nitroFilter.connect(nitroGain);
      nitroGain.connect(master);
      nitroSrc.start();
      this.nitroFilter = nitroFilter;
      this.nitroGain = nitroGain;

      this.unlocked = true;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
    } catch {
      // Audio unavailable (e.g., restricted browser policy)
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.45, this.ctx.currentTime, 0.04);
    }
  }

  public update(params: {
    active: boolean;
    speedRatio: number; // 0..1+
    isDrifting: boolean;
    driftIntensity: number;
    isBoosting: boolean;
    vehicleType: VehicleType;
  }): void {
    if (!this.unlocked || !this.ctx || !this.engOsc1 || !this.engOsc2 || !this.engFilter || !this.engGain) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!params.active) {
      this.engGain.gain.setTargetAtTime(0, now, 0.08);
      this.driftGain?.gain.setTargetAtTime(0, now, 0.05);
      this.nitroGain?.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const r = Math.min(1.4, Math.max(0, params.speedRatio));
    if (params.vehicleType === 'scooter') {
      // Nimble higher-pitched Chongqing scooter whine
      const base = 115 + r * 240 + (params.isBoosting ? 55 : 0);
      this.engOsc1.type = 'square';
      this.engOsc2.type = 'triangle';
      this.engOsc1.frequency.setTargetAtTime(base, now, 0.045);
      this.engOsc2.frequency.setTargetAtTime(base * 1.5, now, 0.045);
      this.engFilter.frequency.setTargetAtTime(480 + r * 950, now, 0.06);
      this.engGain.gain.setTargetAtTime(0.055 + r * 0.065, now, 0.06);
    } else {
      // Deep sporty coupe rumble
      const base = 52 + r * 145 + (params.isBoosting ? 42 : 0);
      this.engOsc1.type = 'sawtooth';
      this.engOsc2.type = 'triangle';
      this.engOsc1.frequency.setTargetAtTime(base, now, 0.05);
      this.engOsc2.frequency.setTargetAtTime(base * 2.01, now, 0.05);
      this.engFilter.frequency.setTargetAtTime(220 + r * 720 + (params.isBoosting ? 400 : 0), now, 0.06);
      this.engGain.gain.setTargetAtTime(0.07 + r * 0.09, now, 0.06);
    }

    // Drift tire friction
    if (this.driftGain && this.driftFilter) {
      const targetDrift = params.isDrifting ? 0.14 + params.driftIntensity * 0.14 : 0;
      this.driftGain.gain.setTargetAtTime(targetDrift, now, 0.04);
      this.driftFilter.frequency.setTargetAtTime(1250 + r * 520, now, 0.05);
    }

    // Nitro turbine whoosh
    if (this.nitroGain && this.nitroFilter) {
      const targetNitro = params.isBoosting ? 0.24 : 0;
      this.nitroGain.gain.setTargetAtTime(targetNitro, now, 0.04);
      this.nitroFilter.frequency.setTargetAtTime(params.isBoosting ? 980 + r * 620 : 420, now, 0.06);
    }
  }

  public playGuardrailScrape(intensity = 0.7): void {
    if (this.muted || !this.unlocked || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const nowMs = performance.now();
    if (nowMs - this.lastScrapeAt < 110) return;
    this.lastScrapeAt = nowMs;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2600 + Math.random() * 900, now);
    filter.Q.value = 3.2;

    const gain = this.ctx.createGain();
    const vol = Math.min(0.28, 0.09 + intensity * 0.18);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.14);
  }

  public playBump(): void {
    if (this.muted || !this.unlocked || !this.ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastBumpAt < 160) return;
    this.lastBumpAt = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playHorn(vehicleType: VehicleType): void {
    if (this.muted || !this.unlocked || !this.ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHornAt < 260) return;
    this.lastHornAt = nowMs;

    const now = this.ctx.currentTime;
    const freqs = vehicleType === 'scooter' ? [620, 740] : [410, 515];
    const dur = vehicleType === 'scooter' ? 0.18 : 0.34;

    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = vehicleType === 'scooter' ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(f, now);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = vehicleType === 'scooter' ? 1800 : 1200;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(vehicleType === 'scooter' ? 0.11 : 0.12, now + 0.02);
      gain.gain.setValueAtTime(vehicleType === 'scooter' ? 0.11 : 0.12, now + dur - 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.unlocked = false;
  }
}
