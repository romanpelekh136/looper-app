import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  buildCycleTimeline,
  clampSpeed,
  findEventCycleOffsetSec,
  locateCyclePosition,
  type CycleTimeline,
} from '../../../lib/tab/timeline';
import type {
  AudioSourceKind,
  NormalizedTabBar,
  NormalizedTabProject,
  RenderPracticeAudioResult,
  StudioMixerState,
  StudioState,
} from '../../../types/tab';
import { TabAudioEngine, type BackingBufferInfo } from '../audio/engine';

export interface UseTabPlayerOptions {
  inTauri: boolean;
  active: boolean;
  project: NormalizedTabProject | null;
  studioState: StudioState | null;
  selectedBars: number[];
  audioSource: AudioSourceKind | null;
  renderRegionAudio?: (
    source: AudioSourceKind,
    startSec: number,
    endSec: number,
    speed: number,
  ) => Promise<RenderPracticeAudioResult>;
  onPatchStudioState: (patch: Partial<StudioState>, immediate?: boolean) => void;
  onPlayheadTick: (barNumber: number, eventIndex: number, beatIndex: number) => void;
}

export type SoundFontLoadStatus = 'synth' | 'loading' | 'ready' | 'error';

export interface UseTabPlayerResult {
  isPlaying: boolean;
  isRawPreviewPlaying: boolean;
  rawPreviewTimeSec: number | null;
  playBeatIndex: number | null;
  playheadCycleSec: number;
  playheadTrackTimeRef: MutableRefObject<number | null>;
  speed: number;
  mixer: StudioMixerState;
  timeline: CycleTimeline | null;
  isRenderingTrack: boolean;
  trackStatusText: string | null;
  trackError: string | null;
  soundfontStatus: SoundFontLoadStatus;
  soundfontLabel: string | null;
  soundfontError: string | null;
  play: (overrideOffsetSec?: number) => Promise<void>;
  stop: () => void;
  togglePlay: () => void;
  seekToSec: (offsetSec: number) => void;
  seekToBarEvent: (barNumber: number, eventIndex?: number) => void;
  startRawPreview: (startSec: number) => Promise<void>;
  stopRawPreview: () => void;
  auditionEvent: (bar: NormalizedTabBar, eventIndex: number) => void;
  setSpeed: (nextSpeed: number) => void;
  updateMixer: (patch: Partial<StudioMixerState>) => void;
  setSoundFontSource: (entry: { fileName: string; streamUrl: string } | null) => Promise<void>;
}

const DEFAULT_MIXER: StudioMixerState = {
  trackVolume: 0.75,
  guitarVolume: 0.9,
  backingEnabled: true,
  stereoSplit: true,
  tone: 'crunch',
};

