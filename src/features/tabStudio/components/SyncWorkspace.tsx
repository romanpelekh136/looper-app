import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  Check,
  FolderOpen,
  MapPin,
  Music,
  Play,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { getWaveformWindow, pickLocalAudioFile } from '../../../lib/api';
import { detectWaveformOnsets } from '../../../lib/tab/onsets';
import {
  computeTwoPointBpm,
  fitViewportToRange,
  shiftSyncPoints,
  upsertSyncPoint,
} from '../../../lib/tab/sync';
import { computeBarTrackSpans } from '../../../lib/tab/timeline';
import { formatTime } from '../../../lib/time';
import { createFullViewport, type TimelineViewport } from '../../../lib/timelineZoom';
import type { Song } from '../../../types';
import type {
  AudioOverviewData,
  AudioSourceKind,
  NormalizedTabProject,
  StudioMixerState,
  StudioSyncPoint,
  StudioState,
  WaveformWindowData,
} from '../../../types/tab';
import { SyncWaveform } from './SyncWaveform';

export interface SyncWorkspaceProps {
  inTauri: boolean;
  project: NormalizedTabProject;
  studioState: StudioState | null;
  selectedBars: number[];
  activeBarNumber: number | null;
  librarySongs: Song[];
  cachedVideoIds: ReadonlySet<string>;
  looperCurrentTime: number;
  looperYoutubeId: string | null;
  audioSource: AudioSourceKind | null;
  overview: AudioOverviewData | null;
  isLoadingOverview: boolean;
  overviewError: string | null;
  mixer: StudioMixerState;
  isPlaying: boolean;
  isRawPreviewPlaying: boolean;
  isRenderingTrack: boolean;
  rawPreviewTimeSec: number | null;
  playheadTrackTimeRef: MutableRefObject<number | null>;
  trackStatusText: string | null;
  trackError: string | null;
  onTogglePlayOverlay: () => void;
  onStartRawPreview: (startSec: number) => void;
  onStopRawPreview: () => void;
  onMixerChange: (patch: Partial<StudioMixerState>) => void;
  onPatchStudioState: (patch: Partial<StudioState>, immediate?: boolean) => void;
  onSelectBar: (barNumber: number) => void;
  onDonePractice: () => void;
}

