import type { GuitarTone, StudioMixerState } from '../../../types/tab';

function makeDriveCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 4096;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  const norm = Math.tanh(amount);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const asym = x >= 0 ? Math.tanh(x * amount) : Math.tanh(x * amount * 0.92);
    curve[i] = asym / norm;
  }
  return curve;
}

function createSpringReverbBuffer(
  ctx: AudioContext,
  durationSec: number,
): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * durationSec);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const attack = i < ctx.sampleRate * 0.015 ? i / (ctx.sampleRate * 0.015) : 1;
      const env = attack * Math.pow(1 - t, 2.8);
      const white = (Math.random() * 2 - 1) * env;
      lp = lp * 0.65 + white * 0.35;
      data[i] = lp;
    }
  }
  return buf;
}

function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 0.16);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.03));
  }
  return buf;
}

function createGuitarWave(ctx: AudioContext): PeriodicWave {
  const real = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const imag = new Float32Array([
    0, 1.0, 0.78, 0.64, 0.48, 0.36, 0.27, 0.2, 0.14, 0.09, 0.05,
  ]);
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

export class GuitarAmpChain {
  readonly ctx: AudioContext;
  readonly guitarInputBus: GainNode;
  readonly trackGainNode: GainNode;
  readonly guitarGainNode: GainNode;
  readonly backingGainNode: GainNode;

  private readonly trackPanNode: StereoPannerNode | null;
  private readonly guitarPanNode: StereoPannerNode | null;
  private readonly preDriveGain: GainNode;
  private readonly driveShaper: WaveShaperNode;
  private readonly postAmpGain: GainNode;
  private readonly crunchCurve: Float32Array<ArrayBuffer>;
  private readonly cleanCurve: Float32Array<ArrayBuffer>;
  private readonly distortionCurve: Float32Array<ArrayBuffer>;
  private readonly noiseBuffer: AudioBuffer;
  private readonly fallbackWave: PeriodicWave;
  private readonly chorusLfo: OscillatorNode;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.crunchCurve = makeDriveCurve(4.2);
    this.cleanCurve = makeDriveCurve(1.3);
    this.distortionCurve = makeDriveCurve(7.8);
    this.noiseBuffer = createNoiseBuffer(ctx);
    this.fallbackWave = createGuitarWave(ctx);

    this.trackGainNode = ctx.createGain();
    this.guitarGainNode = ctx.createGain();
    this.backingGainNode = ctx.createGain();

    if (typeof ctx.createStereoPanner === 'function') {
      this.trackPanNode = ctx.createStereoPanner();
      this.guitarPanNode = ctx.createStereoPanner();
      this.trackGainNode.connect(this.trackPanNode);
      this.trackPanNode.connect(ctx.destination);
      this.guitarGainNode.connect(this.guitarPanNode);
      this.guitarPanNode.connect(ctx.destination);
    } else {
      this.trackPanNode = null;
      this.guitarPanNode = null;
      this.trackGainNode.connect(ctx.destination);
      this.guitarGainNode.connect(ctx.destination);
    }
    this.backingGainNode.connect(ctx.destination);

    // Guitar amp + cab + parallel chorus + spring reverb
    this.guitarInputBus = ctx.createGain();
    this.guitarInputBus.gain.value = 1.0;

    this.preDriveGain = ctx.createGain();
    this.driveShaper = ctx.createWaveShaper();
    this.driveShaper.oversample = '4x';

    const cabHighpass = ctx.createBiquadFilter();
    cabHighpass.type = 'highpass';
    cabHighpass.frequency.value = 140;

    const cabPresence = ctx.createBiquadFilter();
    cabPresence.type = 'peaking';
    cabPresence.frequency.value = 2400;
    cabPresence.Q.value = 1.1;
    cabPresence.gain.value = 4.5;

    const cabLowpass = ctx.createBiquadFilter();
    cabLowpass.type = 'lowpass';
    cabLowpass.frequency.value = 4800;
    cabLowpass.Q.value = 0.8;

    this.postAmpGain = ctx.createGain();

    this.guitarInputBus.connect(this.preDriveGain);
    this.preDriveGain.connect(this.driveShaper);
    this.driveShaper.connect(cabHighpass);
    cabHighpass.connect(cabPresence);
    cabPresence.connect(cabLowpass);
    cabLowpass.connect(this.postAmpGain);

    // Dry
    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.78;
    this.postAmpGain.connect(dryGain);
    dryGain.connect(this.guitarGainNode);

    // Subtle chorus
    const chorusDelay = ctx.createDelay(0.1);
    chorusDelay.delayTime.value = 0.018;
    this.chorusLfo = ctx.createOscillator();
    this.chorusLfo.type = 'sine';
    this.chorusLfo.frequency.value = 0.85;
    const chorusDepth = ctx.createGain();
    chorusDepth.gain.value = 0.0022;
    this.chorusLfo.connect(chorusDepth);
    chorusDepth.connect(chorusDelay.delayTime);
    this.chorusLfo.start();

    const chorusWet = ctx.createGain();
    chorusWet.gain.value = 0.2;
    this.postAmpGain.connect(chorusDelay);
    chorusDelay.connect(chorusWet);
    chorusWet.connect(this.guitarGainNode);

    // Warm spring reverb
    const reverbConvolver = ctx.createConvolver();
    reverbConvolver.buffer = createSpringReverbBuffer(ctx, 1.25);
    const reverbLowpass = ctx.createBiquadFilter();
    reverbLowpass.type = 'lowpass';
    reverbLowpass.frequency.value = 3400;
    const reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.22;
    this.postAmpGain.connect(reverbConvolver);
    reverbConvolver.connect(reverbLowpass);
    reverbLowpass.connect(reverbWet);
    reverbWet.connect(this.guitarGainNode);

    this.setTone('crunch');
  }

  setTone(tone: GuitarTone): void {
    const now = this.ctx.currentTime;
    if (tone === 'distortion') {
      this.preDriveGain.gain.setTargetAtTime(3.1, now, 0.015);
      this.driveShaper.curve = this.distortionCurve;
      this.postAmpGain.gain.setTargetAtTime(0.45, now, 0.015);
    } else if (tone === 'crunch') {
      this.preDriveGain.gain.setTargetAtTime(2.1, now, 0.015);
      this.driveShaper.curve = this.crunchCurve;
      this.postAmpGain.gain.setTargetAtTime(0.55, now, 0.015);
    } else {
      this.preDriveGain.gain.setTargetAtTime(1.1, now, 0.015);
      this.driveShaper.curve = this.cleanCurve;
      this.postAmpGain.gain.setTargetAtTime(0.85, now, 0.015);
    }
  }

  setMixer(mixer: StudioMixerState, hasTrack: boolean): void {
    const now = this.ctx.currentTime;
    this.trackGainNode.gain.setTargetAtTime(
      Math.max(0, Math.min(1, mixer.trackVolume)),
      now,
      0.015,
    );
    this.guitarGainNode.gain.setTargetAtTime(
      Math.max(0, Math.min(1, mixer.guitarVolume)),
      now,
      0.015,
    );
    this.backingGainNode.gain.setTargetAtTime(
      mixer.backingEnabled ? 1 : 0,
      now,
      0.015,
    );
    this.setTone(mixer.tone);

    if (this.trackPanNode && this.guitarPanNode) {
      const split = mixer.stereoSplit && hasTrack;
      this.trackPanNode.pan.setTargetAtTime(split ? -0.55 : 0, now, 0.02);
      this.guitarPanNode.pan.setTargetAtTime(split ? 0.55 : 0, now, 0.02);
    }
  }

  scheduleBass(freq: number, startTime: number, duration: number): void {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, startTime);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.18, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.max(0.05, duration));
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.backingGainNode);
    osc.start(startTime);
    osc.stop(startTime + Math.max(0.06, duration) + 0.03);
  }

  scheduleKick(startTime: number): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, startTime);
    osc.frequency.exponentialRampToValueAtTime(45, startTime + 0.11);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.28, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.16);
    osc.connect(gain);
    gain.connect(this.backingGainNode);
    osc.start(startTime);
    osc.stop(startTime + 0.18);
  }

  scheduleSnare(startTime: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1800, startTime);
    filter.Q.setValueAtTime(0.9, startTime);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.12, startTime + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.11);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.backingGainNode);
    src.start(startTime);
  }

  /**
   * PeriodicWave fallback if AudioWorklet is unavailable in the runtime.
   */
  scheduleFallbackPluck(
    freq: number,
    startTime: number,
    durationSec: number,
    bendSemitones = 0,
    vibrato = false,
  ): void {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.setPeriodicWave(this.fallbackWave);
    osc.frequency.setValueAtTime(freq, startTime);

    if (bendSemitones !== 0) {
      const target = freq * Math.pow(2, bendSemitones / 12);
      osc.frequency.linearRampToValueAtTime(
        target,
        startTime + Math.min(0.18, durationSec * 0.45),
      );
    }

    if (vibrato) {
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.frequency.setValueAtTime(5.5, startTime);
      lfoGain.gain.setValueAtTime(3.5, startTime);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      lfo.start(startTime);
      lfo.stop(startTime + durationSec + 0.03);
    }

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(5200, startTime);
    filter.frequency.exponentialRampToValueAtTime(
      1600,
      startTime + Math.min(0.35, durationSec),
    );

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.16, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.guitarInputBus);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.03);
  }

  dispose(): void {
    try {
      this.chorusLfo.stop();
    } catch {
      // ignore
    }
  }
}
