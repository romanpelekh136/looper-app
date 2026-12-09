import type { GuitarTone, StudioMixerState } from '../../../types/tab';
import { createCabinetIrBuffer } from './cabIr';

/**
 * Asymmetric 12AX7 tube triode transfer curve: warmer positive grid compression
 * and softer negative cutoff generate rich even+odd harmonics without digital fizz.
 */
function makeTubeTriodeCurve(
  drive: number,
  bias = 0.14,
): Float32Array<ArrayBuffer> {
  const n = 4096;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);

  const evalStage = (x: number) => {
    const u = x + bias;
    return u >= 0
      ? Math.tanh(u * drive * 1.15)
      : Math.tanh(u * drive * 0.78) * 1.04;
  };

  const zeroOffset = evalStage(0);
  let maxAbs = 1e-4;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const y = evalStage(x) - zeroOffset;
    curve[i] = y;
    const a = Math.abs(y);
    if (a > maxAbs) maxAbs = a;
  }

  const inv = 1 / maxAbs;
  for (let i = 0; i < n; i++) {
    curve[i] *= inv;
  }
  return curve;
}

/**
 * Studio live-room reverb IR with stereo early reflections (8..48ms)
 * followed by a smooth diffused tail.
 */
function createRoomReverbBuffer(
  ctx: AudioContext,
  durationSec: number,
): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const len = Math.floor(sr * durationSec);
  const buf = ctx.createBuffer(2, len, sr);

  const earlyTapsMs = [
    [9.2, 0.55],
    [14.7, -0.44],
    [21.5, 0.38],
    [29.1, -0.31],
    [37.8, 0.24],
    [46.4, -0.18],
  ] as const;

  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);

    for (let tIdx = 0; tIdx < earlyTapsMs.length; tIdx++) {
      const [ms, amp] = earlyTapsMs[tIdx];
      const channelOffsetMs = ch === 1 ? 2.3 + tIdx * 0.4 : 0;
      const samplePos = Math.floor(((ms + channelOffsetMs) / 1000) * sr);
      if (samplePos >= 0 && samplePos < len) {
        data[samplePos] += amp * (ch === 1 && tIdx % 2 === 1 ? -1 : 1);
      }
    }

    let lp = 0;
    const preDelaySamples = Math.floor(sr * 0.014);
    for (let i = preDelaySamples; i < len; i++) {
      const t = (i - preDelaySamples) / Math.max(1, len - preDelaySamples);
      const attack =
        i - preDelaySamples < sr * 0.018
          ? (i - preDelaySamples) / (sr * 0.018)
          : 1;
      const env = attack * Math.pow(1 - t, 3.2) * 0.36;
      const white = (Math.random() * 2 - 1) * env;
      lp = lp * 0.72 + white * 0.28;
      data[i] += lp;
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

function createPickNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const len = Math.max(32, Math.floor(sr * 0.0035));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const env = Math.exp(-i / (sr * 0.0009));
    data[i] = (Math.random() * 2 - 1) * env;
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

function normalizeTrimmedIrBuffer(
  ctx: AudioContext,
  decoded: AudioBuffer,
): AudioBuffer {
  const sr = decoded.sampleRate || ctx.sampleRate || 44100;
  const ch0 = decoded.getChannelData(0);
  const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
  const rawLen = decoded.length;

  let peak = 0;
  for (let i = 0; i < rawLen; i++) {
    const s = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
    const a = Math.abs(s);
    if (a > peak) peak = a;
  }

  const thresh = Math.max(1e-5, peak * 0.01);
  let onset = 0;
  for (let i = 0; i < rawLen; i++) {
    const s = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
    if (Math.abs(s) >= thresh) {
      onset = i;
      break;
    }
  }

  const preRoll = Math.round(sr * 0.0005);
  const start = Math.max(0, onset - preRoll);
  const count = Math.min(8192, Math.max(64, rawLen - start));

  const mono = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    mono[i] = ch1 ? 0.5 * (ch0[start + i] + ch1[start + i]) : ch0[start + i];
  }

  // Smooth 64-sample tail fadeout
  const fadeLen = Math.min(64, count);
  for (let i = 0; i < fadeLen; i++) {
    const idx = count - 1 - i;
    const w = i / fadeLen;
    mono[idx] *= w * w;
  }

  // Match procedural cabIr RMS target (0.85) so swapping IRs preserves calibrated loudness
  let energy = 0;
  for (let i = 0; i < count; i++) {
    energy += mono[i] * mono[i];
  }
  const scale = energy > 1e-8 ? 0.85 / Math.sqrt(energy) : 1;
  for (let i = 0; i < count; i++) {
    mono[i] *= scale;
  }

  const out = ctx.createBuffer(1, count, sr);
  out.copyToChannel(mono, 0);
  return out;
}

