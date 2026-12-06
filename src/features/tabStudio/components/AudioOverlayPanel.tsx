import { useEffect, useState } from 'react';
import { FolderOpen, Music, X } from 'lucide-react';
import { pickLocalAudioFile } from '../../../lib/api';
import { formatTime } from '../../../lib/time';
import type { Song } from '../../../types';
import type {
  AudioSourceKind,
  NormalizedTabProject,
  StudioMixerState,
  StudioState,
} from '../../../types/tab';

export interface AudioOverlayPanelProps {
  inTauri: boolean;
  project: NormalizedTabProject;
  studioState: StudioState | null;
  activeBarNumber: number | null;
  librarySongs: Song[];
  cachedVideoIds: ReadonlySet<string>;
  looperCurrentTime: number;
  looperYoutubeId: string | null;
  audioSource: AudioSourceKind | null;
  mixer: StudioMixerState;
  trackStatusText: string | null;
  trackError: string | null;
  onMixerChange: (patch: Partial<StudioMixerState>) => void;
  onPatchStudioState: (patch: Partial<StudioState>, immediate?: boolean) => void;
  onDonePractice: () => void;
}

function formatSecHundredths(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const hundredths = Math.round((rem - whole) * 100);
  if (hundredths >= 100) {
    return formatSecHundredths(mins * 60 + whole + 1);
  }
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function parseFlexibleTimeSec(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.');
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
  }
  const match = /^(\d+):(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (!match) return null;
  const mins = Number(match[1]);
  const secs = Number(match[2]);
  if (!Number.isFinite(mins) || !Number.isFinite(secs) || secs >= 60) return null;
  return Math.round((mins * 60 + secs) * 100) / 100;
}

function basenameOf(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function AudioOverlayPanel({
  inTauri,
  project,
  studioState,
  activeBarNumber,
  librarySongs,
  cachedVideoIds,
  looperCurrentTime,
  looperYoutubeId,
  audioSource,
  mixer,
  trackStatusText,
  trackError,
  onMixerChange,
  onPatchStudioState,
  onDonePractice,
}: AudioOverlayPanelProps) {
  const defaultAnchorBar = project.bars[0]?.number ?? 1;
  const primarySync = studioState?.syncPoints?.[0] ?? {
    bar: defaultAnchorBar,
    timeSec: 0,
  };
  const effectiveBpm = studioState?.bpmOverride ?? project.tempo;

  const [timeInput, setTimeInput] = useState(() =>
    formatSecHundredths(primarySync.timeSec),
  );
  const [bpmInput, setBpmInput] = useState(() => effectiveBpm.toFixed(1));

  useEffect(() => {
    setTimeInput(formatSecHundredths(primarySync.timeSec));
  }, [primarySync.timeSec, project.id]);

  useEffect(() => {
    setBpmInput(effectiveBpm.toFixed(1));
  }, [effectiveBpm, project.id]);

  const selectedYoutubeId =
    studioState?.audioYoutubeId ??
    (!studioState?.audioLocalPath ? project.audio?.youtubeId : undefined) ??
    '';
  const isSelectedYoutubeUncached =
    Boolean(selectedYoutubeId) &&
    !studioState?.audioLocalPath &&
    !cachedVideoIds.has(selectedYoutubeId);

  const updateAnchor = (barNum: number, timeSec: number) => {
    const safeSec = Math.max(0, Math.round(timeSec * 100) / 100);
    onPatchStudioState(
      {
        syncPoints: [{ bar: barNum, timeSec: safeSec }],
      },
      true,
    );
  };

  const commitTimeInput = () => {
    const parsed = parseFlexibleTimeSec(timeInput);
    if (parsed === null) {
      setTimeInput(formatSecHundredths(primarySync.timeSec));
      return;
    }
    updateAnchor(primarySync.bar, parsed);
  };

  const commitBpmInput = () => {
    const parsed = Number(bpmInput.trim().replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 20 || parsed > 300) {
      setBpmInput(effectiveBpm.toFixed(1));
      return;
    }
    const rounded = Math.round(parsed * 100) / 100;
    onPatchStudioState({ bpmOverride: rounded }, true);
  };

  const handleSelectLibrarySong = (ytId: string) => {
    if (!ytId) {
      onPatchStudioState(
        {
          audioYoutubeId: undefined,
          audioLocalPath: undefined,
        },
        true,
      );
      return;
    }
    onPatchStudioState(
      {
        audioYoutubeId: ytId,
        audioLocalPath: undefined,
      },
      true,
    );
    if (cachedVideoIds.has(ytId) && mixer.backingEnabled) {
      onMixerChange({ backingEnabled: false });
    }
  };

  const handlePickLocalAudio = async () => {
    if (!inTauri) return;
    const chosen = await pickLocalAudioFile();
    if (!chosen) return;
    onPatchStudioState(
      {
        audioLocalPath: chosen,
        audioYoutubeId: undefined,
      },
      true,
    );
    if (mixer.backingEnabled) {
      onMixerChange({ backingEnabled: false });
    }
  };

  const handleClearAudio = () => {
    onPatchStudioState(
      {
        audioLocalPath: undefined,
        audioYoutubeId: undefined,
      },
      true,
    );
    if (!mixer.backingEnabled) {
      onMixerChange({ backingEnabled: true });
    }
  };

  return (
    <section className="tab-panel tab-audio-panel" aria-label="Original track sync controls">
      <div className="tab-audio-row">
        <div className="tab-transport-group tab-source-controls">
          <Music size={12} className="tab-source-icon" />
          <span className="tab-transport-label">Original Track:</span>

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
            title="Choose a local MP3, WAV, FLAC, or MP4 file from disk"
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
          {trackStatusText && (
            <span className="tab-render-status mono-num">{trackStatusText}</span>
          )}
          <button
            type="button"
            className="studio-btn is-primary"
            onClick={onDonePractice}
          >
            Done -&gt; Practice
          </button>
        </div>
      </div>

      {isSelectedYoutubeUncached && (
        <div className="tab-overlay-notice is-warn">
          This Library song is not cached locally yet. Open it once in the Looper tab
          to download/cache it, or pick a local MP3/WAV/FLAC file.
        </div>
      )}

      {trackError && (
        <div className="tab-overlay-notice is-error" role="alert">
          Track overlay error: {trackError}
        </div>
      )}

      {audioSource && (
        <div className="tab-audio-row tab-audio-sync-row">
          <div className="tab-transport-group">
            <span className="tab-transport-label mono-num">
              Anchor: Bar {primarySync.bar}
            </span>
            {activeBarNumber !== null && activeBarNumber !== primarySync.bar && (
              <button
                type="button"
                className="micro-btn"
                onClick={() => updateAnchor(activeBarNumber, primarySync.timeSec)}
                title={`Set Bar ${activeBarNumber} as the start anchor`}
              >
                Use Bar #{activeBarNumber}
              </button>
            )}

            <input
              type="text"
              className="tab-sync-input mono-num"
              value={timeInput}
              onChange={(e) => setTimeInput(e.target.value)}
              onBlur={commitTimeInput}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitTimeInput();
                }
              }}
              aria-label="Anchor start time in track"
              title="Start time of anchor bar in track (mm:ss.hh or seconds)"
            />

            <div className="tab-nudge-group">
              {[-1, -0.1, -0.02, 0.02, 0.1, 1].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  className="micro-btn mono-num"
                  onClick={() => updateAnchor(primarySync.bar, primarySync.timeSec + delta)}
                >
                  {delta > 0 ? `+${delta}s` : `${delta}s`}
                </button>
              ))}
            </div>

            {looperYoutubeId && (
              <button
                type="button"
                className="micro-btn"
                onClick={() =>
                  updateAnchor(
                    activeBarNumber ?? primarySync.bar,
                    looperCurrentTime,
                  )
                }
                title={`Use current Looper time (${formatTime(looperCurrentTime)}) for Bar ${activeBarNumber ?? primarySync.bar}`}
              >
                Use Looper ({formatTime(looperCurrentTime)})
              </button>
            )}
          </div>

          <div className="tab-transport-group">
            <span className="tab-transport-label">Track BPM</span>
            <button
              type="button"
              className="micro-btn"
              onClick={() =>
                onPatchStudioState(
                  { bpmOverride: Math.max(20, Math.round((effectiveBpm - 0.5) * 10) / 10) },
                  true,
                )
              }
            >
              -0.5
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
                  { bpmOverride: Math.min(300, Math.round((effectiveBpm + 0.5) * 10) / 10) },
                  true,
                )
              }
            >
              +0.5
            </button>
            {studioState?.bpmOverride !== undefined && (
              <button
                type="button"
                className="micro-btn"
                onClick={() =>
                  onPatchStudioState({ bpmOverride: undefined }, true)
                }
                title={`Reset to tab BPM (${project.tempo})`}
              >
                {project.tempo}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
