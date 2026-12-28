import { getSoundMix, saveSoundMix, MIX_SOUNDS, type MixSound, type SoundMix } from './soundMix';
import type { SoundId } from '../types';

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext || w.webkitAudioContext || null;
}

/**
 * Procedural ambience: no audio files, everything is synthesised with Web Audio.
 * Rain / wind / ocean / fire = filtered noise layers, Pink noise = Kellet filter.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private nodes: AudioNode[] = [];
  private current: SoundId = 'silence';
  private volume = 0.35;
  private quiet = false;
  private builtFor: SoundId = 'silence';
  private unlocked = false;

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);
      return this.ctx;
    } catch {
      return null;
    }
  }

  /** Call from a user gesture on the web to satisfy autoplay policies. */
  unlock(): void {
    this.unlocked = true;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    this.apply();
  }

  configure(sound: SoundId, volume: number, quiet: boolean): void {
    const changed = sound !== this.current;
    this.current = sound;
    this.volume = Math.min(1, Math.max(0, volume));
    this.quiet = quiet;
    if (changed) this.rebuild();
    this.apply();
  }

  private apply(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const target = this.quiet || this.current === 'silence' ? 0 : Math.max(0.0001, this.volume * 0.92);
    const now = ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(target, now, 0.18);
    if (!this.quiet && this.current !== 'silence' && this.unlocked && ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  }

  private teardown(): void {
    for (const src of this.sources) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    }
    for (const node of this.nodes) {
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.sources = [];
    this.nodes = [];
  }

  private rebuild(): void {
    this.teardown();
    this.builtFor = this.current;
    if (this.current === 'silence') return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return;
    if (this.current === 'rain') this.buildRain(ctx);
    else if (this.current === 'pink') this.buildPink(ctx);
    else if (this.current === 'wind') this.buildNoiseBed(ctx, 0.035, 0.12, 900, 2600);
    else if (this.current === 'ocean') this.buildNoiseBed(ctx, 0.045, 0.2, 350, 1500);
    else if (this.current === 'fire') this.buildFire(ctx);
  }

  private buildNoiseBed(ctx: AudioContext, rate: number, depth: number, lowHz: number, highHz: number): void {
    const length = Math.floor(ctx.sampleRate * 5);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        low += (white - low) * 0.035;
        data[i] = low * 0.8 + white * 0.12;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = highHz;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = lowHz;
    const gain = ctx.createGain();
    gain.gain.value = 0.25;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = rate;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = depth;
    src.connect(hp).connect(filter).connect(gain).connect(this.master!);
    lfo.connect(lfoGain).connect(gain.gain);
    src.start();
    lfo.start();
    this.sources.push(src, lfo);
    this.nodes.push(hp, filter, gain, lfoGain);
  }

  private buildFire(ctx: AudioContext): void {
    this.buildNoiseBed(ctx, 0.11, 0.07, 220, 2400);
    const crackle = ctx.createOscillator();
    crackle.type = 'triangle';
    crackle.frequency.value = 37;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pulse = ctx.createOscillator();
    pulse.frequency.value = 0.8;
    const pulseGain = ctx.createGain();
    pulseGain.gain.value = 0.035;
    crackle.connect(gain).connect(this.master!);
    pulse.connect(pulseGain).connect(gain.gain);
    crackle.start();
    pulse.start();
    this.sources.push(crackle, pulse);
    this.nodes.push(gain, pulseGain);
  }

  private buildRain(ctx: AudioContext): void {
    const seconds = 4;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let low = 0;
      let slow = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        low += (white - low) * 0.12;
        slow += (white - slow) * 0.008;
        // occasional soft drop transient
        const drop = Math.random() > 0.9994 ? (Math.random() * 2 - 1) * 0.9 : 0;
        data[i] = low * 0.55 + white * 0.2 + slow * 1.2 + drop * 0.3;
      }
    }
    const main = ctx.createBufferSource();
    main.buffer = buffer;
    main.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 180;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 5200;
    lp.Q.value = 0.4;
    const body = ctx.createGain();
    body.gain.value = 0.34;
    main.connect(hp).connect(lp).connect(body).connect(this.master!);
    main.start();

    // airy high layer
    const air = ctx.createBufferSource();
    air.buffer = buffer;
    air.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400;
    bp.Q.value = 0.35;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.07;
    air.connect(bp).connect(airGain).connect(this.master!);
    air.start();

    // slow swell
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.04;
    lfo.connect(lfoGain).connect(body.gain);
    lfo.start();

    this.sources.push(main, air, lfo);
    this.nodes.push(hp, lp, body, bp, airGain, lfoGain);
  }

  private buildPink(ctx: AudioContext): void {
    const seconds = 5;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
        data[i] = pink;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 6800;
    const gain = ctx.createGain();
    gain.gain.value = 0.52;
    src.connect(lp).connect(gain).connect(this.master!);
    src.start();
    this.sources.push(src);
    this.nodes.push(lp, gain);
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    this.apply();
  }

  setQuiet(quiet: boolean): void {
    this.quiet = quiet;
    this.apply();
  }

  /** Soft completion chime. Caller decides whether quiet mode is active. */
  chime(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const start = ctx.currentTime + 0.02;
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = start + idx * 0.13;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.15);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 1.2);
    });
  }
}

class AmbienceMixer {
  private primary = new SoundEngine();
  private layers = new Map<MixSound, SoundEngine>();
  private sound: SoundId = 'silence';
  private volume = 0.35;
  private quiet = false;
  private unlocked = false;

  unlock(): void {
    this.unlocked = true;
    this.primary.unlock();
    for (const layer of this.layers.values()) layer.unlock();
  }
  configure(sound: SoundId, volume: number, quiet: boolean): void {
    this.sound = sound;
    this.volume = volume;
    this.quiet = quiet;
    const mix = getSoundMix();
    this.primary.configure(mix.enabled ? 'silence' : sound, volume, quiet);
    const total = Math.max(1, MIX_SOUNDS.reduce((sum, id) => sum + mix.levels[id], 0));
    for (const id of MIX_SOUNDS) {
      const level = mix.enabled ? mix.levels[id] : 0;
      let layer = this.layers.get(id);
      if (!layer && level > 0) {
        layer = new SoundEngine();
        this.layers.set(id, layer);
        if (this.unlocked) layer.unlock();
      }
      layer?.configure(level > 0 ? id : 'silence', volume * level / total, quiet);
    }
  }
  setMix(mix: SoundMix): void {
    saveSoundMix(mix);
    this.unlock();
    this.configure(this.sound, this.volume, this.quiet);
  }
  chime(): void { this.primary.chime(); }
}

export const soundEngine = new AmbienceMixer();