export class GuitarAmpChain {
  readonly ctx: AudioContext;
  readonly guitarInputBus: GainNode;
  readonly ksInputBus: GainNode;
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
  private readonly stage2DcBlock: BiquadFilterNode;
  private readonly stage2MillerLp: BiquadFilterNode;
  private readonly stage3Gain: GainNode;
  private readonly stage3Shaper: WaveShaperNode;
  private readonly toneBass: BiquadFilterNode;
  private readonly toneMid: BiquadFilterNode;
  private readonly toneTreble: BiquadFilterNode;
  private readonly cabConvolver: ConvolverNode;
  private readonly preampedCabConvolver: ConvolverNode;
  private readonly postThump: BiquadFilterNode;
  private readonly postPresence: BiquadFilterNode;
  private readonly postAmpGain: GainNode;
  private readonly chorusWetGain: GainNode;
  private readonly reverbWetGain: GainNode;

  private cabIr1x12: AudioBuffer;
  private cabIr4x12: AudioBuffer;
  private readonly cleanCurve: Float32Array<ArrayBuffer>;
  private readonly crunchCurve: Float32Array<ArrayBuffer>;
  private readonly distortionCurve: Float32Array<ArrayBuffer>;
  private readonly powerCurve: Float32Array<ArrayBuffer>;
  private readonly noiseBuffer: AudioBuffer;
  private readonly pickNoiseBuffer: AudioBuffer;
  private readonly fallbackWave: PeriodicWave;
  private readonly chorusLfo: OscillatorNode;
  private currentCabStyle: '1x12' | '4x12' = '4x12';
  private disposed = false;
  private activeScheduledNodes: Array<{ node: AudioScheduledSourceNode; gain: GainNode }> = [];

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.cleanCurve = makeTubeTriodeCurve(1.05, 0.03);
    this.crunchCurve = makeTubeTriodeCurve(2.15, 0.1);
    this.distortionCurve = makeTubeTriodeCurve(3.5, 0.16);
    this.powerCurve = makeTubeTriodeCurve(1.35, 0.06);
    this.cabIr1x12 = createCabinetIrBuffer(ctx, '1x12-open');
    this.cabIr4x12 = createCabinetIrBuffer(ctx, '4x12-closed');
    this.noiseBuffer = createNoiseBuffer(ctx);
    this.pickNoiseBuffer = createPickNoiseBuffer(ctx);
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

    // Shared FX send bus (tight compressor -> dry + chorus + studio room reverb -> peak limiter -> guitarGainNode)
    const fxSendBus = ctx.createGain();
    fxSendBus.gain.value = 1.0;

    const ampCompressor = ctx.createDynamicsCompressor();
    ampCompressor.threshold.value = -12;
    ampCompressor.knee.value = 10;
    ampCompressor.ratio.value = 2.2;
    ampCompressor.attack.value = 0.015;
    ampCompressor.release.value = 0.12;
    fxSendBus.connect(ampCompressor);

    const masterLimiter = ctx.createDynamicsCompressor();
    masterLimiter.threshold.value = -4;
    masterLimiter.knee.value = 4;
    masterLimiter.ratio.value = 12;
    masterLimiter.attack.value = 0.002;
    masterLimiter.release.value = 0.06;
    masterLimiter.connect(this.guitarGainNode);

    // 1) 3-stage cascaded asymmetric 12AX7 tube preamp + 3-band tone stack -> real studio Cabinet IR
    this.guitarInputBus = ctx.createGain();
    this.guitarInputBus.gain.value = 1.0;

    // Single-coil magnetic pickup resonance for Karplus-Strong synth only (SF2 guitars enter guitarInputBus directly)
    this.ksInputBus = ctx.createGain();
    this.ksInputBus.gain.value = 1.0;

    const pickupWarmth = ctx.createBiquadFilter();
    pickupWarmth.type = 'peaking';
    pickupWarmth.frequency.value = 220;
    pickupWarmth.Q.value = 0.8;
    pickupWarmth.gain.value = 1.8;

