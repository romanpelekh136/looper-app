export interface KsPluckMessage {
  type: 'pluck';
  startSample: number;
  freq: number;
  durationSec: number;
  stringNumber?: number;
  stroke?: 'down' | 'up';
  velocity?: number;
  palmMute?: boolean;
  dead?: boolean;
  harmonic?: boolean;
  letRing?: boolean;
  accent?: boolean;
  bendSemitones?: number;
  bendRelease?: boolean;
  vibrato?: boolean;
  slideSemitones?: number;
}

export interface KsStopAllMessage {
  type: 'stopAll';
}

export interface KsChokeAllMessage {
  type: 'chokeAll';
  startSample: number;
}

export type KsWorkletMessage = KsPluckMessage | KsStopAllMessage | KsChokeAllMessage;

export const KS_PROCESSOR_NAME = 'guitar-karplus-strong-processor';

const KS_WORKLET_SOURCE = `
const MAX_VOICES = 16;
const MAX_BUF = 8192;
const MASK = MAX_BUF - 1;

class GuitarKarplusStrongProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = [];
    for (let i = 0; i < MAX_VOICES; i++) {
      this.voices.push({
        active: false,
        stringNumber: 0,
        buf: new Float32Array(MAX_BUF),
        writeIdx: 0,
        lpState: 0,
        apPrevIn: 0,
        apPrevOut: 0,
        dcPrevIn: 0,
        dcPrevOut: 0,
        ageSamples: 0,
        durationSamples: 0,
        baseFreq: 220,
        feedback: 0.996,
        dampG: 0.14,
        gain: 0.3,
        fadeOutMult: 1,
        stopping: false,
        bendRatio: 1,
        bendRelease: false,
        bendEndSamples: 0,
        vibrato: false,
        slideRatio: 1,
        slideStartSamples: 0,
        pluckTension: 0,
        hasTensionDrop: false
      });
    }
    this.pending = [];
    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'stopAll') {
        this.pending.length = 0;
        for (let i = 0; i < MAX_VOICES; i++) {
          if (this.voices[i].active) {
            this.voices[i].stopping = true;
          }
        }
        return;
      }
      if (msg.type === 'pluck' || msg.type === 'chokeAll') {
        if (this.pending.length > 256) this.pending.shift();
        this.pending.push(msg);
      }
    };
  }

  allocateVoice() {
    let oldestIdx = 0;
    let maxAge = -1;
    for (let i = 0; i < MAX_VOICES; i++) {
      if (!this.voices[i].active) return this.voices[i];
      if (this.voices[i].ageSamples > maxAge) {
        maxAge = this.voices[i].ageSamples;
        oldestIdx = i;
      }
    }
    return this.voices[oldestIdx];
  }

  chokeActiveVoices() {
    for (let i = 0; i < MAX_VOICES; i++) {
      if (this.voices[i].active) {
        this.voices[i].stopping = true;
      }
    }
  }

  triggerVoice(msg) {
    const strNum = Number(msg.stringNumber) || 0;
    if (strNum > 0) {
      for (let i = 0; i < MAX_VOICES; i++) {
        if (this.voices[i].active && this.voices[i].stringNumber === strNum) {
          this.voices[i].stopping = true;
        }
      }
    }

    const freq = Math.max(45, Math.min(2400, Number(msg.freq) || 220));
    const baseDelayLen = Math.max(4, Math.min(MAX_BUF - 16, sampleRate / freq));
    const initLen = Math.min(MAX_BUF - 8, Math.ceil(baseDelayLen) + 6);
    const v = this.allocateVoice();

    v.active = true;
    v.stringNumber = strNum;
    v.stopping = false;
    v.fadeOutMult = 1;
    v.ageSamples = 0;
    v.baseFreq = freq;
    v.writeIdx = initLen;
    v.lpState = 0;
    v.apPrevIn = 0;
    v.apPrevOut = 0;
    v.dcPrevIn = 0;
    v.dcPrevOut = 0;

    const durSec = Math.max(0.08, Number(msg.durationSec) || 0.45);
    v.durationSamples = Math.floor(durSec * sampleRate);

    const vel = Math.max(0.1, Math.min(1.3, Number(msg.velocity) || 0.85));
    v.gain = (msg.accent ? 0.34 : 0.27) * vel;

    // Frequency-compensated decay time constant & string-gauge damping
    let tauSec = 2.4 + Math.max(0, strNum - 1) * 0.18;
    let dampG = Math.max(
      0.04,
      Math.min(0.32, 0.05 + (95 / freq) * 0.14 + (strNum >= 4 ? 0.04 : 0)),
    );

    if (msg.dead) {
      tauSec = 0.045;
      dampG = 0.68;
    } else if (msg.palmMute) {
      tauSec = 0.18;
      dampG = 0.56;
    } else if (msg.harmonic) {
      tauSec = 3.8;
      dampG = 0.03;
    } else if (msg.letRing) {
      tauSec = 4.2;
      dampG = Math.max(0.035, dampG * 0.85);
    }

    v.feedback = Math.min(0.9994, Math.exp(-1 / (freq * tauSec)));
    v.dampG = dampG;

    v.hasTensionDrop = !msg.dead && !msg.harmonic && !msg.palmMute;
    v.pluckTension = v.hasTensionDrop ? 0.0045 * vel : 0;

    const bendSemi = Number(msg.bendSemitones) || 0;
    v.bendRatio = bendSemi !== 0 ? Math.pow(2, bendSemi / 12) : 1;
    v.bendRelease = Boolean(msg.bendRelease);
    v.bendEndSamples = Math.min(
      Math.floor(sampleRate * 0.18),
      Math.floor(v.durationSamples * 0.45),
    );

    v.vibrato = Boolean(msg.vibrato);

    const slideSemi = Number(msg.slideSemitones) || 0;
    v.slideRatio = slideSemi !== 0 ? Math.pow(2, slideSemi / 12) : 1;
    v.slideStartSamples = Math.floor(v.durationSamples * 0.45);

    // Seed buffer with shaped zero-mean excitation + pluck & pickup comb filtering
    const buf = v.buf;
    buf.fill(0);
    const raw = new Float32Array(initLen);
    let lp = 0;
    const bright = msg.accent ? 0.34 : Math.max(0.28, Math.min(0.65, 0.62 - vel * 0.2));

    for (let i = 0; i < initLen; i++) {
      if (msg.harmonic) {
        const phase = (2 * Math.PI * i) / baseDelayLen;
        raw[i] = Math.sin(phase) * 0.75 + (Math.random() * 2 - 1) * 0.25;
      } else {
        const white = Math.random() * 2 - 1;
        lp = lp * bright + white * (1 - bright);
        const bodyPulse = i < 24 ? Math.sin((Math.PI * i) / 24) * 0.28 : 0;
        raw[i] = lp + bodyPulse;
      }
    }

    const combOut = new Float32Array(initLen);
    if (msg.harmonic) {
      for (let i = 0; i < initLen; i++) {
        combOut[i] = raw[i];
      }
    } else {
      const pluckOffset = Math.max(2, Math.floor(baseDelayLen * 0.23));
      const pickupRatio = msg.stroke === 'up' ? 0.13 : 0.17;
      const pickupOffset = Math.max(2, Math.floor(baseDelayLen * pickupRatio));
      const c1 = new Float32Array(initLen);

      for (let i = 0; i < initLen; i++) {
        const delayedPluck = i >= pluckOffset ? raw[i - pluckOffset] : 0;
        c1[i] = raw[i] - delayedPluck * 0.85;
      }
      for (let i = 0; i < initLen; i++) {
        const delayedPickup = i >= pickupOffset ? c1[i - pickupOffset] : 0;
        combOut[i] = c1[i] - delayedPickup * 0.65;
      }
    }

    let mean = 0;
    for (let i = 0; i < initLen; i++) {
      mean += combOut[i];
    }
    mean /= Math.max(1, initLen);

    for (let i = 0; i < initLen; i++) {
      buf[i & MASK] = combOut[i] - mean;
    }
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const left = output[0];
    const right = output[1];
    const frames = left.length;
    const blockStart = currentFrame;
    const vibDelaySamples = sampleRate * 0.06;
    const vibRampSamples = sampleRate * 0.14;
    const tensionWindowSamples = sampleRate * 0.16;
    const tensionTauSamples = sampleRate * 0.032;

    for (let i = 0; i < frames; i++) {
      const sampleIndex = blockStart + i;

      while (this.pending.length > 0 && this.pending[0].startSample <= sampleIndex) {
        const nextMsg = this.pending.shift();
        if (nextMsg.type === 'chokeAll') {
          this.chokeActiveVoices();
        } else if (nextMsg.type === 'pluck') {
          this.triggerVoice(nextMsg);
        }
      }

      let mix = 0;

      for (let vIdx = 0; vIdx < MAX_VOICES; vIdx++) {
        const v = this.voices[vIdx];
        if (!v.active) continue;

        let instFreq = v.baseFreq;

        if (v.hasTensionDrop && v.ageSamples < tensionWindowSamples) {
          instFreq *= 1 + v.pluckTension * Math.exp(-v.ageSamples / tensionTauSamples);
        }

        if (v.bendRatio !== 1 && v.bendEndSamples > 0) {
          const p = Math.min(1, v.ageSamples / v.bendEndSamples);
          const smoothP = p * p * (3 - 2 * p);
          if (v.bendRelease && v.ageSamples > v.bendEndSamples) {
            const relP = Math.min(1, (v.ageSamples - v.bendEndSamples) / v.bendEndSamples);
            const smoothRel = relP * relP * (3 - 2 * relP);
            instFreq *= 1 + (v.bendRatio - 1) * (1 - smoothRel);
          } else {
            instFreq *= 1 + (v.bendRatio - 1) * smoothP;
          }
        }

        if (v.slideRatio !== 1 && v.ageSamples > v.slideStartSamples) {
          const rem = Math.max(1, v.durationSamples - v.slideStartSamples);
          const sp = Math.min(1, (v.ageSamples - v.slideStartSamples) / rem);
          instFreq *= 1 + (v.slideRatio - 1) * sp;
        }

        if (v.vibrato && v.ageSamples > vibDelaySamples) {
          const vibEnv = Math.min(1, (v.ageSamples - vibDelaySamples) / vibRampSamples);
          const lfo = Math.sin((2 * Math.PI * 5.2 * v.ageSamples) / sampleRate);
          instFreq *= 1 + 0.0092 * vibEnv * lfo;
        }

        const lpGroupDelay = v.dampG / (1 - v.dampG);
        const totalDelay = Math.max(
          4,
          Math.min(MAX_BUF - 12, sampleRate / instFreq - lpGroupDelay),
        );
        const intDelay = Math.floor(totalDelay - 0.15);
        const frac = Math.max(0.1, Math.min(1.2, totalDelay - intDelay));
        const eta = (1 - frac) / (1 + frac);

        const intSample = v.buf[(v.writeIdx - intDelay) & MASK];
        const apOut = eta * (intSample - v.apPrevOut) + v.apPrevIn;
        v.apPrevIn = intSample;
        v.apPrevOut = apOut;

        // Frequency- & string-compensated 1-pole loop filter
        const filtered = (1 - v.dampG) * apOut + v.dampG * v.lpState;
        v.lpState = filtered;

        // In-loop DC blocker so waveshapers never receive DC offset
        const dcOut = filtered - v.dcPrevIn + 0.994 * v.dcPrevOut;
        v.dcPrevIn = filtered;
        v.dcPrevOut = dcOut;

        const releaseMult =
          v.ageSamples > v.durationSamples ? Math.min(v.feedback, 0.986) : v.feedback;
        v.buf[v.writeIdx & MASK] = dcOut * releaseMult;
        v.writeIdx++;
        v.ageSamples++;

        if (v.stopping) {
          v.fadeOutMult *= 0.992;
        }

        const outSample = dcOut * v.gain * v.fadeOutMult;
        mix += outSample;

        if (
          v.fadeOutMult < 0.0008 ||
          v.ageSamples > v.durationSamples + sampleRate * 0.45
        ) {
          v.active = false;
        }
      }

      const clamped = Math.max(-0.98, Math.min(0.98, mix));
      left[i] = clamped;
      if (right) right[i] = clamped;
    }

    return true;
  }
}

registerProcessor('${KS_PROCESSOR_NAME}', GuitarKarplusStrongProcessor);
`;

const registeredContexts = new WeakSet<AudioContext>();
const pendingRegistrations = new WeakMap<AudioContext, Promise<boolean>>();

/**
 * Registers and instantiates the polyphonic Karplus-Strong AudioWorkletNode
 * for the given AudioContext, returning null if AudioWorklet is unavailable.
 */
export async function createKarplusStrongNode(
  ctx: AudioContext,
): Promise<AudioWorkletNode | null> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return null;
  }

  try {
    if (!registeredContexts.has(ctx)) {
      let regPromise = pendingRegistrations.get(ctx);
      if (!regPromise) {
        const blob = new Blob([KS_WORKLET_SOURCE], {
          type: 'application/javascript',
        });
        const blobUrl = URL.createObjectURL(blob);
        regPromise = ctx.audioWorklet
          .addModule(blobUrl)
          .then(() => {
            registeredContexts.add(ctx);
            return true;
          })
          .catch(() => false)
          .finally(() => {
            URL.revokeObjectURL(blobUrl);
          });
        pendingRegistrations.set(ctx, regPromise);
      }
      const ok = await regPromise;
      if (!ok) return null;
    }

    return new AudioWorkletNode(ctx, KS_PROCESSOR_NAME, {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
  } catch {
    return null;
  }
}
