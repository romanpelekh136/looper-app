import {
  selectZoneForNote,
  selectZonesForNote,
  resolveTabSoundFontPresets,
  type ParsedSoundFont,
  type ResolvedTabSoundFontPresets,
  type Sf2Zone,
} from '../../../lib/tab/sf2';
import type { GuitarTone } from '../../../types/tab';

export interface Sf2NoteScheduleOptions {
  velocity: number;
  stringNumber?: number;
  staccato?: boolean;
  palmMute?: boolean;
  dead?: boolean;
  harmonic?: boolean;
  legato?: boolean;
  letRing?: boolean;
  bendSemitones?: number;
  bendRelease?: boolean;
  vibrato?: boolean;
  slideSemitones?: number;
}

interface CachedZoneAudio {
  buffer: AudioBuffer;
  trimFrames: number;
}

interface ActiveVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  lfo?: OscillatorNode;
  startTimeSec: number;
  stopTimeSec: number;
  stringNumber?: number;
}

export class Sf2GuitarSampler {
  private readonly sf: ParsedSoundFont;
  readonly resolved: ResolvedTabSoundFontPresets;
  private readonly zoneBufferCache = new Map<string, CachedZoneAudio>();
  private readonly activeVoices = new Set<ActiveVoice>();
  private readonly lastVoicesByString = new Map<number, ActiveVoice[]>();

  constructor(sf: ParsedSoundFont) {
    this.sf = sf;
    this.resolved = resolveTabSoundFontPresets(sf);
  }

  private getOrCreateZoneBuffer(ctx: AudioContext, zone: Sf2Zone): CachedZoneAudio {
    const key = `${zone.start}:${zone.end}:${zone.sampleRate}`;
    const existing = this.zoneBufferCache.get(key);
    if (existing) return existing;

    const sr = zone.sampleRate || 44100;
    const rawCount = Math.max(8, zone.end - zone.start);
    const pcm = this.sf.samplesPcm;
    const inv = 1 / 32768;

    // Auto-trim leading silence so real sampled guitars lock tightly to beat transients (~1.8ms pre-roll)
    const scanLimit = Math.min(rawCount, Math.round(sr * 0.08));
    let maxAbs = 0;
    for (let i = 0; i < scanLimit; i++) {
      const a = Math.abs(pcm[zone.start + i] ?? 0);
      if (a > maxAbs) maxAbs = a;
    }
    const thresh = Math.max(260, maxAbs * 0.04);
    let onsetIdx = 0;
    for (let i = 0; i < scanLimit; i++) {
      if (Math.abs(pcm[zone.start + i] ?? 0) >= thresh) {
        onsetIdx = i;
        break;
      }
    }
    const preRollFrames = Math.round(sr * 0.0018);
    const trimFrames =
      onsetIdx > preRollFrames && rawCount - (onsetIdx - preRollFrames) > 64
        ? onsetIdx - preRollFrames
        : 0;

    const frameCount = Math.max(8, rawCount - trimFrames);
    const buffer = ctx.createBuffer(1, frameCount, sr);
    const channel = buffer.getChannelData(0);
    const startOffset = zone.start + trimFrames;

    for (let i = 0; i < frameCount; i++) {
      channel[i] = (pcm[startOffset + i] ?? 0) * inv;
    }

    if (this.zoneBufferCache.size > 256) {
      const oldest = this.zoneBufferCache.keys().next().value;
      if (oldest) this.zoneBufferCache.delete(oldest);
    }

    const cached: CachedZoneAudio = { buffer, trimFrames };
    this.zoneBufferCache.set(key, cached);
    return cached;
  }

  isTonePreDistorted(tone: GuitarTone): boolean {
    return this.resolved.tones[tone].preDistorted;
  }

  private chokeVoice(v: ActiveVoice, atTimeSec: number): void {
    if (atTimeSec <= v.startTimeSec + 0.001 || atTimeSec >= v.stopTimeSec) {
      return;
    }
    try {
      v.gain.gain.cancelScheduledValues(atTimeSec);
      v.gain.gain.setValueAtTime(0.65, atTimeSec);
      v.gain.gain.linearRampToValueAtTime(0.0001, atTimeSec + 0.007);
      v.src.stop(atTimeSec + 0.01);
      v.lfo?.stop(atTimeSec + 0.01);
      v.stopTimeSec = atTimeSec + 0.01;
    } catch {
      // ignore if already stopped
    }
  }

