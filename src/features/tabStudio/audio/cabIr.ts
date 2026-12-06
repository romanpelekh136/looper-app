export type CabinetStyle = '1x12-open' | '4x12-closed';

/**
 * Generates a realistic 2048-sample guitar speaker cabinet impulse response
 * via frequency-domain speaker cone + enclosure sculpting and short early reflections.
 * Eliminates harsh digital distortion fizz while preserving guitar body & bite.
 */
export function createCabinetIrBuffer(
  ctx: AudioContext,
  style: CabinetStyle,
): AudioBuffer {
  const irLen = 2048;
  const sr = ctx.sampleRate || 44100;
  const fftSize = 1024;
  const halfBins = fftSize / 2;
  const mag = new Float32Array(halfBins + 1);

  const is4x12 = style === '4x12-closed';
  const hpCutoff = is4x12 ? 82 : 102;
  const resFreq = is4x12 ? 112 : 138;
  const midDipFreq = is4x12 ? 780 : 920;
  const biteFreq = is4x12 ? 2550 : 2850;
  const lpCutoff = is4x12 ? 4750 : 5400;

  for (let k = 0; k <= halfBins; k++) {
    const f = (k * sr) / fftSize;
    if (f < 25) {
      mag[k] = 0;
      continue;
    }

    // Steep 24dB/oct sub-bass cabinet roll-off
    const hpRatio = f / hpCutoff;
    const hp = (hpRatio * hpRatio * hpRatio * hpRatio) / (1 + hpRatio * hpRatio * hpRatio * hpRatio);

    // Enclosure resonance / speaker thump
    const resDist = Math.log2(f / resFreq);
    const thump = 1 + (is4x12 ? 0.55 : 0.35) * Math.exp(-(resDist * resDist) / 0.28);

    // Lower-mid warmth around 240-290 Hz
    const warmDist = Math.log2(f / 260);
    const warmth = 1 + 0.18 * Math.exp(-(warmDist * warmDist) / 0.45);

    // Subtle cone break-up mid scoop around 780-920 Hz
    const dipDist = Math.log2(f / midDipFreq);
    const coneDip = 1 - (is4x12 ? 0.24 : 0.14) * Math.exp(-(dipDist * dipDist) / 0.32);

    // Upper-mid guitar presence bite around 2.5-2.9 kHz
    const biteDist = Math.log2(f / biteFreq);
    const presence = 1 + (is4x12 ? 0.48 : 0.36) * Math.exp(-(biteDist * biteDist) / 0.36);

    // Steep -24dB/oct speaker treble roll-off above 4.8-5.4 kHz (kills fizz)
    const lpRatio = f / lpCutoff;
    const lp = 1 / (1 + Math.pow(lpRatio, 4.2));

    // Gentle air attenuation
    const air = Math.exp(-f / 14000);

    mag[k] = hp * thump * warmth * coneDip * presence * lp * air;
  }

  // Synthesize minimum-phase-like time kernel via causal + windowed inverse cosine sum
  const kernel = new Float32Array(fftSize);
  const center = 48; // slight pre-ring room for natural phase tail
  const normFactor = 2 / fftSize;

  for (let n = 0; n < fftSize; n++) {
    const tShift = n - center;
    let sum = mag[0] * 0.5;
    for (let k = 1; k < halfBins; k++) {
      const phaseShift = k * 0.018; // subtle dispersion smear across cone breakup
      sum += mag[k] * Math.cos((2 * Math.PI * k * tShift) / fftSize - phaseShift);
    }
    sum += mag[halfBins] * 0.5 * Math.cos(Math.PI * tShift);

    // Asymmetric causal window: sharp onset, smooth 20ms decay
    const w =
      n < center
        ? Math.pow(Math.sin((Math.PI * n) / (2 * center)), 2)
        : Math.exp(-(n - center) / (sr * (is4x12 ? 0.0055 : 0.0042)));
    kernel[n] = sum * normFactor * w;
  }

  // Add subtle early room/mic-baffle reflections for natural acoustic depth
  const ir = new Float32Array(irLen);
  for (let i = 0; i < fftSize; i++) {
    ir[i] += kernel[i];
  }
  const reflections: Array<{ ms: number; gain: number }> = is4x12
    ? [
        { ms: 2.8, gain: 0.14 },
        { ms: 5.9, gain: -0.09 },
        { ms: 10.4, gain: 0.05 },
      ]
    : [
        { ms: 3.4, gain: 0.16 },
        { ms: 7.2, gain: -0.1 },
        { ms: 12.1, gain: 0.06 },
      ];

  for (const ref of reflections) {
    const delaySamp = Math.round((ref.ms / 1000) * sr);
    for (let i = 0; i < 384 && i + delaySamp < irLen; i++) {
      ir[i + delaySamp] += kernel[i] * ref.gain;
    }
  }

  // Normalize RMS energy so switching cabinets maintains consistent loudness
  let energy = 0;
  for (let i = 0; i < irLen; i++) {
    energy += ir[i] * ir[i];
  }
  const scale = energy > 1e-8 ? 0.85 / Math.sqrt(energy) : 1;
  for (let i = 0; i < irLen; i++) {
    ir[i] *= scale;
  }

  const buffer = ctx.createBuffer(1, irLen, sr);
  buffer.copyToChannel(ir, 0);
  return buffer;
}
