export type CabinetStyle = '1x12-open' | '4x12-closed';

function toDbGain(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Generates a true minimum-phase 512-sample speaker cabinet impulse response
 * via real-cepstrum Hilbert phase reconstruction.
 * Avoids metallic comb echoes and removes harsh digital distortion fizz.
 */
export function createCabinetIrBuffer(
  ctx: AudioContext,
  style: CabinetStyle,
): AudioBuffer {
  const n = 512;
  const half = n / 2;
  const sr = ctx.sampleRate || 44100;
  const is4x12 = style === '4x12-closed';

  const hpCutoff = is4x12 ? 82 : 92;
  const resFreq = is4x12 ? 105 : 118;
  const resBoostDb = is4x12 ? 4.5 : 3.5;
  const midDipFreq = is4x12 ? 820 : 760;
  const midDipDb = is4x12 ? -3.2 : -1.2;
  const biteFreq = is4x12 ? 2550 : 2900;
  const biteDb = is4x12 ? 5.5 : 3.0;
  const lpCutoff = is4x12 ? 4550 : 5600;

  const mag = new Float64Array(n);
  for (let k = 0; k <= half; k++) {
    const f = Math.max(15, (k * sr) / n);

    // 24 dB/oct cabinet high-pass
    const hpRatio = f / hpCutoff;
    const hp4 = hpRatio * hpRatio * hpRatio * hpRatio;
    const hp = hp4 / (1 + hp4);

    // Enclosure bass resonance
    const resDist = Math.log2(f / resFreq);
    const thump = toDbGain(resBoostDb * Math.exp(-(resDist * resDist) / 0.24));

    // Lower-mid body
    const warmDist = Math.log2(f / 230);
    const warmth = toDbGain(1.8 * Math.exp(-(warmDist * warmDist) / 0.42));

    // Speaker cone mid scoop
    const dipDist = Math.log2(f / midDipFreq);
    const coneDip = toDbGain(midDipDb * Math.exp(-(dipDist * dipDist) / 0.34));

    // Upper-mid guitar presence bite
    const biteDist = Math.log2(f / biteFreq);
    const presence = toDbGain(biteDb * Math.exp(-(biteDist * biteDist) / 0.34));

    // 24 dB/oct speaker treble roll-off (eliminates digital distortion fizz)
    const lpRatio = f / lpCutoff;
    const lp = 1 / (1 + Math.pow(lpRatio, 4.2));

    const val = Math.max(1e-4, hp * thump * warmth * coneDip * presence * lp);
    mag[k] = val;
    if (k > 0 && k < half) {
      mag[n - k] = val;
    }
  }

  // Step 1: log magnitude -> real cepstrum c[m] via inverse DFT
  const logMag = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    logMag[k] = Math.log(Math.max(1e-4, mag[k]));
  }

  const cepstrum = new Float64Array(n);
  const invN = 1 / n;
  for (let m = 0; m < n; m++) {
    let sum = logMag[0] + (m % 2 === 0 ? logMag[half] : -logMag[half]);
    for (let k = 1; k < half; k++) {
      sum += 2 * logMag[k] * Math.cos((2 * Math.PI * k * m) / n);
    }
    cepstrum[m] = sum * invN;
  }

  // Step 2: fold into causal minimum-phase cepstrum
  const minCep = new Float64Array(n);
  minCep[0] = cepstrum[0];
  for (let m = 1; m < half; m++) {
    minCep[m] = 2 * cepstrum[m];
  }
  minCep[half] = cepstrum[half];

  // Step 3: forward DFT of causal cepstrum -> minimum-phase complex spectrum exp(Re + i*Im)
  const specRe = new Float64Array(n);
  const specIm = new Float64Array(n);
  for (let k = 0; k <= half; k++) {
    let re = minCep[0] + (k % 2 === 0 ? minCep[half] : -minCep[half]);
    let im = 0;
    for (let m = 1; m < half; m++) {
      const angle = (2 * Math.PI * k * m) / n;
      re += minCep[m] * Math.cos(angle);
      im -= minCep[m] * Math.sin(angle);
    }
    const amp = Math.exp(re);
    const hRe = amp * Math.cos(im);
    const hIm = amp * Math.sin(im);
    specRe[k] = hRe;
    specIm[k] = hIm;
    if (k > 0 && k < half) {
      specRe[n - k] = hRe;
      specIm[n - k] = -hIm;
    }
  }

  // Step 4: inverse DFT -> causal time-domain minimum-phase FIR
  const ir = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    let sum = specRe[0] + (t % 2 === 0 ? specRe[half] : -specRe[half]);
    for (let k = 1; k < half; k++) {
      const angle = (2 * Math.PI * k * t) / n;
      sum += 2 * (specRe[k] * Math.cos(angle) - specIm[k] * Math.sin(angle));
    }
    let sample = sum * invN;
    if (t >= n - 32) {
      const fade = (n - 1 - t) / 31;
      sample *= fade * fade;
    }
    ir[t] = sample;
  }

  // Normalize RMS energy so switching cabinets preserves balanced output volume
  let energy = 0;
  for (let i = 0; i < n; i++) {
    energy += ir[i] * ir[i];
  }
  const scale = energy > 1e-8 ? 0.85 / Math.sqrt(energy) : 1;
  for (let i = 0; i < n; i++) {
    ir[i] *= scale;
  }

  const buffer = ctx.createBuffer(1, n, sr);
  buffer.copyToChannel(ir, 0);
  return buffer;
}
