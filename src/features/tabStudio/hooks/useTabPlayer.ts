import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  buildCycleTimeline,
  clampSpeed,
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

export interface UseTabPlayerResult {
  isPlaying: boolean;
  playBeatIndex: number | null;
  playheadTrackTimeRef: MutableRefObject<number | null>;
  speed: number;
  mixer: StudioMixerState;
  timeline: CycleTimeline | null;
  isRenderingTrack: boolean;
  trackStatusText: string | null;
  trackError: string | null;
  play: () => Promise<void>;
  stop: () => void;
  togglePlay: () => void;
  auditionEvent: (bar: NormalizedTabBar, eventIndex: number) => void;
  setSpeed: (nextSpeed: number) => void;
  updateMixer: (patch: Partial<StudioMixerState>) => void;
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

  const [isPlaying, setIsPlaying] = useState(false);
  const [playBeatIndex, setPlayBeatIndex] = useState<number | null>(null);
  const [speed, setSpeedState] = useState(1.0);
  const [mixer, setMixer] = useState<StudioMixerState>(DEFAULT_MIXER);
  const [isRenderingTrack, setIsRenderingTrack] = useState(false);
  const [trackStatusText, setTrackStatusText] = useState<string | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);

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
    setIsPlaying(false);
    setPlayBeatIndex(null);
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

  const stop = useCallback(() => {
    playReqSeqRef.current += 1;
    engineRef.current?.stop();
    playheadTrackTimeRef.current = null;
    setIsPlaying(false);
    setPlayBeatIndex(null);
    setIsRenderingTrack(false);
  }, []);

  // Stop when switching away from Tab Studio
  useEffect(() => {
    if (!active && isPlayingRef.current) {
      stop();
    }
  }, [active, stop]);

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

  const play = useCallback(async () => {
    if (!project || !timeline || timeline.bars.length === 0) return;

    const seq = ++playReqSeqRef.current;
    const engine = getEngine();
    engine.stop();
    engine.setMixer(mixer, Boolean(audioSource));

    const backing = await resolveBackingBuffer(timeline, seq);
    if (seq !== playReqSeqRef.current) return;

    await engine.start(timeline, project, backing, (pos) => {
      playheadTrackTimeRef.current = pos.trackTimeSec;
      setPlayBeatIndex(pos.beatIndex);
      onPlayheadTick(pos.barNumber, pos.eventIndex, pos.beatIndex);
    });

    if (seq !== playReqSeqRef.current) {
      engine.stop();
      return;
    }
    setIsPlaying(true);
  }, [
    project,
    timeline,
    getEngine,
    mixer,
    audioSource,
    resolveBackingBuffer,
    onPlayheadTick,
  ]);

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current || isRenderingTrack) {
      stop();
    } else {
      void play();
    }
  }, [stop, play, isRenderingTrack]);

  // Restart seamlessly if user changes selection, speed, or sync points while playing
  const restartKey = useMemo(() => {
    if (!timeline) return '';
    return JSON.stringify({
      bars: timeline.bars.map((b) => b.bar.number),
      speed: timeline.speed,
      region: timeline.renderRegion,
      bpm: studioState?.bpmOverride ?? null,
      src: audioSource,
    });
  }, [timeline, studioState?.bpmOverride, audioSource]);

  const prevRestartKeyRef = useRef(restartKey);
  useEffect(() => {
    if (prevRestartKeyRef.current === restartKey) return;
    prevRestartKeyRef.current = restartKey;
    if (isPlayingRef.current) {
      void play();
    }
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

  return {
    isPlaying,
    playBeatIndex,
    playheadTrackTimeRef,
    speed,
    mixer,
    timeline,
    isRenderingTrack,
    trackStatusText,
    trackError,
    play,
    stop,
    togglePlay,
    auditionEvent,
    setSpeed,
    updateMixer,
  };
}
