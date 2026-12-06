export interface KsPluckMessage {
  type: 'pluck';
  startSample: number;
  freq: number;
  durationSec: number;
  stringNumber?: number;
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

export type KsWorkletMessage = KsPluckMessage | KsStopAllMessage;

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
        prevOut: 0,
        lpState: 0,
        ageSamples: 0,
        durationSamples: 0,
        baseFreq: 220,
        feedback: 0.996,
        dampAlpha: 0.5,
        gain: 0.3,
        fadeOutMult: 1,
        stopping: false,
        bendRatio: 1,
        bendRelease: false,
        bendEndSamples: 0,
        vibrato: false,
        slideRatio: 1,
        slideStartSamples: 0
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
      if (msg.type === 'pluck') {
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
    const delayLen = Math.max(4, Math.min(MAX_BUF - 8, sampleRate / freq - 0.5));
    const initLen = Math.ceil(delayLen) + 4;
    const v = this.allocateVoice();

    v.active = true;
    v.stringNumber = strNum;
    v.stopping = false;
    v.fadeOutMult = 1;
    v.ageSamples = 0;
    v.baseFreq = freq;
    v.writeIdx = initLen;
    v.prevOut = 0;
    v.lpState = 0;

    const durSec = Math.max(0.08, Number(msg.durationSec) || 0.45);
    v.durationSamples = Math.floor(durSec * sampleRate);

    const vel = Math.max(0.1, Math.min(1.3, Number(msg.velocity) || 0.85));
    v.gain = (msg.accent ? 0.34 : 0.27) * vel;

    if (msg.dead) {
      v.feedback = 0.86;
      v.dampAlpha = 0.72;
    } else if (msg.palmMute) {
      v.feedback = 0.965;
      v.dampAlpha = 0.68;
    } else if (msg.harmonic) {
      v.feedback = 0.9975;
      v.dampAlpha = 0.35;
    } else if (msg.letRing) {
      v.feedback = 0.9972;
      v.dampAlpha = 0.45;
    } else {
      v.feedback = 0.9958;
      v.dampAlpha = 0.48;
    }

    const bendSemi = Number(msg.bendSemitones) || 0;
    v.bendRatio = bendSemi !== 0 ? Math.pow(2, bendSemi / 12) : 1;
    v.bendRelease = Boolean(msg.bendRelease);
    v.bendEndSamples = Math.min(Math.floor(sampleRate * 0.18), Math.floor(v.durationSamples * 0.45));

    v.vibrato = Boolean(msg.vibrato);

    const slideSemi = Number(msg.slideSemitones) || 0;
    v.slideRatio = slideSemi !== 0 ? Math.pow(2, slideSemi / 12) : 1;
    v.slideStartSamples = Math.floor(v.durationSamples * 0.45);

    // Seed buffer with pick-position comb-filtered excitation
    const buf = v.buf;
    buf.fill(0);
    const pickOffset = Math.max(2, Math.floor(delayLen * 0.18));
    let lp = 0;
    const raw = new Float32Array(initLen);

    for (let i = 0; i < initLen; i++) {
      if (msg.harmonic) {
        const phase = (2 * Math.PI * i) / delayLen;
        raw[i] = Math.sin(phase) * 0.75 + (Math.random() * 2 - 1) * 0.25;
      } else {
        const white = Math.random() * 2 - 1;
        const bright = msg.accent ? 0.45 : 0.62;
        lp = lp * bright + white * (1 - bright);
        raw[i] = lp;
      }
    }

    for (let i = 0; i < initLen; i++) {
      const delayed = i >= pickOffset ? raw[i - pickOffset] : 0;
      const sample = msg.harmonic ? raw[i] : (raw[i] - delayed * 0.85);
      buf[i & MASK] = sample;
    }
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const left = output[0];
    const right = output[1];
    const frames = left.length;
    const blockStart = currentFrame;

    for (let i = 0; i < frames; i++) {
      const sampleIndex = blockStart + i;

      while (this.pending.length > 0 && this.pending[0].startSample <= sampleIndex) {
        const nextMsg = this.pending.shift();
        this.triggerVoice(nextMsg);
      }

      let mix = 0;

      for (let vIdx = 0; vIdx < MAX_VOICES; vIdx++) {
        const v = this.voices[vIdx];
        if (!v.active) continue;

        let instFreq = v.baseFreq;

        if (v.bendRatio !== 1 && v.bendEndSamples > 0) {
          const p = Math.min(1, v.ageSamples / v.bendEndSamples);
          if (v.bendRelease && v.ageSamples > v.bendEndSamples) {
            const relP = Math.min(1, (v.ageSamples - v.bendEndSamples) / v.bendEndSamples);
            instFreq *= 1 + (v.bendRatio - 1) * (1 - relP);
          } else {
            instFreq *= 1 + (v.bendRatio - 1) * p;
          }
        }

        if (v.slideRatio !== 1 && v.ageSamples > v.slideStartSamples) {
          const rem = Math.max(1, v.durationSamples - v.slideStartSamples);
          const sp = Math.min(1, (v.ageSamples - v.slideStartSamples) / rem);
          instFreq *= 1 + (v.slideRatio - 1) * sp;
        }

        if (v.vibrato && v.ageSamples > sampleRate * 0.08) {
          const lfo = Math.sin((2 * Math.PI * 5.5 * v.ageSamples) / sampleRate);
          instFreq *= 1 + 0.008 * lfo;
        }

        const delayLen = Math.max(4, Math.min(MAX_BUF - 8, sampleRate / instFreq - 0.5));
        const readPos = v.writeIdx - delayLen;
        const r0 = Math.floor(readPos);
        const frac = readPos - r0;
        const s0 = v.buf[r0 & MASK];
        const s1 = v.buf[(r0 + 1) & MASK];
        const delayed = s0 + (s1 - s0) * frac;

        // Tuned 1-pole KS loop filter (50/50 avg for normal, warmer for muted/dead)
        const a = v.dampAlpha;
        const filtered = a * delayed + (1 - a) * v.prevOut;
        v.prevOut = delayed;

        const releaseMult = v.ageSamples > v.durationSamples ? 0.986 : v.feedback;
        v.buf[v.writeIdx & MASK] = filtered * releaseMult;
        v.writeIdx++;
        v.ageSamples++;

        if (v.stopping) {
          v.fadeOutMult *= 0.992;
        }

        const outSample = delayed * v.gain * v.fadeOutMult;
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