export function useTabPlayer({
  inTauri,
  active,
  project,
  studioState,
  selectedBars,
  audioSource,
  renderRegionAudio,
  onPatchStudioState,
  onPlayheadTick,
}: UseTabPlayerOptions): UseTabPlayerResult {
  const engineRef = useRef<TabAudioEngine | null>(null);
  const bufferCacheRef = useRef<Map<string, AudioBuffer>>(new Map());
  const playReqSeqRef = useRef(0);
  const isPlayingRef = useRef(false);
  const playheadTrackTimeRef = useRef<number | null>(null);
  const startOffsetSecRef = useRef(0);
  const activeBackingRef = useRef<{ key: string; backing: BackingBufferInfo | null } | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isRawPreviewPlaying, setIsRawPreviewPlaying] = useState(false);
  const [rawPreviewTimeSec, setRawPreviewTimeSec] = useState<number | null>(null);
  const [playBeatIndex, setPlayBeatIndex] = useState<number | null>(null);
  const [playheadCycleSec, setPlayheadCycleSec] = useState(0);
  const [speed, setSpeedState] = useState(1.0);
  const [mixer, setMixer] = useState<StudioMixerState>(DEFAULT_MIXER);
  const [isRenderingTrack, setIsRenderingTrack] = useState(false);
  const [trackStatusText, setTrackStatusText] = useState<string | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [soundfontStatus, setSoundfontStatus] = useState<SoundFontLoadStatus>('synth');
  const [soundfontLabel, setSoundfontLabel] = useState<string | null>(null);
  const [soundfontError, setSoundfontError] = useState<string | null>(null);
  const sf2LoadSeqRef = useRef(0);

  isPlayingRef.current = isPlaying;

  const getEngine = useCallback(() => {
    if (!engineRef.current) {
      engineRef.current = new TabAudioEngine();
    }
    return engineRef.current;
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Restore speed and mixer when switching tab project
  const lastTabIdRef = useRef<string | null>(null);
  useEffect(() => {
    const tabId = project?.id ?? null;
    if (tabId === lastTabIdRef.current) return;
    lastTabIdRef.current = tabId;

    engineRef.current?.stop();
    playheadTrackTimeRef.current = null;
    startOffsetSecRef.current = 0;
    activeBackingRef.current = null;
    setIsPlaying(false);
    setIsRawPreviewPlaying(false);
    setRawPreviewTimeSec(null);
    setPlayBeatIndex(null);
    setPlayheadCycleSec(0);
    setTrackError(null);
    setTrackStatusText(null);

    if (!project) return;

    const restoredSpeed = clampSpeed(studioState?.speed ?? 1.0);
    const restoredMixer: StudioMixerState = {
      trackVolume: studioState?.mixer?.trackVolume ?? 0.75,
      guitarVolume: studioState?.mixer?.guitarVolume ?? 0.9,
      backingEnabled:
        studioState?.mixer?.backingEnabled ?? !audioSource,
      stereoSplit: studioState?.mixer?.stereoSplit ?? true,
      tone: studioState?.mixer?.tone ?? project.track.tone ?? 'crunch',
    };

    setSpeedState(restoredSpeed);
    setMixer(restoredMixer);
    engineRef.current?.setMixer(restoredMixer, Boolean(audioSource));
  }, [project, studioState, audioSource]);

  const timeline = useMemo(() => {
    if (!project || selectedBars.length === 0) return null;
    return buildCycleTimeline(
      project.bars,
      selectedBars,
      speed,
      studioState?.syncPoints ?? [],
      studioState?.bpmOverride,
    );
  }, [project, selectedBars, speed, studioState?.syncPoints, studioState?.bpmOverride]);

  const barsKey = selectedBars.join(',');
  useEffect(() => {
    startOffsetSecRef.current = 0;
    setPlayheadCycleSec(0);
  }, [barsKey]);

  const restartKey = useMemo(() => {
    if (!timeline) return '';
    return JSON.stringify({
      bars: timeline.bars.map((b) => b.bar.number),
      speed: timeline.speed,
      region: timeline.renderRegion,
      sync: studioState?.syncPoints ?? [],
      bpm: studioState?.bpmOverride ?? null,
      src: audioSource,
    });
  }, [timeline, studioState?.syncPoints, studioState?.bpmOverride, audioSource]);

  const stop = useCallback(() => {
    playReqSeqRef.current += 1;
    engineRef.current?.stop();
    playheadTrackTimeRef.current = null;
    setIsPlaying(false);
    setIsRawPreviewPlaying(false);
    setPlayBeatIndex(null);
    setIsRenderingTrack(false);
  }, []);

  const stopRawPreview = useCallback(() => {
    playReqSeqRef.current += 1;
    engineRef.current?.stopRawPreview();
    playheadTrackTimeRef.current = null;
    setIsRawPreviewPlaying(false);
    setIsRenderingTrack(false);
  }, []);

  const startRawPreview = useCallback(
    async (startSec: number) => {
      if (!audioSource || !inTauri || !renderRegionAudio) return;

      const seq = ++playReqSeqRef.current;
      const engine = getEngine();
      engine.stop();
      setIsPlaying(false);
      setIsRawPreviewPlaying(false);
      setIsRenderingTrack(true);
      setTrackError(null);

      const safeStart = Math.max(0, Math.floor(startSec * 100) / 100);
      const regionEnd = safeStart + 35;

      try {
        const rendered = await renderRegionAudio(audioSource, safeStart, regionEnd, 1.0);
        if (seq !== playReqSeqRef.current) return;

        let decoded = bufferCacheRef.current.get(rendered.streamUrl);
        if (!decoded) {
          decoded = await engine.decodeAudioFromUrl(rendered.streamUrl);
          if (bufferCacheRef.current.size >= 12) {
            const firstKey = bufferCacheRef.current.keys().next().value;
            if (firstKey) bufferCacheRef.current.delete(firstKey);
          }
          bufferCacheRef.current.set(rendered.streamUrl, decoded);
        }
        if (seq !== playReqSeqRef.current) return;

        setIsRawPreviewPlaying(true);
        setRawPreviewTimeSec(safeStart);
        await engine.startRawPreview(
          decoded,
          rendered.regionStartSec,
          Math.max(0, safeStart - rendered.regionStartSec),
          (t) => {
            playheadTrackTimeRef.current = t;
            setRawPreviewTimeSec(t);
          },
          () => {
            if (seq === playReqSeqRef.current) {
              playheadTrackTimeRef.current = null;
              setIsRawPreviewPlaying(false);
            }
          },
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setTrackError(msg);
      } finally {
        if (seq === playReqSeqRef.current) {
          setIsRenderingTrack(false);
        }
      }
    },
    [audioSource, inTauri, renderRegionAudio, getEngine],
  );

  // Stop when switching away from Tab Studio
  useEffect(() => {
    if (!active && (isPlayingRef.current || isRawPreviewPlaying)) {
      stop();
    }
  }, [active, stop, isRawPreviewPlaying]);

  const resolveBackingBuffer = useCallback(
    async (
      tl: CycleTimeline,
      seq: number,
    ): Promise<BackingBufferInfo | null> => {
      if (!audioSource || !inTauri || !renderRegionAudio || !tl.renderRegion) {
        return null;
      }

      setIsRenderingTrack(true);
      setTrackError(null);
      setTrackStatusText(
        `Rendering ${Math.round(tl.speed * 100)}% audio region...`,
      );

      try {
        const rendered = await renderRegionAudio(
          audioSource,
          tl.renderRegion.startSec,
          tl.renderRegion.endSec,
          tl.speed,
        );
        if (seq !== playReqSeqRef.current) return null;

        let decoded = bufferCacheRef.current.get(rendered.streamUrl);
        if (!decoded) {
          decoded = await getEngine().decodeAudioFromUrl(rendered.streamUrl);
          if (bufferCacheRef.current.size >= 12) {
            const firstKey = bufferCacheRef.current.keys().next().value;
            if (firstKey) bufferCacheRef.current.delete(firstKey);
          }
          bufferCacheRef.current.set(rendered.streamUrl, decoded);
        }

        setTrackStatusText(
          `Ready (${rendered.usedFilter}${rendered.cached ? ', cached' : ''})`,
        );
        return {
          buffer: decoded,
          regionStartSec: rendered.regionStartSec,
          speed: rendered.speed,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setTrackError(msg);
        setTrackStatusText(null);
        return null;
      } finally {
        if (seq === playReqSeqRef.current) {
          setIsRenderingTrack(false);
        }
      }
    },
    [audioSource, inTauri, renderRegionAudio, getEngine],
  );

  const play = useCallback(
    async (overrideOffsetSec?: number) => {
      if (!project || !timeline || timeline.bars.length === 0) return;

      const seq = ++playReqSeqRef.current;
      const engine = getEngine();
      engine.stop();
      setIsRawPreviewPlaying(false);
      engine.setMixer(mixer, Boolean(audioSource));

      const rawOffset =
        overrideOffsetSec !== undefined ? overrideOffsetSec : startOffsetSecRef.current;
      const targetOffset =
        timeline.totalRealSec > 0
          ? Math.max(0, Math.min(timeline.totalRealSec - 0.001, rawOffset))
          : 0;

      let backing: BackingBufferInfo | null;
      if (activeBackingRef.current && activeBackingRef.current.key === restartKey) {
        backing = activeBackingRef.current.backing;
      } else {
        backing = await resolveBackingBuffer(timeline, seq);
        if (seq !== playReqSeqRef.current) return;
        activeBackingRef.current = { key: restartKey, backing };
      }

      await engine.start(
        timeline,
        project,
        backing,
        (pos) => {
          startOffsetSecRef.current = pos.cycleElapsedSec;
          setPlayheadCycleSec(pos.cycleElapsedSec);
          playheadTrackTimeRef.current = pos.trackTimeSec;
          setPlayBeatIndex(pos.beatIndex);
          onPlayheadTick(pos.barNumber, pos.eventIndex, pos.beatIndex);
        },
        targetOffset,
      );

      if (seq !== playReqSeqRef.current) {
        engine.stop();
        return;
      }
      setIsPlaying(true);
    },
    [
      project,
      timeline,
      restartKey,
      getEngine,
      mixer,
      audioSource,
      resolveBackingBuffer,
      onPlayheadTick,
    ],
  );

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current || isRenderingTrack) {
      stop();
    } else {
      void play();
    }
  }, [stop, play, isRenderingTrack]);

  const seekToSec = useCallback(
    (offsetSec: number) => {
      if (!timeline || timeline.totalRealSec <= 0) return;
      const clamped = Math.max(
        0,
        Math.min(timeline.totalRealSec - 0.001, offsetSec),
      );
      startOffsetSecRef.current = clamped;
      setPlayheadCycleSec(clamped);
      const pos = locateCyclePosition(timeline, clamped);
      if (pos) {
        playheadTrackTimeRef.current = pos.trackTimeSec;
        setPlayBeatIndex(pos.beatIndex);
        onPlayheadTick(pos.barNumber, pos.eventIndex, pos.beatIndex);
      }
      if (isPlayingRef.current) {
        void play(clamped);
      }
    },
    [timeline, onPlayheadTick, play],
  );

  const seekToBarEvent = useCallback(
    (barNumber: number, eventIndex = 0) => {
      if (!timeline) return;
      const offset = findEventCycleOffsetSec(timeline, barNumber, eventIndex);
      if (offset === null) return;
      seekToSec(offset);
    },
    [timeline, seekToSec],
  );

  // Restart seamlessly if user changes selection, speed, or sync points while playing
  const prevRestartKeyRef = useRef(restartKey);
  useEffect(() => {
    if (prevRestartKeyRef.current === restartKey) return;
    prevRestartKeyRef.current = restartKey;
    if (!isPlayingRef.current) return;
    const timer = window.setTimeout(() => {
      if (isPlayingRef.current) {
        void play();
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [restartKey, play]);

  const auditionEvent = useCallback(
    (bar: NormalizedTabBar, eventIndex: number) => {
      if (!project || isPlayingRef.current) return;
      const engine = getEngine();
      engine.setMixer(mixer, Boolean(audioSource));
      void engine.auditionEvent(bar, eventIndex, project, speed);
    },
    [project, getEngine, mixer, audioSource, speed],
  );

  const setSpeed = useCallback(
    (nextSpeed: number) => {
      const clamped = clampSpeed(nextSpeed);
      setSpeedState(clamped);
      onPatchStudioState({ speed: clamped });
    },
    [onPatchStudioState],
  );

  const updateMixer = useCallback(
    (patch: Partial<StudioMixerState>) => {
      setMixer((prev) => {
        const next: StudioMixerState = { ...prev, ...patch };
        engineRef.current?.setMixer(next, Boolean(audioSource));
        onPatchStudioState({ mixer: next });
        return next;
      });
    },
    [audioSource, onPatchStudioState],
  );

  const setSoundFontSource = useCallback(
    async (entry: { fileName: string; streamUrl: string } | null) => {
      const seq = ++sf2LoadSeqRef.current;
      const engine = getEngine();
      setSoundfontError(null);

      if (!entry) {
        engine.clearSoundFont();
        setSoundfontStatus('synth');
        setSoundfontLabel(null);
        return;
      }

      setSoundfontStatus('loading');
      setSoundfontLabel(entry.fileName);
      try {
        const parsedName = await engine.loadSoundFontFromUrl(
          entry.streamUrl,
          entry.fileName,
        );
        if (seq !== sf2LoadSeqRef.current) return;
        setSoundfontStatus('ready');
        setSoundfontLabel(parsedName);
      } catch (err) {
        if (seq !== sf2LoadSeqRef.current) return;
        engine.clearSoundFont();
        setSoundfontStatus('error');
        setSoundfontError(err instanceof Error ? err.message : String(err));
      }
    },
    [getEngine],
  );

  return {
    isPlaying,
    isRawPreviewPlaying,
    rawPreviewTimeSec,
    playBeatIndex,
    playheadCycleSec,
    playheadTrackTimeRef,
    speed,
    mixer,
    timeline,
    isRenderingTrack,
    trackStatusText,
    trackError,
    soundfontStatus,
    soundfontLabel,
    soundfontError,
    play,
    stop,
    togglePlay,
    seekToSec,
    seekToBarEvent,
    startRawPreview,
    stopRawPreview,
    auditionEvent,
    setSpeed,
    updateMixer,
    setSoundFontSource,
  };
}