    const pickupResonance = ctx.createBiquadFilter();
    pickupResonance.type = 'lowpass';
    pickupResonance.frequency.value = 3800;
    pickupResonance.Q.value = 1.6;

    this.ksInputBus.connect(pickupWarmth);
    pickupWarmth.connect(pickupResonance);
    pickupResonance.connect(this.guitarInputBus);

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

    this.stage2DcBlock = ctx.createBiquadFilter();
    this.stage2DcBlock.type = 'highpass';
    this.stage2DcBlock.frequency.value = 70;

    this.stage2MillerLp = ctx.createBiquadFilter();
    this.stage2MillerLp.type = 'lowpass';
    this.stage2MillerLp.frequency.value = 4500;

    this.stage3Gain = ctx.createGain();
    this.stage3Shaper = ctx.createWaveShaper();
    this.stage3Shaper.oversample = '4x';
    this.stage3Shaper.curve = this.powerCurve;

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

    this.postThump = ctx.createBiquadFilter();
    this.postThump.type = 'lowshelf';
    this.postThump.frequency.value = 110;
    this.postThump.gain.value = 1.4;

    this.postPresence = ctx.createBiquadFilter();
    this.postPresence.type = 'peaking';
    this.postPresence.frequency.value = 2300;
    this.postPresence.Q.value = 0.8;
    this.postPresence.gain.value = 1.2;

    this.postAmpGain = ctx.createGain();

    this.guitarInputBus.connect(this.preLowCut);
    this.preLowCut.connect(this.preMidPush);
    this.preMidPush.connect(this.stage1Gain);
    this.stage1Gain.connect(this.stage1Shaper);
    this.stage1Shaper.connect(this.interStageDcBlock);
    this.interStageDcBlock.connect(this.interStageMillerLp);
    this.interStageMillerLp.connect(this.stage2Gain);
    this.stage2Gain.connect(this.stage2Shaper);
    this.stage2Shaper.connect(this.stage2DcBlock);
    this.stage2DcBlock.connect(this.stage2MillerLp);
    this.stage2MillerLp.connect(this.stage3Gain);
    this.stage3Gain.connect(this.stage3Shaper);
    this.stage3Shaper.connect(this.toneBass);
    this.toneBass.connect(this.toneMid);
    this.toneMid.connect(this.toneTreble);
    this.toneTreble.connect(this.cabConvolver);
    this.cabConvolver.connect(this.postThump);
    this.postThump.connect(this.postPresence);
    this.postPresence.connect(this.postAmpGain);
    this.postAmpGain.connect(fxSendBus);

    // 2) Preamped guitar bus (for pre-distorted GM SF2 programs 29/30)
    this.preampedGuitarBus = ctx.createGain();
    this.preampedGuitarBus.gain.value = 0.85;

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
    preampedCabWet.gain.value = 0.44;
    this.preampedCabConvolver = ctx.createConvolver();
    this.preampedCabConvolver.normalize = false;
    this.preampedCabConvolver.buffer = this.cabIr4x12;

    const preampedDry = ctx.createGain();
    preampedDry.gain.value = 0.62;

    this.preampedGuitarBus.connect(polishHp);
    polishHp.connect(polishPresence);
    polishPresence.connect(polishLp);
    polishLp.connect(preampedDry);
    preampedDry.connect(fxSendBus);
    polishLp.connect(this.preampedCabConvolver);
    this.preampedCabConvolver.connect(preampedCabWet);
    preampedCabWet.connect(fxSendBus);

    // Dry
    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.88;
    ampCompressor.connect(dryGain);
    dryGain.connect(masterLimiter);

    // Subtle stereo-style chorus (active primarily on Clean tone)
    const chorusDelay = ctx.createDelay(0.1);
    chorusDelay.delayTime.value = 0.017;
    this.chorusLfo = ctx.createOscillator();
    this.chorusLfo.type = 'sine';
    this.chorusLfo.frequency.value = 0.78;
    const chorusDepth = ctx.createGain();
    chorusDepth.gain.value = 0.0018;
    this.chorusLfo.connect(chorusDepth);
    chorusDepth.connect(chorusDelay.delayTime);
    this.chorusLfo.start();

    this.chorusWetGain = ctx.createGain();
    this.chorusWetGain.gain.value = 0.0;
    ampCompressor.connect(chorusDelay);
    chorusDelay.connect(this.chorusWetGain);
    this.chorusWetGain.connect(masterLimiter);