function basenameOf(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function SyncWorkspace({
  inTauri,
  project,
  studioState,
  selectedBars,
  activeBarNumber,
  librarySongs,
  cachedVideoIds,
  looperCurrentTime,
  looperYoutubeId,
  audioSource,
  overview,
  isLoadingOverview,
  overviewError,
  mixer,
  isPlaying,
  isRawPreviewPlaying,
  isRenderingTrack,
  rawPreviewTimeSec,
  playheadTrackTimeRef,
  trackStatusText,
  trackError,
  onTogglePlayOverlay,
  onStartRawPreview,
  onStopRawPreview,
  onMixerChange,
  onPatchStudioState,
  onSelectBar,
  onDonePractice,
}: SyncWorkspaceProps) {
  const syncPoints = useMemo(
    () => studioState?.syncPoints ?? [],
    [studioState?.syncPoints],
  );
  const effectiveBpm = studioState?.bpmOverride ?? project.tempo;

  const [bpmInput, setBpmInput] = useState(() => effectiveBpm.toFixed(2));
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [previewCursorSec, setPreviewCursorSec] = useState(0);
  const [viewport, setViewport] = useState<TimelineViewport>(() =>
    createFullViewport(overview?.durationSec ?? 0),
  );
  const [windowData, setWindowData] = useState<WaveformWindowData | null>(null);
  const [isLoadingWindow, setIsLoadingWindow] = useState(false);

  const windowReqSeqRef = useRef(0);
  const lastFitKeyRef = useRef<string>('');

  useEffect(() => {
    setBpmInput(effectiveBpm.toFixed(2));
  }, [effectiveBpm, project.id]);

  // Fit initial viewport around active cycle bars when overview finishes loading for a track/tab
  useEffect(() => {
    if (!overview || overview.durationSec <= 0) {
      setViewport(createFullViewport(0));
      setWindowData(null);
      return;
    }
    const key = `${project.id}|${overview.sourceKey}`;
    if (lastFitKeyRef.current === key) return;
    lastFitKeyRef.current = key;

    const spans = computeBarTrackSpans(
      project.bars,
      syncPoints,
      studioState?.bpmOverride,
    );
    const selSet = new Set(selectedBars);
    const selSpans = spans.filter((s) => selSet.has(s.barNumber));
    const first = selSpans[0] ?? spans[0];
    const last = selSpans[selSpans.length - 1] ?? spans[spans.length - 1];

    if (first && last && syncPoints.length > 0) {
      setViewport(
        fitViewportToRange(
          overview.durationSec,
          first.trackStartSec,
          last.trackEndSec,
          0.2,
        ),
      );
      setPreviewCursorSec(Math.max(0, first.trackStartSec - 2));
    } else {
      setViewport(createFullViewport(overview.durationSec));
      setPreviewCursorSec(0);
    }
  }, [overview, project.id, project.bars, syncPoints, studioState?.bpmOverride, selectedBars]);

  // Debounced hi-res window peak fetch when zoomed in (< 48s window)
  useEffect(() => {
    if (!inTauri || !audioSource || !overview || overview.durationSec <= 0) {
      setWindowData(null);
      return;
    }
    const span = viewport.viewEndSec - viewport.viewStartSec;
    if (span <= 0 || span > 48) {
      setWindowData(null);
      return;
    }

    const reqSeq = ++windowReqSeqRef.current;
    const pad = Math.min(4, span * 0.25);
    const reqStart = Math.max(0, viewport.viewStartSec - pad);
    const reqEnd = Math.min(overview.durationSec, viewport.viewEndSec + pad);

    const timer = window.setTimeout(() => {
      setIsLoadingWindow(true);
      void getWaveformWindow(audioSource, reqStart, reqEnd, 1600)
        .then((res) => {
          if (reqSeq === windowReqSeqRef.current) {
            setWindowData(res);
          }
        })
        .catch(() => {
          // Keep overview fallback silently on transient seek failures
        })
        .finally(() => {
          if (reqSeq === windowReqSeqRef.current) {
            setIsLoadingWindow(false);
          }
        });
    }, 120);

    return () => window.clearTimeout(timer);
  }, [inTauri, audioSource, overview, viewport.viewStartSec, viewport.viewEndSec]);

  const onsets = useMemo(() => {
    if (!snapEnabled) return [];
    if (windowData && windowData.peaks.length > 0) {
      return detectWaveformOnsets(
        windowData.peaks,
        windowData.startSec,
        windowData.endSec,
      );
    }
    if (overview && overview.peaks.length > 0 && overview.durationSec > 0) {
      return detectWaveformOnsets(overview.peaks, 0, overview.durationSec, {
        minPeak: 0.16,
      });
    }
    return [];
  }, [snapEnabled, windowData, overview]);

  const spans = useMemo(
    () => computeBarTrackSpans(project.bars, syncPoints, studioState?.bpmOverride),
    [project.bars, syncPoints, studioState?.bpmOverride],
  );

  const selectedYoutubeId =
    studioState?.audioYoutubeId ??
    (!studioState?.audioLocalPath ? project.audio?.youtubeId : undefined) ??
    '';
  const isSelectedYoutubeUncached =
    Boolean(selectedYoutubeId) &&
    !studioState?.audioLocalPath &&
    !cachedVideoIds.has(selectedYoutubeId);

  const anchorBar =
    activeBarNumber ?? selectedBars[0] ?? project.bars[0]?.number ?? 1;

  const updateSyncPoints = useCallback(
    (next: StudioSyncPoint[]) => {
      onPatchStudioState({ syncPoints: next }, false);
    },
    [onPatchStudioState],
  );

  const handleMarkBarHere = useCallback(() => {
    const t =
      isRawPreviewPlaying && rawPreviewTimeSec !== null
        ? rawPreviewTimeSec
        : isPlaying && playheadTrackTimeRef.current !== null
          ? playheadTrackTimeRef.current
          : previewCursorSec;
    const next = upsertSyncPoint(syncPoints, anchorBar, t);
    updateSyncPoints(next);
  }, [
    isRawPreviewPlaying,
    rawPreviewTimeSec,
    isPlaying,
    playheadTrackTimeRef,
    previewCursorSec,
    syncPoints,
    anchorBar,
    updateSyncPoints,
  ]);

  // Keyboard shortcut local to Sync mode: M = anchor active bar at cursor/playhead
  useEffect(() => {
    if (!audioSource) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.code === 'KeyM' && !e.repeat) {
        e.preventDefault();
        handleMarkBarHere();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [audioSource, handleMarkBarHere]);

  const handleSolveTwoPointBpm = () => {
    if (syncPoints.length < 2) return;
    const first = syncPoints[0];
    const last = syncPoints[syncPoints.length - 1];
    const solved = computeTwoPointBpm(
      project.bars,
      first.bar,
      first.timeSec,
      last.bar,
      last.timeSec,
    );
    if (solved !== null) {
      onPatchStudioState({ bpmOverride: solved }, true);
    }
  };

  const commitBpmInput = () => {
    const parsed = Number(bpmInput.trim().replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 20 || parsed > 300) {
      setBpmInput(effectiveBpm.toFixed(2));
      return;
    }
    const rounded = Math.round(parsed * 100) / 100;
    onPatchStudioState({ bpmOverride: rounded }, true);
  };

  const handleSelectLibrarySong = (ytId: string) => {
    if (!ytId) {
      onPatchStudioState(
        { audioYoutubeId: undefined, audioLocalPath: undefined },
        true,
      );
      return;
    }
    onPatchStudioState({ audioYoutubeId: ytId, audioLocalPath: undefined }, true);
    if (cachedVideoIds.has(ytId) && mixer.backingEnabled) {
      onMixerChange({ backingEnabled: false });
    }
  };

  const handlePickLocalAudio = async () => {
    if (!inTauri) return;
    const chosen = await pickLocalAudioFile();
    if (!chosen) return;
    onPatchStudioState(
      { audioLocalPath: chosen, audioYoutubeId: undefined },
      true,
    );
    if (mixer.backingEnabled) {
      onMixerChange({ backingEnabled: false });
    }
  };

  const handleClearAudio = () => {
    onStopRawPreview();
    onPatchStudioState(
      { audioLocalPath: undefined, audioYoutubeId: undefined },
      true,
    );
    if (!mixer.backingEnabled) {
      onMixerChange({ backingEnabled: true });
    }
  };

  return (
    <section className="tab-panel sync-workspace-panel" aria-label="Track waveform sync editor">
      {/* Row 1: Audio Source */}
      <div className="tab-audio-row">
        <div className="tab-transport-group tab-source-controls">
          <Music size={12} className="tab-source-icon" />
          <span className="tab-transport-label">Song Audio:</span>

          <select
            className="tab-source-select"
            value={studioState?.audioLocalPath ? '' : selectedYoutubeId}
            onChange={(e) => handleSelectLibrarySong(e.target.value)}
            aria-label="Select song from library"
          >
            <option value="">-- Choose Library song (or Open File) --</option>
            {librarySongs.map((song) => {
              const isCached = cachedVideoIds.has(song.youtubeId);
              return (
                <option key={song.id} value={song.youtubeId}>
                  {song.title} {isCached ? '[cached]' : '(open in Looper first)'}
                </option>
              );
            })}
          </select>

          <button
            type="button"
            className="micro-btn"
            disabled={!inTauri}
            onClick={() => void handlePickLocalAudio()}
            title="Choose local MP3, WAV, FLAC, or MP4 file from disk"
          >
            <FolderOpen size={11} />
            <span>Open File...</span>
          </button>

          {studioState?.audioLocalPath && (
            <span
              className="tab-local-file-pill mono-num"
              title={studioState.audioLocalPath}
            >
              {basenameOf(studioState.audioLocalPath)}
            </span>
          )}

          {(audioSource || selectedYoutubeId) && (
            <button
              type="button"
              className="micro-btn"
              onClick={handleClearAudio}
              title="Detach song audio"
            >
              <X size={11} />
              <span>Remove</span>
            </button>
          )}
        </div>

        <button
          type="button"
          className="studio-btn is-primary"
          onClick={onDonePractice}
        >
          <Check size={12} />
          <span>Back to Practice</span>
        </button>
      </div>

      {isSelectedYoutubeUncached && (
        <div className="tab-overlay-notice is-warn">
          This Library song is not cached locally yet. Open it once in the Looper tab
          to download it, or choose a local MP3/WAV/FLAC file.
        </div>
      )}

      {(trackError || overviewError) && (
        <div className="tab-overlay-notice is-error" role="alert">
          {trackError ?? overviewError}
        </div>
      )}

      {audioSource && (
        <>
          {/* Row 2: Primary Playback, Pinning & BPM Controls */}
          <div className="tab-audio-row tab-audio-sync-row">
            <div className="tab-transport-group">
              <button
                type="button"
                className={`studio-btn ${isPlaying ? 'is-active' : 'is-primary'}`}
                disabled={isRenderingTrack}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onTogglePlayOverlay();
                }}
                title="Play original song + tab guitar together (Space)"
              >
                {isPlaying ? <Square size={12} /> : <Play size={12} />}
                <span>
                  {isRenderingTrack
                    ? 'Loading...'
                    : isPlaying
                      ? 'Stop'
                      : 'Play Together (Space)'}
                </span>
              </button>

              <button
                type="button"
                className={`micro-btn ${isRawPreviewPlaying ? 'is-active' : ''}`}
                disabled={isRenderingTrack}
                onClick={() => {
                  if (isRawPreviewPlaying) {
                    onStopRawPreview();
                  } else {
                    onStartRawPreview(previewCursorSec);
                  }
                }}
                title="Listen to original track alone starting from teal cursor"
              >
                {isRawPreviewPlaying ? <Square size={11} /> : <Play size={11} />}
                <span>{isRawPreviewPlaying ? 'Stop Track' : 'Listen Track Only'}</span>
              </button>

              <button
                type="button"
                className="micro-btn"
                onClick={handleMarkBarHere}
                title={`Pin Bar ${anchorBar} at current playback or cursor time (Shortcut: M)`}
              >
                <MapPin size={11} />
                <span>Set Bar #{anchorBar} Here (M)</span>
              </button>
            </div>

            <div className="tab-transport-group">
              <span className="tab-transport-label">BPM</span>
              <button
                type="button"
                className="micro-btn"
                onClick={() =>
                  onPatchStudioState(
                    {
                      bpmOverride: Math.max(
                        20,
                        Math.round((effectiveBpm - 0.1) * 100) / 100,
                      ),
                    },
                    true,
                  )
                }
              >
                -0.1
              </button>
              <input
                type="text"
                className="tab-bpm-input mono-num"
                value={bpmInput}
                onChange={(e) => setBpmInput(e.target.value)}
                onBlur={commitBpmInput}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitBpmInput();
                  }
                }}
                aria-label="Track BPM override"
              />
              <button
                type="button"
                className="micro-btn"
                onClick={() =>
                  onPatchStudioState(
                    {
                      bpmOverride: Math.min(
                        300,
                        Math.round((effectiveBpm + 0.1) * 100) / 100,
                      ),
                    },
                    true,
                  )
                }
              >
                +0.1
              </button>

              {studioState?.bpmOverride !== undefined && (
                <button
                  type="button"
                  className="micro-btn"
                  onClick={() => onPatchStudioState({ bpmOverride: undefined }, true)}
                  title={`Reset BPM to ${project.tempo}`}
                >
                  {project.tempo}
                </button>
              )}

              <button
                type="button"
                className="micro-btn"
                disabled={syncPoints.length < 2}
                onClick={handleSolveTwoPointBpm}
                title="Calculate exact song BPM from your pinned bars"
              >
                Auto BPM
              </button>

              <label className="tab-check-label" title="Put original song in left ear and tab guitar in right ear">
                <input
                  type="checkbox"
                  checked={mixer.stereoSplit}
                  onChange={(e) => onMixerChange({ stereoSplit: e.target.checked })}
                />
                <span>Track L / Guitar R</span>
              </label>

              <label className="tab-check-label" title="Magnetic snap to song drum/guitar hits (±60ms)">
                <input
                  type="checkbox"
                  checked={snapEnabled}
                  onChange={(e) => setSnapEnabled(e.target.checked)}
                />
                <span>Snap</span>
              </label>

              {syncPoints.length > 0 && (
                <button
                  type="button"
                  className="micro-btn"
                  onClick={() => updateSyncPoints([])}
                  title="Clear all pinned sync markers"
                >
                  <RotateCcw size={11} />
                  <span>Reset Sync</span>
                </button>
              )}
            </div>
          </div>

          <SyncWaveform
            overview={overview}
            windowData={windowData}
            isLoadingOverview={isLoadingOverview}
            isLoadingWindow={isLoadingWindow}
            bars={project.bars}
            shapes={project.shapes}
            tuning={project.tuning}
            selectedBars={selectedBars}
            activeBarNumber={activeBarNumber}
            syncPoints={syncPoints}
            bpmOverride={studioState?.bpmOverride}
            snapEnabled={snapEnabled}
            onsets={onsets}
            playheadTrackTimeRef={playheadTrackTimeRef}
            previewCursorSec={previewCursorSec}
            isPlayingAny={isPlaying || isRawPreviewPlaying}
            viewport={viewport}
            onViewportChange={setViewport}
            onChangeSyncPoints={updateSyncPoints}
            onSelectPreviewCursor={setPreviewCursorSec}
            onSelectBar={onSelectBar}
          />

          {/* Bottom Fine-Tune Bar */}
          <div className="tab-audio-row tab-audio-sync-row">
            <div className="tab-transport-group">
              <span className="tab-transport-label">Nudge All Bars:</span>
              <div className="tab-nudge-group">
                {[
                  { sec: -0.1, label: '-100ms' },
                  { sec: -0.02, label: '-20ms' },
                  { sec: 0.02, label: '+20ms' },
                  { sec: 0.1, label: '+100ms' },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="micro-btn mono-num"
                    onClick={() =>
                      updateSyncPoints(
                        shiftSyncPoints(syncPoints, anchorBar, spans, item.sec),
                      )
                    }
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {looperYoutubeId && looperCurrentTime > 0 && (
                <button
                  type="button"
                  className="micro-btn"
                  onClick={() => {
                    setPreviewCursorSec(looperCurrentTime);
                    updateSyncPoints(
                      upsertSyncPoint(syncPoints, anchorBar, looperCurrentTime),
                    );
                  }}
                  title={`Anchor Bar ${anchorBar} at Looper position (${formatTime(looperCurrentTime)})`}
                >
                  Use Looper Time ({formatTime(looperCurrentTime)})
                </button>
              )}
            </div>

            {trackStatusText && (
              <span className="tab-render-status mono-num">{trackStatusText}</span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