  chokeAllStrings(ctx: AudioContext, atTimeSec: number): void {
    const safeAt = Math.max(ctx.currentTime, atTimeSec);
    for (const [strNum, list] of this.lastVoicesByString.entries()) {
      for (const v of list) {
        this.chokeVoice(v, safeAt);
      }
      this.lastVoicesByString.delete(strNum);
    }
  }

  scheduleGuitarNote(
    ctx: AudioContext,
    destBus: AudioNode,
    tone: GuitarTone,
    midiNote: number,
    startTimeSec: number,
    sustainSec: number,
    opts: Sf2NoteScheduleOptions,
  ): void {
    const tonePreset = this.resolved.tones[tone];
    const midiVel = Math.max(1, Math.min(127, Math.round(opts.velocity * 100)));
    const zones = selectZonesForNote(tonePreset.preset, midiNote, midiVel, 2);
    if (zones.length === 0) return;

    // Monophonic string choking so consecutive frets on the same string never bleed like a piano
    if (opts.stringNumber !== undefined) {
      const prevVoices = this.lastVoicesByString.get(opts.stringNumber);
      if (prevVoices) {
        for (const pv of prevVoices) {
          this.chokeVoice(pv, startTimeSec);
        }
        this.lastVoicesByString.delete(opts.stringNumber);
      }
    }

    const layerMixScale = 1 / Math.sqrt(zones.length);
    const newStringVoices: ActiveVoice[] = [];

    for (const zone of zones) {
      const { buffer: buf, trimFrames } = this.getOrCreateZoneBuffer(ctx, zone);
      const sr = zone.sampleRate || 44100;
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const pitchOffsetSemis =
        midiNote - zone.rootKey + zone.coarseTune + (zone.fineTune + zone.pitchCorrection) / 100;
      src.playbackRate.setValueAtTime(Math.pow(2, pitchOffsetSemis / 12), startTimeSec);

      const adjLoopStart = zone.startLoop - zone.start - trimFrames;
      const adjLoopEnd = zone.endLoop - zone.start - trimFrames;
      const hasValidLoop =
        (zone.sampleModes & 1) !== 0 &&
        adjLoopEnd > adjLoopStart + 16 &&
        adjLoopStart >= 0 &&
        adjLoopEnd <= buf.length;
      if (hasValidLoop) {
        src.loop = true;
        src.loopStart = adjLoopStart / sr;
        src.loopEnd = adjLoopEnd / sr;
      }

      // Bends and slides via sample-accurate detune
      const bendCents = (opts.bendSemitones ?? 0) * 100;
      const slideCents = (opts.slideSemitones ?? 0) * 100;
      if (bendCents !== 0) {
        src.detune.setValueAtTime(0, startTimeSec);
        const peakT = startTimeSec + Math.min(0.16, sustainSec * 0.45);
        src.detune.linearRampToValueAtTime(bendCents, peakT);
        if (opts.bendRelease) {
          src.detune.linearRampToValueAtTime(
            0,
            startTimeSec + Math.min(0.32, sustainSec * 0.85),
          );
        }
      } else if (slideCents !== 0) {
        src.detune.setValueAtTime(0, startTimeSec);
        src.detune.linearRampToValueAtTime(
          slideCents,
          startTimeSec + Math.min(0.22, sustainSec * 0.85),
        );
      }

      // Optional vibrato LFO on detune
      let lfo: OscillatorNode | undefined;
      if (opts.vibrato && !opts.dead && sustainSec >= 0.16) {
        lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.type = 'sine';
        lfo.frequency.setValueAtTime(5.4, startTimeSec);
        lfoGain.gain.setValueAtTime(0, startTimeSec);
        lfoGain.gain.linearRampToValueAtTime(22, startTimeSec + 0.09);
        lfo.connect(lfoGain);
        lfoGain.connect(src.detune);
        lfo.start(startTimeSec);
      }

      // Articulation + SF2 initialFilterFc shaping
      const voiceFilter = ctx.createBiquadFilter();
      if (opts.dead) {
        voiceFilter.type = 'bandpass';
        voiceFilter.frequency.setValueAtTime(820, startTimeSec);
        voiceFilter.Q.setValueAtTime(1.4, startTimeSec);
      } else if (opts.palmMute) {
        voiceFilter.type = 'lowpass';
        voiceFilter.frequency.setValueAtTime(950, startTimeSec);
        voiceFilter.Q.setValueAtTime(1.1, startTimeSec);
      } else if (opts.harmonic) {
        voiceFilter.type = 'highshelf';
        voiceFilter.frequency.setValueAtTime(1800, startTimeSec);
        voiceFilter.gain.setValueAtTime(3.5, startTimeSec);
      } else {
        voiceFilter.type = 'lowpass';
        voiceFilter.frequency.setValueAtTime(
          Math.min(11000, Math.max(800, zone.initialFilterFcHz)),
          startTimeSec,
        );
      }

      const rawLenSec = buf.length / sr;
      const isNaturalLongSample = rawLenSec >= 2.2;

      const effectiveDur = opts.dead
        ? 0.045
        : opts.palmMute
          ? Math.min(0.15, Math.max(0.075, sustainSec * 0.55))
          : opts.staccato
            ? Math.max(0.08, Math.min(0.16, sustainSec * 0.65))
            : opts.letRing
              ? Math.max(0.65, sustainSec * 1.45)
              : Math.max(0.1, sustainSec);

      const releaseSec = opts.dead
        ? 0.02
        : opts.palmMute
          ? 0.035
          : opts.staccato
            ? 0.03
            : opts.letRing
              ? Math.min(0.22, Math.max(0.08, zone.releaseSec * 0.45))
              : 0.045;

      const attackSec = opts.legato ? 0.01 : Math.min(0.004, zone.attackSec);
      const baseGain =
        Math.max(0.12, Math.min(1.25, opts.velocity)) *
        zone.attenuationGain *
        layerMixScale *
        (opts.dead ? 0.52 : opts.palmMute ? 0.85 : 0.78);

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, startTimeSec);
      envGain.gain.linearRampToValueAtTime(baseGain, startTimeSec + attackSec);

      const stopTime = startTimeSec + effectiveDur + releaseSec;
      const holdEnd = startTimeSec + effectiveDur;

      if (opts.palmMute || opts.dead) {
        envGain.gain.exponentialRampToValueAtTime(0.0001, holdEnd + 0.015);
      } else if (isNaturalLongSample && !hasValidLoop) {
        // Real unlooped recording already decays organically: keep clean gate without organ buzz
        envGain.gain.setValueAtTime(baseGain * 0.96, holdEnd);
        envGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);
      } else {
        // Short looped GM sample: shape plucked guitar decay over note sustain so it never holds flat like an organ
        const decayDur = Math.min(2.2, Math.max(0.45, zone.decaySec));
        const targetSustain = Math.max(0.08, Math.min(0.45, zone.sustainGain)) * baseGain;
        const tDecay = Math.min(holdEnd, startTimeSec + attackSec + decayDur);
        const holdGain =
          baseGain *
          Math.pow(
            targetSustain / Math.max(0.001, baseGain),
            Math.max(0, tDecay - (startTimeSec + attackSec)) / decayDur,
          );
        envGain.gain.exponentialRampToValueAtTime(Math.max(0.0005, holdGain), tDecay);
        if (holdEnd > tDecay + 0.005) {
          envGain.gain.setValueAtTime(Math.max(0.0005, holdGain), holdEnd);
        }
        envGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);
      }

      src.connect(voiceFilter);
      voiceFilter.connect(envGain);
      envGain.connect(destBus);

      src.start(startTimeSec);
      src.stop(stopTime + 0.015);
      if (lfo) {
        lfo.stop(stopTime + 0.015);
      }

      const entry: ActiveVoice = {
        src,
        gain: envGain,
        lfo,
        startTimeSec,
        stopTimeSec: stopTime + 0.015,
        stringNumber: opts.stringNumber,
      };
      this.activeVoices.add(entry);
      if (opts.stringNumber !== undefined) {
        newStringVoices.push(entry);
      }
      src.onended = () => {
        this.activeVoices.delete(entry);
        if (entry.stringNumber !== undefined) {
          const list = this.lastVoicesByString.get(entry.stringNumber);
          if (list) {
            const idx = list.indexOf(entry);
            if (idx >= 0) list.splice(idx, 1);
            if (list.length === 0) {
              this.lastVoicesByString.delete(entry.stringNumber);
            }
          }
        }
        try {
          src.disconnect();
          voiceFilter.disconnect();
          envGain.disconnect();
          lfo?.disconnect();
        } catch {
          // ignore
        }
      };
    }

    if (opts.stringNumber !== undefined && newStringVoices.length > 0) {
      this.lastVoicesByString.set(opts.stringNumber, newStringVoices);
    }
  }

  scheduleBackingBass(
    ctx: AudioContext,
    destBus: AudioNode,
    midiNote: number,
    startTimeSec: number,
    durSec: number,
  ): void {
    const bassPreset = this.resolved.bass;
    if (!bassPreset) return;
    const zone = selectZoneForNote(bassPreset, midiNote, 96);
    if (!zone) return;

    const { buffer: buf, trimFrames } = this.getOrCreateZoneBuffer(ctx, zone);
    const sr = zone.sampleRate || 44100;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const semis =
      midiNote - zone.rootKey + zone.coarseTune + (zone.fineTune + zone.pitchCorrection) / 100;
    src.playbackRate.setValueAtTime(Math.pow(2, semis / 12), startTimeSec);

    const adjLoopStart = zone.startLoop - zone.start - trimFrames;
    const adjLoopEnd = zone.endLoop - zone.start - trimFrames;
    if (
      (zone.sampleModes & 1) !== 0 &&
      adjLoopEnd > adjLoopStart + 16 &&
      adjLoopStart >= 0 &&
      adjLoopEnd <= buf.length
    ) {
      src.loop = true;
      src.loopStart = adjLoopStart / sr;
      src.loopEnd = adjLoopEnd / sr;
    }

    const gain = ctx.createGain();
    const peak = 0.28 * zone.attenuationGain;
    gain.gain.setValueAtTime(0.0001, startTimeSec);
    gain.gain.linearRampToValueAtTime(peak, startTimeSec + 0.006);
    gain.gain.setValueAtTime(peak * 0.85, startTimeSec + Math.max(0.05, durSec));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTimeSec + Math.max(0.06, durSec) + 0.06);

    src.connect(gain);
    gain.connect(destBus);
    src.start(startTimeSec);
    src.stop(startTimeSec + Math.max(0.06, durSec) + 0.08);

    const entry: ActiveVoice = {
      src,
      gain,
      startTimeSec,
      stopTimeSec: startTimeSec + Math.max(0.06, durSec) + 0.08,
    };
    this.activeVoices.add(entry);
    src.onended = () => {
      this.activeVoices.delete(entry);
    };
  }

  scheduleBackingDrum(
    ctx: AudioContext,
    destBus: AudioNode,
    midiKey: 36 | 38,
    startTimeSec: number,
  ): void {
    const drumPreset = this.resolved.drums;
    if (!drumPreset) return;
    const zone = selectZoneForNote(drumPreset, midiKey, 100);
    if (!zone) return;

    const { buffer: buf } = this.getOrCreateZoneBuffer(ctx, zone);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.32 * zone.attenuationGain, startTimeSec);

    src.connect(gain);
    gain.connect(destBus);
    src.start(startTimeSec);

    const entry: ActiveVoice = {
      src,
      gain,
      startTimeSec,
      stopTimeSec: startTimeSec + buf.duration,
    };
    this.activeVoices.add(entry);
    src.onended = () => {
      this.activeVoices.delete(entry);
    };
  }

  stopAll(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const voices = Array.from(this.activeVoices);
    this.activeVoices.clear();
    this.lastVoicesByString.clear();

    for (const v of voices) {
      try {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setValueAtTime(Math.max(0.0001, v.gain.gain.value), now);
        v.gain.gain.linearRampToValueAtTime(0.0001, now + 0.015);
        v.src.stop(now + 0.02);
        v.lfo?.stop(now + 0.02);
      } catch {
        // ignore already stopped
      }
    }
  }
}
