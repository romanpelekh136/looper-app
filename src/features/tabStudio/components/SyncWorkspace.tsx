import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  Check,
  FolderOpen,
  Hand,
  MapPin,
  Music,
  Play,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { getWaveformWindow, pickLocalAudioFile } from '../../../lib/api';
import { detectWaveformOnsets } from '../../../lib/tab/onsets';
import {
  computeTwoPointBpm,
  fitViewportToRange,
  shiftSyncPoints,
  tapTimesToSyncPoints,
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
  const availableBars = useMemo(
    () => project.bars.map((b) => b.number),
    [project.bars],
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

  const [tapMode, setTapMode] = useState(false);
  const [tapTimes, setTapTimes] = useState<number[]>([]);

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

  const handleTapDownbeat = useCallback(() => {
    const t =
      isRawPreviewPlaying && rawPreviewTimeSec !== null
        ? rawPreviewTimeSec
        : previewCursorSec;
    setTapTimes((prev) => {
      const nextTaps = [...prev, t];
      const nextPoints = tapTimesToSyncPoints(
        anchorBar,
        availableBars,
        nextTaps,
        0.04,
      );
      if (nextPoints.length > 0) {
        updateSyncPoints(nextPoints);
      }
      return nextTaps;
    });
  }, [
    isRawPreviewPlaying,
    rawPreviewTimeSec,
    previewCursorSec,
    anchorBar,
    availableBars,
    updateSyncPoints,
  ]);

  // Keyboard shortcuts local to Sync mode: M = mark anchor bar, T = tap beat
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
      } else if (e.code === 'KeyT' && !e.repeat && tapMode) {
        e.preventDefault();
        handleTapDownbeat();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [audioSource, handleMarkBarHere, handleTapDownbeat, tapMode]);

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
          <span className="tab-transport-label">Track:</span>

          <select
            className="tab-source-select"
            value={studioState?.audioLocalPath ? '' : selectedYoutubeId}
            onChange={(e) => handleSelectLibrarySong(e.target.value)}
            aria-label="Select song from library"
          >
            <option value="">-- No track (Guitar Synth only) --</option>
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
            <span>Local Audio...</span>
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
              title="Detach original track"
            >
              <X size={11} />
              <span>Clear</span>
            </button>
          )}
        </div>

        <div className="tab-transport-group">
          {looperYoutubeId && (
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
              Use Looper ({formatTime(looperCurrentTime)})
            </button>
          )}

          <button
            type="button"
            className="studio-btn is-primary"
            onClick={onDonePractice}
          >
            <Check size={12} />
            <span>Done -&gt; Practice</span>
          </button>
        </div>
      </div>

      {isSelectedYoutubeUncached && (
        <div className="tab-overlay-notice is-warn">
          This Library song is not cached locally yet. Open it once in the Looper tab
          to download/cache it, or pick a local MP3/WAV/FLAC file.
        </div>
      )}

      {(trackError || overviewError) && (
        <div className="tab-overlay-notice is-error" role="alert">
          {trackError ?? overviewError}
        </div>
      )}

      {/* Row 2: Quick Sync Actions + BPM */}
      {audioSource && (
        <>
          <div className="tab-audio-row tab-audio-sync-row">
            <div className="tab-transport-group">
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
                title="Listen to original track alone from cursor"
              >
                {isRawPreviewPlaying ? <Square size={11} /> : <Play size={11} />}
                <span>
                  {isRawPreviewPlaying ? 'Stop Raw' : 'Play Raw Track'}
                </span>
              </button>

              <button
                type="button"
                className="micro-btn"
                onClick={handleMarkBarHere}
                title={`Pin Bar ${anchorBar} at current playback or cursor time (Shortcut: M)`}
              >
                <MapPin size={11} />
                <span>Mark Bar #{anchorBar} Here (M)</span>
              </button>

              <button
                type="button"
                className={`micro-btn ${tapMode ? 'is-active' : ''}`}
                onClick={() => {
                  setTapMode((prev) => {
                    const next = !prev;
                    if (!next) setTapTimes([]);
                    return next;
                  });
                }}
                title="Toggle beat tap sync mode (press T on downbeats)"
              >
                <Hand size={11} />
                <span>
                  {tapMode ? `Tap Beats (T: ${tapTimes.length})` : 'Tap Beats'}
                </span>
              </button>

              {tapMode && (
                <button
                  type="button"
                  className="micro-btn"
                  onClick={handleTapDownbeat}
                  title="Tap downbeat (or press T)"
                >
                  Tap Now
                </button>
              )}

              <button
                type="button"
                className="micro-btn"
                disabled={syncPoints.length < 2}
                onClick={handleSolveTwoPointBpm}
                title="Compute exact track BPM between first and last pinned bar"
              >
                2-Pt BPM
              </button>

              {syncPoints.length > 0 && (
                <button
                  type="button"
                  className="micro-btn"
                  onClick={() => updateSyncPoints([])}
                  title="Remove all pinned sync markers"
                >
                  <Trash2 size={11} />
                  <span>Clear Pins ({syncPoints.length})</span>
                </button>
              )}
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

              <label className="tab-check-label" title="Magnetic snap to drum/guitar transients (±60ms)">
                <input
                  type="checkbox"
                  checked={snapEnabled}
                  onChange={(e) => setSnapEnabled(e.target.checked)}
                />
                <span>Snap</span>
              </label>
            </div>
          </div>

          <SyncWaveform
            overview={overview}
            windowData={windowData}
            isLoadingOverview={isLoadingOverview}
            isLoadingWindow={isLoadingWindow}
            bars={project.bars}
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

          {/* Bottom Audition & Fine Grid Nudge Row */}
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
              >
                {isPlaying ? <Square size={12} /> : <Play size={12} />}
                <span>
                  {isRenderingTrack
                    ? 'Rendering...'
                    : isPlaying
                      ? 'Stop Overlay'
                      : 'Play Overlay (Space)'}
                </span>
              </button>

              <span className="tab-transport-label">Shift Grid:</span>
              <div className="tab-nudge-group">
                {[-0.5, -0.1, -0.02, 0.02, 0.1, 0.5].map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    className="micro-btn mono-num"
                    onClick={() =>
                      updateSyncPoints(
                        shiftSyncPoints(syncPoints, anchorBar, spans, delta),
                      )
                    }
                  >
                    {delta > 0 ? `+${delta}s` : `${delta}s`}
                  </button>
                ))}
              </div>
            </div>

            <div className="tab-transport-group">
              <label className="tab-check-label">
                <input
                  type="checkbox"
                  checked={mixer.stereoSplit}
                  onChange={(e) => onMixerChange({ stereoSplit: e.target.checked })}
                />
                <span>Track L / Guitar R</span>
              </label>

              {trackStatusText && (
                <span className="tab-render-status mono-num">{trackStatusText}</span>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
