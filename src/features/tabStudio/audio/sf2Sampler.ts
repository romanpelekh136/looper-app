import {
  resolveTabSoundFontPresets,
  selectZoneForNote,
  type ParsedSoundFont,
  type ResolvedTabSoundFontPresets,
  type Sf2Zone,
} from '../../../lib/tab/sf2';
import type { GuitarTone } from '../../../types/tab';

export interface Sf2NoteScheduleOptions {
  velocity: number;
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

interface ActiveVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  lfo?: OscillatorNode;
}

export class Sf2GuitarSampler {
  private readonly sf: ParsedSoundFont;
  readonly resolved: ResolvedTabSoundFontPresets;
  private readonly zoneBufferCache = new Map<string, AudioBuffer>();
  private readonly activeVoices = new Set<ActiveVoice>();

  constructor(sf: ParsedSoundFont) {
    this.sf = sf;
    this.resolved = resolveTabSoundFontPresets(sf);
  }

  private getOrCreateZoneBuffer(ctx: AudioContext, zone: Sf2Zone): AudioBuffer {
    const key = `${zone.start}:${zone.end}:${zone.sampleRate}`;
    const existing = this.zoneBufferCache.get(key);
    if (existing) return existing;

    const frameCount = Math.max(8, zone.end - zone.start);
    const buffer = ctx.createBuffer(1, frameCount, zone.sampleRate || 44100);
    const channel = buffer.getChannelData(0);
    const pcm = this.sf.samplesPcm;
    const inv = 1 / 32768;

    for (let i = 0; i < frameCount; i++) {
      channel[i] = (pcm[zone.start + i] ?? 0) * inv;
    }

    if (this.zoneBufferCache.size > 256) {
      const oldest = this.zoneBufferCache.keys().next().value;
      if (oldest) this.zoneBufferCache.delete(oldest);
    }
    this.zoneBufferCache.set(key, buffer);
    return buffer;
  }

  isTonePreDistorted(tone: GuitarTone): boolean {
    return this.resolved.tones[tone].preDistorted;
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
    const zone = selectZoneForNote(tonePreset.preset, midiNote, midiVel);
    if (!zone) return;

    const buf = this.getOrCreateZoneBuffer(ctx, zone);
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const pitchOffsetSemis =
      midiNote - zone.rootKey + zone.coarseTune + (zone.fineTune + zone.pitchCorrection) / 100;
    src.playbackRate.setValueAtTime(Math.pow(2, pitchOffsetSemis / 12), startTimeSec);

    const hasValidLoop =
      (zone.sampleModes & 1) !== 0 &&
      zone.endLoop > zone.startLoop + 16 &&
      zone.endLoop <= zone.end;
    if (hasValidLoop) {
      const sr = zone.sampleRate || 44100;
      src.loop = true;
      src.loopStart = (zone.startLoop - zone.start) / sr;
      src.loopEnd = (zone.endLoop - zone.start) / sr;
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

    // Articulation tone & envelope shaping
    const voiceFilter = ctx.createBiquadFilter();
    if (opts.dead) {
      voiceFilter.type = 'bandpass';
      voiceFilter.frequency.setValueAtTime(650, startTimeSec);
      voiceFilter.Q.setValueAtTime(1.2, startTimeSec);
    } else if (opts.palmMute) {
      voiceFilter.type = 'lowpass';
      voiceFilter.frequency.setValueAtTime(850, startTimeSec);
      voiceFilter.Q.setValueAtTime(0.8, startTimeSec);
    } else if (opts.harmonic) {
      voiceFilter.type = 'highshelf';
      voiceFilter.frequency.setValueAtTime(1600, startTimeSec);
      voiceFilter.gain.setValueAtTime(3.5, startTimeSec);
    } else {
      voiceFilter.type = 'lowpass';
      voiceFilter.frequency.setValueAtTime(12000, startTimeSec);
    }

    const effectiveDur = opts.dead
      ? 0.048
      : opts.palmMute
        ? Math.min(0.16, Math.max(0.08, sustainSec * 0.6))
        : opts.letRing
          ? Math.max(0.6, sustainSec * 1.45)
          : Math.max(0.12, sustainSec);

    const releaseSec = opts.dead
      ? 0.025
      : opts.palmMute
        ? 0.055
        : Math.min(0.32, Math.max(0.07, zone.releaseSec * 0.55));
    const attackSec = opts.legato ? 0.012 : Math.min(0.008, zone.attackSec);
    const baseGain =
      Math.max(0.12, Math.min(1.25, opts.velocity)) *
      zone.attenuationGain *
      (opts.dead ? 0.45 : opts.palmMute ? 0.85 : 0.72);

    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0.0001, startTimeSec);
    envGain.gain.linearRampToValueAtTime(baseGain, startTimeSec + attackSec);

    const stopTime = startTimeSec + effectiveDur + releaseSec;
    if (opts.palmMute || opts.dead) {
      envGain.gain.exponentialRampToValueAtTime(0.0001, startTimeSec + effectiveDur);
    } else {
      const holdEnd = startTimeSec + effectiveDur;
      envGain.gain.setValueAtTime(baseGain * 0.86, holdEnd);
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

    const entry: ActiveVoice = { src, gain: envGain, lfo };
    this.activeVoices.add(entry);
    src.onended = () => {
      this.activeVoices.delete(entry);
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

    const buf = this.getOrCreateZoneBuffer(ctx, zone);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const semis =
      midiNote - zone.rootKey + zone.coarseTune + (zone.fineTune + zone.pitchCorrection) / 100;
    src.playbackRate.setValueAtTime(Math.pow(2, semis / 12), startTimeSec);

    if ((zone.sampleModes & 1) !== 0 && zone.endLoop > zone.startLoop + 16 && zone.endLoop <= zone.end) {
      const sr = zone.sampleRate || 44100;
      src.loop = true;
      src.loopStart = (zone.startLoop - zone.start) / sr;
      src.loopEnd = (zone.endLoop - zone.start) / sr;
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

    const entry: ActiveVoice = { src, gain };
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

    const buf = this.getOrCreateZoneBuffer(ctx, zone);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.32 * zone.attenuationGain, startTimeSec);

    src.connect(gain);
    gain.connect(destBus);
    src.start(startTimeSec);

    const entry: ActiveVoice = { src, gain };
    this.activeVoices.add(entry);
    src.onended = () => {
      this.activeVoices.delete(entry);
    };
  }

  stopAll(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const voices = Array.from(this.activeVoices);
    this.activeVoices.clear();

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
