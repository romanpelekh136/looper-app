import { parseSoundFont2 } from '../../../lib/tab/sf2';
import { resolveNoteFrequency } from '../../../lib/tab/ticks';
import {
  locateCyclePosition,
  resolveRootBassFreq,
  type CyclePlayheadPosition,
  type CycleTimeline,
  type ScheduledCycleBar,
  type ScheduledCycleEvent,
} from '../../../lib/tab/timeline';
import type {
  NormalizedTabBar,
  NormalizedTabProject,
  StrokeDirection,
  StudioMixerState,
  TabNote,
} from '../../../types/tab';
import { GuitarAmpChain } from './ampChain';
import { createKarplusStrongNode, type KsWorkletMessage } from './ks-worklet';
import { Sf2GuitarSampler } from './sf2Sampler';

export interface BackingBufferInfo {
  buffer: AudioBuffer;
  regionStartSec: number;
  speed: number;
}

const LOOKAHEAD_SEC = 0.14;
const SCHEDULER_INTERVAL_MS = 25;

function strumSpreadFor(noteCount: number, stroke?: StrokeDirection): number {
  if (stroke === 'up') {
    return noteCount >= 4 ? 0.0095 : 0.0075;
  }
  return noteCount >= 4 ? 0.012 : 0.01;
}

function slideSemitonesFor(slide: TabNote['slide']): number {
  if (!slide) return 0;
  if (slide === 'out-down' || slide === 'down') return -2.5;
  if (slide === 'out-up' || slide === 'up') return 2.5;
  return 0;
}

function freqToMidi(freq: number): number {
  return Math.round(69 + 12 * Math.log2(Math.max(20, freq) / 440));
}

export class TabAudioEngine {
  private ctx: AudioContext | null = null;
  private amp: GuitarAmpChain | null = null;
  private ksNode: AudioWorkletNode | null = null;
  private sf2Sampler: Sf2GuitarSampler | null = null;
  private loadedSf2Url: string | null = null;
  private loadedSf2Name: string | null = null;
  private initPromise: Promise<void> | null = null;

  private isPlaying = false;
  private schedulerId: number | null = null;
  private rafId: number | null = null;

  private isRawPreviewPlaying = false;
  private rawPreviewNode: AudioBufferSourceNode | null = null;
  private rawPreviewGain: GainNode | null = null;
  private rawPreviewRafId: number | null = null;
  private rawPreviewStartAudioTime = 0;
  private rawPreviewBaseTrackSec = 0;

  private originAudioTime = 0;
  private startAudioFloor = 0;
  private lastScheduledAbsTime = 0;
  private activeTimeline: CycleTimeline | null = null;
  private activeProject: NormalizedTabProject | null = null;
  private activeBacking: BackingBufferInfo | null = null;
  private activeMixer: StudioMixerState = {
    trackVolume: 0.75,
    guitarVolume: 0.9,
    backingEnabled: true,
    stereoSplit: true,
    tone: 'crunch',
  };

  private scheduledCycles = new Set<number>();
  private activeTrackNodes: Array<{ src: AudioBufferSourceNode; gain: GainNode }> = [];
  private onTickCallback: ((pos: CyclePlayheadPosition) => void) | null = null;

  async ensureReady(): Promise<AudioContext> {
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new Ctx();
      this.amp = new GuitarAmpChain(this.ctx);
      this.amp.setMixer(this.activeMixer, Boolean(this.activeBacking));
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (!this.initPromise && this.ctx && this.amp) {
      const ctxRef = this.ctx;
      const ampRef = this.amp;
      this.initPromise = createKarplusStrongNode(ctxRef).then((node) => {
        if (node) {
          node.connect(ampRef.ksInputBus);
          this.ksNode = node;
        }
      });
    }

    if (this.initPromise) {
      await this.initPromise;
    }

    return this.ctx;
  }

