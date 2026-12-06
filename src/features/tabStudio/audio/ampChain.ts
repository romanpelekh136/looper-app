import type { GuitarTone, StudioMixerState } from '../../../types/tab';
import { createCabinetIrBuffer } from './cabIr';

function makeDriveCurve(amount: number, asymmetry = 0.9): Float32Array<ArrayBuffer> {
  const n = 4096;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  const norm = Math.tanh(amount);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const asym = x >= 0 ? Math.tanh(x * amount) : Math.tanh(x * amount * asymmetry);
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
      const env = attack * Math.pow(1 - t, 3.0);
      const white = (Math.random() * 2 - 1) * env;
      lp = lp * 0.68 + white * 0.32;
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
  readonly preampedGuitarBus: GainNode;
  readonly trackGainNode: GainNode;
  readonly guitarGainNode: GainNode;
  readonly backingGainNode: GainNode;

  private readonly trackPanNode: StereoPannerNode | null;
  private readonly guitarPanNode: StereoPannerNode | null;
  private readonly preLowCut: BiquadFilterNode;
  private readonly preMidPush: BiquadFilterNode;
  private readonly stage1Gain: GainNode;
  private readonly stage1Shaper: WaveShaperNode;
  private readonly interStageDcBlock: BiquadFilterNode;
  private readonly interStageMillerLp: BiquadFilterNode;
  private readonly stage2Gain: GainNode;
  private readonly stage2Shaper: WaveShaperNode;
  private readonly toneBass: BiquadFilterNode;
  private readonly toneMid: BiquadFilterNode;
  private readonly toneTreble: BiquadFilterNode;
  private readonly cabConvolver: ConvolverNode;
  private readonly postAmpGain: GainNode;
  private readonly chorusWetGain: GainNode;
  private readonly reverbWetGain: GainNode;

  private readonly cabIr1x12: AudioBuffer;
  private readonly cabIr4x12: AudioBuffer;
  private readonly cleanCurve: Float32Array<ArrayBuffer>;
  private readonly crunchCurve: Float32Array<ArrayBuffer>;
  private readonly distortionCurve: Float32Array<ArrayBuffer>;
  private readonly noiseBuffer: AudioBuffer;
  private readonly fallbackWave: PeriodicWave;
  private readonly chorusLfo: OscillatorNode;
  private currentCabStyle: '1x12' | '4x12' = '4x12';

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.cleanCurve = makeDriveCurve(1.15, 0.96);
    this.crunchCurve = makeDriveCurve(3.4, 0.88);
    this.distortionCurve = makeDriveCurve(6.2, 0.84);
    this.cabIr1x12 = createCabinetIrBuffer(ctx, '1x12-open');
    this.cabIr4x12 = createCabinetIrBuffer(ctx, '4x12-closed');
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

    // Shared FX send bus (tight compressor -> dry + tone-aware chorus + spring reverb -> guitarGainNode)
    const fxSendBus = ctx.createGain();
    fxSendBus.gain.value = 1.0;

    const ampCompressor = ctx.createDynamicsCompressor();
    ampCompressor.threshold.value = -15;
    ampCompressor.knee.value = 12;
    ampCompressor.ratio.value = 3.0;
    ampCompressor.attack.value = 0.008;
    ampCompressor.release.value = 0.09;
    fxSendBus.connect(ampCompressor);

    // 1) Dual-stage tube preamp + inter-stage DC/Miller filter + 3-band tone stack -> minimum-phase Cabinet IR
    this.guitarInputBus = ctx.createGain();
    this.guitarInputBus.gain.value = 1.0;

    this.preLowCut = ctx.createBiquadFilter();
    this.preLowCut.type = 'highpass';
    this.preLowCut.frequency.value = 125;

    this.preMidPush = ctx.createBiquadFilter();
    this.preMidPush.type = 'peaking';
    this.preMidPush.frequency.value = 950;
    this.preMidPush.Q.value = 0.9;
    this.preMidPush.gain.value = 3.2;

    this.stage1Gain = ctx.createGain();
    this.stage1Shaper = ctx.createWaveShaper();
    this.stage1Shaper.oversample = '4x';

    this.interStageDcBlock = ctx.createBiquadFilter();
    this.interStageDcBlock.type = 'highpass';
    this.interStageDcBlock.frequency.value = 65;

    this.interStageMillerLp = ctx.createBiquadFilter();
    this.interStageMillerLp.type = 'lowpass';
    this.interStageMillerLp.frequency.value = 4900;

    this.stage2Gain = ctx.createGain();
    this.stage2Shaper = ctx.createWaveShaper();
    this.stage2Shaper.oversample = '4x';

    this.toneBass = ctx.createBiquadFilter();
    this.toneBass.type = 'lowshelf';
    this.toneBass.frequency.value = 130;
    this.toneBass.gain.value = 0.5;

    this.toneMid = ctx.createBiquadFilter();
    this.toneMid.type = 'peaking';
    this.toneMid.frequency.value = 650;
    this.toneMid.Q.value = 0.85;
    this.toneMid.gain.value = -0.8;

    this.toneTreble = ctx.createBiquadFilter();
    this.toneTreble.type = 'peaking';
    this.toneTreble.frequency.value = 2700;
    this.toneTreble.Q.value = 0.9;
    this.toneTreble.gain.value = 1.8;

    this.cabConvolver = ctx.createConvolver();
    this.cabConvolver.normalize = false;
    this.cabConvolver.buffer = this.cabIr4x12;

    this.postAmpGain = ctx.createGain();

    this.guitarInputBus.connect(this.preLowCut);
    this.preLowCut.connect(this.preMidPush);
    this.preMidPush.connect(this.stage1Gain);
    this.stage1Gain.connect(this.stage1Shaper);
    this.stage1Shaper.connect(this.interStageDcBlock);
    this.interStageDcBlock.connect(this.interStageMillerLp);
    this.interStageMillerLp.connect(this.stage2Gain);
    this.stage2Gain.connect(this.stage2Shaper);
    this.stage2Shaper.connect(this.toneBass);
    this.toneBass.connect(this.toneMid);
    this.toneMid.connect(this.toneTreble);
    this.toneTreble.connect(this.cabConvolver);
    this.cabConvolver.connect(this.postAmpGain);
    this.postAmpGain.connect(fxSendBus);

    // 2) Preamped guitar bus (for pre-distorted GM SF2 programs 29/30: tight cab polish without double clipping)
    this.preampedGuitarBus = ctx.createGain();
    this.preampedGuitarBus.gain.value = 0.92;

    const polishHp = ctx.createBiquadFilter();
    polishHp.type = 'highpass';
    polishHp.frequency.value = 95;

    const polishPresence = ctx.createBiquadFilter();
    polishPresence.type = 'peaking';
    polishPresence.frequency.value = 2400;
    polishPresence.Q.value = 1.0;
    polishPresence.gain.value = 2.0;

    const polishLp = ctx.createBiquadFilter();
    polishLp.type = 'lowpass';
    polishLp.frequency.value = 5200;

    const preampedCabWet = ctx.createGain();
    preampedCabWet.gain.value = 0.38;
    const preampedCabConvolver = ctx.createConvolver();
    preampedCabConvolver.normalize = false;
    preampedCabConvolver.buffer = this.cabIr4x12;

    const preampedDry = ctx.createGain();
    preampedDry.gain.value = 0.7;

    this.preampedGuitarBus.connect(polishHp);
    polishHp.connect(polishPresence);
    polishPresence.connect(polishLp);
    polishLp.connect(preampedDry);
    preampedDry.connect(fxSendBus);
    polishLp.connect(preampedCabConvolver);
    preampedCabConvolver.connect(preampedCabWet);
    preampedCabWet.connect(fxSendBus);

    // Dry
    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.92;
    ampCompressor.connect(dryGain);
    dryGain.connect(this.guitarGainNode);

    // Subtle chorus (active primarily on Clean tone; off on Crunch/Distortion to prevent comb mud)
    const chorusDelay = ctx.createDelay(0.1);
    chorusDelay.delayTime.value = 0.017;
    this.chorusLfo = ctx.createOscillator();
    this.chorusLfo.type = 'sine';
    this.chorusLfo.frequency.value = 0.8;
    const chorusDepth = ctx.createGain();
    chorusDepth.gain.value = 0.0018;
    this.chorusLfo.connect(chorusDepth);
    chorusDepth.connect(chorusDelay.delayTime);
    this.chorusLfo.start();

    this.chorusWetGain = ctx.createGain();
    this.chorusWetGain.gain.value = 0.0;
    ampCompressor.connect(chorusDelay);
    chorusDelay.connect(this.chorusWetGain);
    this.chorusWetGain.connect(this.guitarGainNode);

    // Short tight studio room/spring reverb
    const reverbConvolver = ctx.createConvolver();
    reverbConvolver.buffer = createSpringReverbBuffer(ctx, 0.9);
    const reverbLowpass = ctx.createBiquadFilter();
    reverbLowpass.type = 'lowpass';
    reverbLowpass.frequency.value = 3000;
    this.reverbWetGain = ctx.createGain();
    this.reverbWetGain.gain.value = 0.08;
    ampCompressor.connect(reverbConvolver);
    reverbConvolver.connect(reverbLowpass);
    reverbLowpass.connect(this.reverbWetGain);
    this.reverbWetGain.connect(this.guitarGainNode);

    this.setTone('crunch');
  }

  setTone(tone: GuitarTone): void {
    const now = this.ctx.currentTime;
    if (tone === 'distortion') {
      if (this.currentCabStyle !== '4x12') {
        this.cabConvolver.buffer = this.cabIr4x12;
        this.currentCabStyle = '4x12';
      }
      this.preLowCut.frequency.setTargetAtTime(155, now, 0.015);
      this.preMidPush.gain.setTargetAtTime(4.5, now, 0.015);
      this.stage1Gain.gain.setTargetAtTime(2.9, now, 0.015);
      this.stage1Shaper.curve = this.distortionCurve;
      this.interStageMillerLp.frequency.setTargetAtTime(4300, now, 0.015);
      this.stage2Gain.gain.setTargetAtTime(1.65, now, 0.015);
      this.stage2Shaper.curve = this.crunchCurve;
      this.toneBass.gain.setTargetAtTime(1.0, now, 0.015);
      this.toneMid.gain.setTargetAtTime(-1.4, now, 0.015);
      this.toneTreble.gain.setTargetAtTime(2.2, now, 0.015);
      this.postAmpGain.gain.setTargetAtTime(0.62, now, 0.015);
      this.chorusWetGain.gain.setTargetAtTime(0.0, now, 0.015);
      this.reverbWetGain.gain.setTargetAtTime(0.06, now, 0.015);
    } else if (tone === 'crunch') {
      if (this.currentCabStyle !== '4x12') {
        this.cabConvolver.buffer = this.cabIr4x12;
        this.currentCabStyle = '4x12';
      }
      this.preLowCut.frequency.setTargetAtTime(125, now, 0.015);
      this.preMidPush.gain.setTargetAtTime(3.2, now, 0.015);
      this.stage1Gain.gain.setTargetAtTime(1.95, now, 0.015);
      this.stage1Shaper.curve = this.crunchCurve;
      this.interStageMillerLp.frequency.setTargetAtTime(4900, now, 0.015);
      this.stage2Gain.gain.setTargetAtTime(1.2, now, 0.015);
      this.stage2Shaper.curve = this.cleanCurve;
      this.toneBass.gain.setTargetAtTime(0.6, now, 0.015);
      this.toneMid.gain.setTargetAtTime(-0.4, now, 0.015);
      this.toneTreble.gain.setTargetAtTime(1.8, now, 0.015);
      this.postAmpGain.gain.setTargetAtTime(0.74, now, 0.015);
      this.chorusWetGain.gain.setTargetAtTime(0.0, now, 0.015);
      this.reverbWetGain.gain.setTargetAtTime(0.08, now, 0.015);
    } else {
      if (this.currentCabStyle !== '1x12') {
        this.cabConvolver.buffer = this.cabIr1x12;
        this.currentCabStyle = '1x12';
      }
      this.preLowCut.frequency.setTargetAtTime(95, now, 0.015);
      this.preMidPush.gain.setTargetAtTime(0.5, now, 0.015);
      this.stage1Gain.gain.setTargetAtTime(1.05, now, 0.015);
      this.stage1Shaper.curve = this.cleanCurve;
      this.interStageMillerLp.frequency.setTargetAtTime(5800, now, 0.015);
      this.stage2Gain.gain.setTargetAtTime(0.95, now, 0.015);
      this.stage2Shaper.curve = this.cleanCurve;
      this.toneBass.gain.setTargetAtTime(0.8, now, 0.015);
      this.toneMid.gain.setTargetAtTime(0.2, now, 0.015);
      this.toneTreble.gain.setTargetAtTime(1.4, now, 0.015);
      this.postAmpGain.gain.setTargetAtTime(0.92, now, 0.015);
      this.chorusWetGain.gain.setTargetAtTime(0.1, now, 0.015);
      this.reverbWetGain.gain.setTargetAtTime(0.14, now, 0.015);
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