    // Realistic studio room reverb with early reflections
    const reverbConvolver = ctx.createConvolver();
    reverbConvolver.buffer = createRoomReverbBuffer(ctx, 1.05);
    const reverbLowpass = ctx.createBiquadFilter();
    reverbLowpass.type = 'lowpass';
    reverbLowpass.frequency.value = 3400;
    this.reverbWetGain = ctx.createGain();
    this.reverbWetGain.gain.value = 0.09;
    ampCompressor.connect(reverbConvolver);
    reverbConvolver.connect(reverbLowpass);
    reverbLowpass.connect(this.reverbWetGain);
    this.reverbWetGain.connect(masterLimiter);

    this.setTone('crunch');
    void this.loadStudioCabinetIrs();
  }

  private async loadStudioCabinetIrs(): Promise<void> {
    if (typeof fetch !== 'function') return;

    const loadOne = async (url: string): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(arr);
        return normalizeTrimmedIrBuffer(this.ctx, decoded);
      } catch {
        return null;
      }
    };

    const [ir4x12, irClean] = await Promise.all([
      loadOne('/ir/cab-4x12-v30-sm57.wav'),
      loadOne('/ir/cab-clean-jc-sm7.wav'),
    ]);

    if (this.disposed) return;

    if (ir4x12) {
      this.cabIr4x12 = ir4x12;
      this.preampedCabConvolver.buffer = ir4x12;
      if (this.currentCabStyle === '4x12') {
        this.cabConvolver.buffer = ir4x12;
      }
    }
    if (irClean) {
      this.cabIr1x12 = irClean;
      if (this.currentCabStyle === '1x12') {
        this.cabConvolver.buffer = irClean;
      }
    }
  }

  setTone(tone: GuitarTone): void {
    const now = this.ctx.currentTime;
    if (tone === 'distortion') {
      if (this.currentCabStyle !== '4x12') {
        this.cabConvolver.buffer = this.cabIr4x12;
        this.currentCabStyle = '4x12';
      }
      this.preLowCut.frequency.setTargetAtTime(150, now, 0.015);
      this.preMidPush.gain.setTargetAtTime(3.8, now, 0.015);
      this.stage1Gain.gain.setTargetAtTime(2.05, now, 0.015);
      this.stage1Shaper.curve = this.distortionCurve;
      this.interStageMillerLp.frequency.setTargetAtTime(4000, now, 0.015);
      this.stage2Gain.gain.setTargetAtTime(1.35, now, 0.015);
      this.stage2Shaper.curve = this.crunchCurve;
      this.stage2MillerLp.frequency.setTargetAtTime(3800, now, 0.015);
      this.stage3Gain.gain.setTargetAtTime(1.05, now, 0.015);
      this.stage3Shaper.curve = this.powerCurve;
      this.toneBass.gain.setTargetAtTime(1.0, now, 0.015);
      this.toneMid.gain.setTargetAtTime(-1.3, now, 0.015);
      this.toneTreble.gain.setTargetAtTime(2.1, now, 0.015);
      this.postThump.gain.setTargetAtTime(1.6, now, 0.015);
      this.postPresence.gain.setTargetAtTime(1.5, now, 0.015);
      this.postAmpGain.gain.setTargetAtTime(0.52, now, 0.015);
      this.chorusWetGain.gain.setTargetAtTime(0.0, now, 0.015);
      this.reverbWetGain.gain.setTargetAtTime(0.08, now, 0.015);
    } else if (tone === 'crunch') {
      if (this.currentCabStyle !== '4x12') {
        this.cabConvolver.buffer = this.cabIr4x12;
        this.currentCabStyle = '4x12';
      }
      this.preLowCut.frequency.setTargetAtTime(115, now, 0.015);
      this.preMidPush.gain.setTargetAtTime(2.4, now, 0.015);
      this.stage1Gain.gain.setTargetAtTime(1.38, now, 0.015);
      this.stage1Shaper.curve = this.crunchCurve;
      this.interStageMillerLp.frequency.setTargetAtTime(4900, now, 0.015);
      this.stage2Gain.gain.setTargetAtTime(1.06, now, 0.015);
      this.stage2Shaper.curve = this.cleanCurve;
      this.stage2MillerLp.frequency.setTargetAtTime(4700, now, 0.015);
      this.stage3Gain.gain.setTargetAtTime(0.96, now, 0.015);
      this.stage3Shaper.curve = this.powerCurve;
      this.toneBass.gain.setTargetAtTime(0.6, now, 0.015);
      this.toneMid.gain.setTargetAtTime(-0.3, now, 0.015);
      this.toneTreble.gain.setTargetAtTime(1.7, now, 0.015);
      this.postThump.gain.setTargetAtTime(1.1, now, 0.015);
      this.postPresence.gain.setTargetAtTime(1.2, now, 0.015);
      this.postAmpGain.gain.setTargetAtTime(0.68, now, 0.015);
      this.chorusWetGain.gain.setTargetAtTime(0.04, now, 0.015);
      this.reverbWetGain.gain.setTargetAtTime(0.11, now, 0.015);
    } else {
      if (this.currentCabStyle !== '1x12') {
        this.cabConvolver.buffer = this.cabIr1x12;
        this.currentCabStyle = '1x12';
      }
      this.preLowCut.frequency.setTargetAtTime(85, now, 0.015);
      this.preMidPush.gain.setTargetAtTime(0.2, now, 0.015);
      this.stage1Gain.gain.setTargetAtTime(0.85, now, 0.015);
      this.stage1Shaper.curve = this.cleanCurve;
      this.interStageMillerLp.frequency.setTargetAtTime(5800, now, 0.015);
      this.stage2Gain.gain.setTargetAtTime(0.88, now, 0.015);
      this.stage2Shaper.curve = this.cleanCurve;
      this.stage2MillerLp.frequency.setTargetAtTime(5600, now, 0.015);
      this.stage3Gain.gain.setTargetAtTime(0.88, now, 0.015);
      this.stage3Shaper.curve = this.cleanCurve;
      this.toneBass.gain.setTargetAtTime(0.8, now, 0.015);
      this.toneMid.gain.setTargetAtTime(0.2, now, 0.015);
      this.toneTreble.gain.setTargetAtTime(1.4, now, 0.015);
      this.postThump.gain.setTargetAtTime(0.6, now, 0.015);
      this.postPresence.gain.setTargetAtTime(0.8, now, 0.015);
      this.postAmpGain.gain.setTargetAtTime(0.82, now, 0.015);
      this.chorusWetGain.gain.setTargetAtTime(0.12, now, 0.015);
      this.reverbWetGain.gain.setTargetAtTime(0.15, now, 0.015);
    }
  }

  /**
   * Injects a subtle 2.5ms bandpassed pick-scrape attack pre-amp so plucked notes
   * bite naturally through crunch and distortion.
   */
  schedulePickTransient(
    startTime: number,
    intensity = 0.7,
    isUpstroke = false,
  ): void {
    const safeAmp = Math.max(0.02, Math.min(0.12, 0.065 * intensity));
    const src = this.ctx.createBufferSource();
    src.buffer = this.pickNoiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isUpstroke ? 3900 : 3100, startTime);
    bp.Q.setValueAtTime(1.6, startTime);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(safeAmp, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.003);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.guitarInputBus);
    src.start(startTime);
    src.stop(startTime + 0.004);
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

  private trackScheduledNode(node: AudioScheduledSourceNode, gain: GainNode): void {
    const entry = { node, gain };
    this.activeScheduledNodes.push(entry);
    node.onended = () => {
      const idx = this.activeScheduledNodes.indexOf(entry);
      if (idx >= 0) this.activeScheduledNodes.splice(idx, 1);
      try {
        node.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };
  }

  stopAllScheduled(): void {
    const now = this.ctx.currentTime;
    const items = [...this.activeScheduledNodes];
    this.activeScheduledNodes = [];
    for (const { node, gain } of items) {
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.linearRampToValueAtTime(0.0001, now + 0.012);
        node.stop(now + 0.015);
      } catch {
        // ignore already stopped
      }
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
    this.trackScheduledNode(osc, gain);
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
    this.trackScheduledNode(osc, gain);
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
    this.trackScheduledNode(src, gain);
    src.start(startTime);
    src.stop(startTime + 0.16);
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

    let lfo: OscillatorNode | null = null;
    let lfoGain: GainNode | null = null;
    if (vibrato) {
      lfo = this.ctx.createOscillator();
      lfoGain = this.ctx.createGain();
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
    this.trackScheduledNode(osc, gain);
    if (lfo && lfoGain) {
      this.trackScheduledNode(lfo, lfoGain);
    }
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.03);
  }

  dispose(): void {
    this.disposed = true;
    this.stopAllScheduled();
    try {
      this.chorusLfo.stop();
    } catch {
      // ignore
    }
  }
}