  async loadSoundFontFromUrl(url: string, label: string): Promise<string> {
    if (this.loadedSf2Url === url && this.sf2Sampler) {
      return this.loadedSf2Name ?? label;
    }
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch SoundFont (${res.status})`);
    }
    const buf = await res.arrayBuffer();
    const parsed = parseSoundFont2(buf);
    const sampler = new Sf2GuitarSampler(parsed);
    this.sf2Sampler = sampler;
    this.loadedSf2Url = url;
    this.loadedSf2Name = parsed.name || label;
    return this.loadedSf2Name;
  }

  clearSoundFont(): void {
    if (this.ctx && this.sf2Sampler) {
      this.sf2Sampler.stopAll(this.ctx);
    }
    this.sf2Sampler = null;
    this.loadedSf2Url = null;
    this.loadedSf2Name = null;
  }

  getLoadedSoundFontName(): string | null {
    return this.loadedSf2Name;
  }

  setMixer(mixer: StudioMixerState, hasTrack: boolean): void {
    this.activeMixer = { ...mixer };
    if (this.amp) {
      this.amp.setMixer(this.activeMixer, hasTrack);
    }
  }

  async decodeAudioFromUrl(url: string): Promise<AudioBuffer> {
    const ctx = await this.ensureReady();
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch rendered audio (${res.status})`);
    }
    const buf = await res.arrayBuffer();
    return ctx.decodeAudioData(buf);
  }

  private postKs(msg: KsWorkletMessage): void {
    this.ksNode?.port.postMessage(msg);
  }

  private scheduleNotePluck(
    note: TabNote,
    project: NormalizedTabProject,
    startTimeSec: number,
    sustainSec: number,
    staccato = false,
    velocityScale = 1,
    stroke?: StrokeDirection,
  ): void {
    if (!this.ctx || !this.amp) return;
    if (note.tie) return;

    const freq = resolveNoteFrequency(
      project.tuning,
      note.s,
      note.f,
      project.capo,
      Boolean(note.harmonic),
    );
    if (freq === null) return;

    const ringDur = Math.max(0.14, sustainSec * 1.05);
    const velocity = (note.ghost ? 0.45 : note.accent ? 1.12 : 0.85) * velocityScale;

    if (this.sf2Sampler) {
      const tone = this.activeMixer.tone;
      const destBus = this.sf2Sampler.isTonePreDistorted(tone)
        ? this.amp.preampedGuitarBus
        : this.amp.guitarInputBus;
      const midiNote = freqToMidi(freq);

      this.sf2Sampler.scheduleGuitarNote(
        this.ctx,
        destBus,
        tone,
        midiNote,
        startTimeSec,
        ringDur,
        {
          velocity,
          stringNumber: note.s,
          stroke,
          staccato,
          palmMute: note.palmMute,
          dead: note.dead,
          harmonic: note.harmonic,
          legato: Boolean(note.hammer || note.pull),
          letRing: note.letRing,
          bendSemitones: note.bend?.semitones ?? 0,
          bendRelease: note.bend?.release ?? false,
          vibrato: note.vibrato,
          slideSemitones: slideSemitonesFor(note.slide),
        },
      );
    } else if (this.ksNode) {
      const startSample = Math.max(
        this.ctx.currentTime * this.ctx.sampleRate,
        startTimeSec * this.ctx.sampleRate,
      );
      this.postKs({
        type: 'pluck',
        startSample: Math.round(startSample),
        freq,
        durationSec: ringDur,
        stringNumber: note.s,
        stroke,
        velocity,
        palmMute: note.palmMute,
        dead: note.dead,
        harmonic: note.harmonic,
        letRing: note.letRing,
        accent: note.accent,
        bendSemitones: note.bend?.semitones ?? 0,
        bendRelease: note.bend?.release ?? false,
        vibrato: note.vibrato,
        slideSemitones: slideSemitonesFor(note.slide),
      });
    } else {
      if (!note.hammer && !note.pull && !note.dead) {
        this.amp.schedulePickTransient(startTimeSec, velocity, stroke === 'up');
      }
      this.amp.scheduleFallbackPluck(
        freq,
        startTimeSec,
        ringDur,
        note.bend?.semitones ?? 0,
        Boolean(note.vibrato),
      );
    }
  }

  private scheduleGuitarEvent(
    evWrapper: ScheduledCycleEvent,
    project: NormalizedTabProject,
    eventAudioTime: number,
  ): void {
    const ev = evWrapper.event;
    if (ev.isRest) {
      if (this.ctx) {
        this.sf2Sampler?.chokeAllStrings(this.ctx, eventAudioTime);
        if (this.ksNode) {
          const startSample = Math.max(
            this.ctx.currentTime * this.ctx.sampleRate,
            eventAudioTime * this.ctx.sampleRate,
          );
          this.postKs({
            type: 'chokeAll',
            startSample: Math.round(startSample),
          });
        }
      }
      return;
    }
    if (ev.isPureTieContinuation || ev.notes.length === 0) return;

    const orderedNotes =
      ev.stroke === 'up'
        ? [...ev.notes].sort((a, b) => a.s - b.s)
        : [...ev.notes].sort((a, b) => b.s - a.s);

    const spread = strumSpreadFor(orderedNotes.length, ev.stroke);
    const isStaccato = Boolean(
      ev.durationTicks <= 480 && ev.notes.some((n) => n.accent && !n.letRing),
    );

    orderedNotes.forEach((note, idx) => {
      const microJitter = idx > 0 ? (((idx * 17) % 3) - 1) * 0.0012 : 0;
      const pluckTime = Math.max(eventAudioTime, eventAudioTime + idx * spread + microJitter);
      const velocityScale = idx === 0 ? 1.04 : Math.max(0.84, 1 - idx * 0.045);
      this.scheduleNotePluck(
        note,
        project,
        pluckTime,
        evWrapper.sustainRealSec,
        isStaccato,
        velocityScale,
        ev.stroke,
      );
    });
  }

  private scheduleBackingForBar(
    sBar: ScheduledCycleBar,
    project: NormalizedTabProject,
    barAudioStart: number,
    windowStartAbs: number,
    windowEndAbs: number,
  ): void {
    if (!this.ctx || !this.amp || !this.activeMixer.backingEnabled) return;
    if (
      barAudioStart > windowEndAbs ||
      barAudioStart + sBar.cycleDurationRealSec <= windowStartAbs
    ) {
      return;
    }

    const bassFreq = resolveRootBassFreq(sBar.bar, project.tuning, project.capo);
    const bassMidi = freqToMidi(bassFreq);
    const beatsCount = Math.max(1, sBar.bar.timeSignature[0]);
    const beatDur = sBar.cycleDurationRealSec / beatsCount;
    const useSf2Bass = Boolean(this.sf2Sampler?.resolved.bass);
    const useSf2Drums = Boolean(this.sf2Sampler?.resolved.drums);

    for (let i = 0; i < beatsCount * 2; i++) {
      const t = barAudioStart + i * 0.5 * beatDur;
      if (t <= windowStartAbs || t > windowEndAbs) continue;
      const dur = 0.44 * beatDur;
      if (useSf2Bass && this.sf2Sampler) {
        this.sf2Sampler.scheduleBackingBass(
          this.ctx,
          this.amp.backingGainNode,
          bassMidi,
          t,
          dur,
        );
      } else {
        this.amp.scheduleBass(bassFreq, t, dur);
      }
    }

    for (let b = 0; b < beatsCount; b++) {
      const t = barAudioStart + b * beatDur;
      if (t <= windowStartAbs || t > windowEndAbs) continue;
      if (useSf2Drums && this.sf2Sampler) {
        this.sf2Sampler.scheduleBackingDrum(
          this.ctx,
          this.amp.backingGainNode,
          b % 2 === 0 ? 36 : 38,
          t,
        );
      } else if (b % 2 === 0) {
        this.amp.scheduleKick(t);
      } else {
        this.amp.scheduleSnare(t);
      }
    }
  }

  private scheduleTrackForCycle(
    timeline: CycleTimeline,
    cycleStartAudioTime: number,
    backing: BackingBufferInfo,
    minAudioStart: number,
  ): void {
    if (!this.ctx || !this.amp) return;

    for (const run of timeline.trackRuns) {
      if (run.trackEndSec <= backing.regionStartSec + 0.02) {
        continue;
      }

      let runStartAudio = cycleStartAudioTime + run.cycleStartRealSec;
      let offsetInRenderedSec: number;
      let remainingRealDur: number;

      if (run.trackStartSec < backing.regionStartSec) {
        const leadSkipTrackSec = backing.regionStartSec - run.trackStartSec;
        const leadSkipRealSec = leadSkipTrackSec / backing.speed;
        runStartAudio += leadSkipRealSec;
        offsetInRenderedSec = 0;
        remainingRealDur = run.realDurationSec - leadSkipRealSec;
      } else {
        offsetInRenderedSec =
          (run.trackStartSec - backing.regionStartSec) / backing.speed;
        remainingRealDur = run.realDurationSec;
      }

      if (minAudioStart > runStartAudio) {
        const trimSec = minAudioStart - runStartAudio;
        if (trimSec >= remainingRealDur - 0.02) {
          continue;
        }
        runStartAudio += trimSec;
        offsetInRenderedSec += trimSec;
        remainingRealDur -= trimSec;
      }

      if (
        remainingRealDur <= 0.02 ||
        offsetInRenderedSec < 0 ||
        offsetInRenderedSec >= backing.buffer.duration
      ) {
        continue;
      }

      const maxPlayable = backing.buffer.duration - offsetInRenderedSec;
      const playDur = Math.min(remainingRealDur, maxPlayable);
      if (playDur <= 0.02) continue;

      const src = this.ctx.createBufferSource();
      src.buffer = backing.buffer;
      const fadeGain = this.ctx.createGain();
      const fadeSec = Math.min(0.006, playDur * 0.15);

      fadeGain.gain.setValueAtTime(0.0001, runStartAudio);
      fadeGain.gain.linearRampToValueAtTime(1, runStartAudio + fadeSec);
      fadeGain.gain.setValueAtTime(1, runStartAudio + playDur - fadeSec);
      fadeGain.gain.linearRampToValueAtTime(0.0001, runStartAudio + playDur);

      src.connect(fadeGain);
      fadeGain.connect(this.amp.trackGainNode);
      src.start(runStartAudio, offsetInRenderedSec, playDur);

      const entry = { src, gain: fadeGain };
      this.activeTrackNodes.push(entry);
      src.onended = () => {
        const idx = this.activeTrackNodes.indexOf(entry);
        if (idx >= 0) this.activeTrackNodes.splice(idx, 1);
        try {
          src.disconnect();
          fadeGain.disconnect();
        } catch {
          // ignore
        }
      };
    }
  }

  private pumpScheduler = (): void => {
    if (!this.isPlaying || !this.ctx || !this.activeTimeline || !this.activeProject) {
      return;
    }

    const timeline = this.activeTimeline;
    const project = this.activeProject;
    if (timeline.totalRealSec <= 0) return;

    const now = this.ctx.currentTime;
    const horizon = now + LOOKAHEAD_SEC;

    const minCycleIdx = Math.max(
      0,
      Math.floor((this.lastScheduledAbsTime - this.originAudioTime) / timeline.totalRealSec),
    );
    const maxCycleIdx = Math.max(
      0,
      Math.floor((horizon - this.originAudioTime) / timeline.totalRealSec),
    );

    for (let cIdx = minCycleIdx; cIdx <= maxCycleIdx; cIdx++) {
      const cycleStartAudio = this.originAudioTime + cIdx * timeline.totalRealSec;

      if (!this.scheduledCycles.has(cIdx)) {
        this.scheduledCycles.add(cIdx);
        if (this.activeBacking) {
          this.scheduleTrackForCycle(
            timeline,
            cycleStartAudio,
            this.activeBacking,
            cIdx === 0 ? this.startAudioFloor : cycleStartAudio,
          );
        }
      }

      for (const sBar of timeline.bars) {
        this.scheduleBackingForBar(
          sBar,
          project,
          cycleStartAudio + sBar.cycleStartRealSec,
          this.lastScheduledAbsTime,
          horizon,
        );
      }

      for (const evWrapper of timeline.allEvents) {
        const evAudio = cycleStartAudio + evWrapper.cycleStartRealSec;
        if (evAudio > this.lastScheduledAbsTime && evAudio <= horizon) {
          this.scheduleGuitarEvent(evWrapper, project, evAudio);
        }
      }
    }

    this.lastScheduledAbsTime = Math.max(this.lastScheduledAbsTime, horizon);
  };

  private stopActiveTrackNodes(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const nodes = [...this.activeTrackNodes];
    this.activeTrackNodes = [];

    for (const { src, gain } of nodes) {
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0.0001, now + 0.015);
        src.stop(now + 0.02);
      } catch {
        // ignore already stopped
      }
    }
  }

  async startRawPreview(
    buffer: AudioBuffer,
    bufferRegionStartSec: number,
    offsetInBufferSec: number,
    onTimeTick: (trackSec: number) => void,
    onEnded: () => void,
  ): Promise<void> {
    this.stop();
    const ctx = await this.ensureReady();
    if (!this.amp) return;

    this.amp.setMixer(this.activeMixer, false);

    const safeOffset = Math.max(0, Math.min(buffer.duration - 0.05, offsetInBufferSec));
    const playableDur = Math.max(0.05, buffer.duration - safeOffset);
    const startAudio = ctx.currentTime + 0.02;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    const fadeSec = Math.min(0.015, playableDur * 0.2);
    gain.gain.setValueAtTime(0.0001, startAudio);
    gain.gain.linearRampToValueAtTime(1, startAudio + fadeSec);

    src.connect(gain);
    gain.connect(this.amp.trackGainNode);
    src.start(startAudio, safeOffset, playableDur);

    this.isRawPreviewPlaying = true;
    this.rawPreviewNode = src;
    this.rawPreviewGain = gain;
    this.rawPreviewStartAudioTime = startAudio;
    this.rawPreviewBaseTrackSec = bufferRegionStartSec + safeOffset;

    src.onended = () => {
      if (this.rawPreviewNode !== src) return;
      this.stopRawPreview();
      onEnded();
    };

    const tickRaw = () => {
      if (!this.isRawPreviewPlaying || !this.ctx || this.rawPreviewNode !== src) {
        return;
      }
      const elapsed = Math.max(0, this.ctx.currentTime - this.rawPreviewStartAudioTime);
      onTimeTick(this.rawPreviewBaseTrackSec + elapsed);
      this.rawPreviewRafId = window.requestAnimationFrame(tickRaw);
    };
    this.rawPreviewRafId = window.requestAnimationFrame(tickRaw);
  }

  stopRawPreview(): void {
    this.isRawPreviewPlaying = false;
    if (this.rawPreviewRafId !== null) {
      window.cancelAnimationFrame(this.rawPreviewRafId);
      this.rawPreviewRafId = null;
    }
    const src = this.rawPreviewNode;
    const gain = this.rawPreviewGain;
    this.rawPreviewNode = null;
    this.rawPreviewGain = null;

    if (src && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        if (gain) {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(gain.gain.value, now);
          gain.gain.linearRampToValueAtTime(0.0001, now + 0.015);
        }
        src.stop(now + 0.02);
      } catch {
        // ignore already stopped
      }
    }
  }

  async start(
    timeline: CycleTimeline,
    project: NormalizedTabProject,
    backing: BackingBufferInfo | null,
    onTick: (pos: CyclePlayheadPosition) => void,
    startOffsetSec = 0,
  ): Promise<void> {
    this.stop();
    const ctx = await this.ensureReady();

    this.activeTimeline = timeline;
    this.activeProject = project;
    this.activeBacking = backing;
    this.onTickCallback = onTick;
    this.amp?.setMixer(this.activeMixer, Boolean(backing));

    const clampedOffset =
      timeline.totalRealSec > 0
        ? Math.max(0, Math.min(timeline.totalRealSec - 0.001, startOffsetSec))
        : 0;
    const startAudioNow = ctx.currentTime + 0.04;
    this.originAudioTime = startAudioNow - clampedOffset;
    this.startAudioFloor = startAudioNow;
    this.lastScheduledAbsTime = startAudioNow - 1e-6;
    this.scheduledCycles.clear();
    this.isPlaying = true;

    this.pumpScheduler();
    this.schedulerId = window.setInterval(
      this.pumpScheduler,
      SCHEDULER_INTERVAL_MS,
    );

    const tickUi = () => {
      if (!this.isPlaying || !this.ctx || !this.activeTimeline) return;
      const elapsed = Math.max(0, this.ctx.currentTime - this.originAudioTime);
      const pos = locateCyclePosition(this.activeTimeline, elapsed);
      if (pos && this.onTickCallback) {
        this.onTickCallback(pos);
      }
      this.rafId = window.requestAnimationFrame(tickUi);
    };
    this.rafId = window.requestAnimationFrame(tickUi);
  }

  stop(): void {
    this.isPlaying = false;
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.scheduledCycles.clear();
    this.postKs({ type: 'stopAll' });
    if (this.ctx && this.sf2Sampler) {
      this.sf2Sampler.stopAll(this.ctx);
    }
    this.amp?.stopAllScheduled();
    this.stopActiveTrackNodes();
    this.stopRawPreview();
  }

  async auditionEvent(
    bar: NormalizedTabBar,
    eventIndex: number,
    project: NormalizedTabProject,
    speed: number,
  ): Promise<void> {
    const ev = bar.events[eventIndex];
    if (!ev || ev.isRest || ev.notes.length === 0) return;

    const ctx = await this.ensureReady();
    this.amp?.setMixer(this.activeMixer, Boolean(this.activeBacking));

    const barSec = (bar.durationTicks / 960) * (60 / bar.tempo) / Math.max(0.4, speed);
    const sustainSec = Math.max(0.28, (ev.sustainTicks / bar.durationTicks) * barSec);
    const now = ctx.currentTime + 0.01;

    const orderedNotes =
      ev.stroke === 'up'
        ? [...ev.notes].sort((a, b) => a.s - b.s)
        : [...ev.notes].sort((a, b) => b.s - a.s);

    const spread = strumSpreadFor(orderedNotes.length, ev.stroke);
    orderedNotes.forEach((note, idx) => {
      this.scheduleNotePluck(
        note,
        project,
        now + idx * spread,
        sustainSec,
        false,
        1,
        ev.stroke,
      );
    });
  }

  dispose(): void {
    this.stop();
    this.amp?.dispose();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.amp = null;
    this.ksNode = null;
    this.sf2Sampler = null;
    this.loadedSf2Url = null;
    this.loadedSf2Name = null;
    this.initPromise = null;
  }
}
