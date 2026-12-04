import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  Check,
  ChevronDown,
  Gauge,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatTime } from '../lib/time';
import type { VideoSlot } from '../hooks/useAbLoop';
import type { DownloadProgress, VideoMetadata, VideoQuality } from '../types';

export interface VideoPlayerProps {
  videoRefA: RefObject<HTMLVideoElement>;
  videoRefB: RefObject<HTMLVideoElement>;
  activeSlot: VideoSlot;
  activeSlotRef: RefObject<VideoSlot>;
  metadata: VideoMetadata | null;
  streamUrl: string | null;
  quality: VideoQuality;
  cached: boolean;
  isLoading: boolean;
  progress: DownloadProgress | null;
  error: string | null;
  isPlaying: boolean;
  currentTime: number;
  durationSec: number;
  playbackRate: number;
  volume: number;
  isMuted: boolean;
  isTauri: boolean;
  dataDirHint?: string;
  isFavorite: boolean;
  favoriteTitle?: string;
  onSaveFavorite: (customTitle?: string) => void;
  onUpdateYtdlp?: () => void;
  isUpdatingYtdlp?: boolean;
  onTogglePlay: () => void;
  onSeekBy: (deltaSec: number) => void;
  onPlaybackRateChange: (rate: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onCancelDownload: () => void;
  onLoadedMetadata: () => void;
  onStandbyLoadedMetadata: () => void;
  onPlayStateChange: (playing: boolean) => void;
  onEnded: () => void;
}

const SPEED_PRESETS = [0.5, 0.75, 0.85, 1.0, 1.25];

function stageLabel(stage?: string): string {
  switch (stage) {
    case 'installing_ytdlp':
      return 'Downloading yt-dlp.exe…';
    case 'merging':
      return 'Merging video and audio…';
    case 'ready':
      return 'Ready';
    case 'downloading':
    default:
      return 'Downloading video…';
  }
}

export function VideoPlayer({
  videoRefA,
  videoRefB,
  activeSlot,
  activeSlotRef,
  metadata,
  streamUrl,
  quality,
  cached,
  isLoading,
  progress,
  error,
  isPlaying,
  currentTime,
  durationSec,
  playbackRate,
  volume,
  isMuted,
  isTauri,
  dataDirHint,
  isFavorite,
  favoriteTitle,
  onSaveFavorite,
  onUpdateYtdlp,
  isUpdatingYtdlp = false,
  onTogglePlay,
  onSeekBy,
  onPlaybackRateChange,
  onVolumeChange,
  onToggleMute,
  onCancelDownload,
  onLoadedMetadata,
  onStandbyLoadedMetadata,
  onPlayStateChange,
  onEnded,
}: VideoPlayerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const speedPopoverRef = useRef<HTMLDivElement>(null);
  const [editingFavTitle, setEditingFavTitle] = useState(false);
  const [draftFavTitle, setDraftFavTitle] = useState('');
  const [speedOpen, setSpeedOpen] = useState(false);

  useEffect(() => {
    setEditingFavTitle(false);
    setDraftFavTitle(metadata?.title ?? '');
  }, [metadata?.youtubeId, metadata?.title, isFavorite]);

  useEffect(() => {
    if (!speedOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        speedPopoverRef.current &&
        !speedPopoverRef.current.contains(e.target as Node)
      ) {
        setSpeedOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSpeedOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [speedOpen]);

  const handleToggleFullscreen = () => {
    const container = stageRef.current;
    if (!container) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void container.requestFullscreen().catch(() => {});
    }
  };

  const clampRate = (rate: number) =>
    Math.min(2.0, Math.max(0.25, Math.round(rate * 20) / 20));

  const pct = progress ? Math.min(100, Math.max(0, progress.percent)) : 0;
  const displayTitle = favoriteTitle || metadata?.title || '';
  const showYtdlpUpdateBtn =
    Boolean(isTauri && onUpdateYtdlp && error && error.toLowerCase().includes('yt-dlp'));

  return (
    <section className="monitor-panel">
      {metadata && (
        <div className="monitor-meta-bar">
          <div className="monitor-meta-left">
            <span className="monitor-title" title={displayTitle}>
              {displayTitle}
            </span>
            <span className="monitor-channel">{metadata.channel}</span>
          </div>
          <div className="monitor-meta-right">
            {isFavorite ? (
              <span className="fav-badge" title="Saved in Favorites">
                <Star size={11} fill="currentColor" />
                <span>In Favorites</span>
              </span>
            ) : editingFavTitle ? (
              <form
                className="fav-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  onSaveFavorite(draftFavTitle);
                  setEditingFavTitle(false);
                }}
              >
                <input
                  type="text"
                  className="studio-input fav-title-input"
                  value={draftFavTitle}
                  autoFocus
                  onChange={(e) => setDraftFavTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditingFavTitle(false);
                      setDraftFavTitle(metadata.title);
                    }
                  }}
                  placeholder="Title in library"
                  aria-label="Song title in favorites"
                />
                <button
                  type="submit"
                  className="micro-btn is-active"
                  title="Confirm save"
                >
                  <Check size={11} />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  className="micro-btn"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setEditingFavTitle(false);
                    setDraftFavTitle(metadata.title);
                  }}
                  title="Cancel"
                >
                  <X size={11} />
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="micro-btn"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setDraftFavTitle(metadata.title);
                  setEditingFavTitle(true);
                }}
                title="Save song to Favorites with optional custom title"
              >
                <Star size={11} />
                <span>Save to Favorites</span>
              </button>
            )}

            <span className="mono-num">
              {quality}
              {streamUrl && (cached ? ' · Cached (offline)' : ' · Cached')}
            </span>
          </div>
        </div>
      )}

      <div ref={stageRef} className="monitor-stage">
        {streamUrl ? (
          <>
            <video
              ref={videoRefA}
              src={streamUrl}
              poster={metadata?.thumbnailUrl || undefined}
              className={`video-element video-layer ${activeSlot === 'a' ? 'is-active-layer' : 'is-standby-layer'}`}
              playsInline
              preload="auto"
              onClick={() => {
                if (activeSlotRef.current === 'a') onTogglePlay();
              }}
              onLoadedMetadata={() => {
                if (activeSlotRef.current === 'a') {
                  onLoadedMetadata();
                } else {
                  onStandbyLoadedMetadata();
                }
              }}
              onPlay={() => {
                if (activeSlotRef.current === 'a') onPlayStateChange(true);
              }}
              onPause={() => {
                if (activeSlotRef.current === 'a') onPlayStateChange(false);
              }}
              onEnded={() => {
                if (activeSlotRef.current === 'a') onEnded();
              }}
            />
            <video
              ref={videoRefB}
              src={streamUrl}
              poster={metadata?.thumbnailUrl || undefined}
              className={`video-element video-layer ${activeSlot === 'b' ? 'is-active-layer' : 'is-standby-layer'}`}
              playsInline
              preload="auto"
              muted
              onClick={() => {
                if (activeSlotRef.current === 'b') onTogglePlay();
              }}
              onLoadedMetadata={() => {
                if (activeSlotRef.current === 'b') {
                  onLoadedMetadata();
                } else {
                  onStandbyLoadedMetadata();
                }
              }}
              onPlay={() => {
                if (activeSlotRef.current === 'b') onPlayStateChange(true);
              }}
              onPause={() => {
                if (activeSlotRef.current === 'b') onPlayStateChange(false);
              }}
              onEnded={() => {
                if (activeSlotRef.current === 'b') onEnded();
              }}
            />
          </>
        ) : (
          <div className="monitor-empty">
            <svg
              width="56"
              height="44"
              viewBox="0 0 56 44"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
              className="monitor-empty-emblem"
            >
              <rect x="1" y="1" width="54" height="42" fill="#232528" stroke="#52565c" strokeWidth="2" />
              <rect x="4" y="4" width="48" height="36" fill="#1b1d20" stroke="#101214" strokeWidth="1" />
              <rect x="6" y="7" width="3" height="4" fill="#44484e" />
              <rect x="6" y="14" width="3" height="4" fill="#44484e" />
              <rect x="6" y="21" width="3" height="4" fill="#44484e" />
              <rect x="6" y="28" width="3" height="4" fill="#44484e" />
              <rect x="6" y="34" width="3" height="4" fill="#44484e" />
              <rect x="47" y="7" width="3" height="4" fill="#44484e" />
              <rect x="47" y="14" width="3" height="4" fill="#44484e" />
              <rect x="47" y="21" width="3" height="4" fill="#44484e" />
              <rect x="47" y="28" width="3" height="4" fill="#44484e" />
              <rect x="47" y="34" width="3" height="4" fill="#44484e" />
              <polygon points="23,14 23,30 37,22" fill="#6b7078" />
            </svg>
            <p className="monitor-empty-title mono-num">GUITAR LOOPER</p>
            <p className="monitor-empty-sub">
              Paste a YouTube URL above or select a song from Library.
              {!isTauri && ' (Downloader runs in the Tauri desktop window.)'}
            </p>
            {isTauri && dataDirHint && (
              <p className="monitor-empty-dir mono-num">{dataDirHint}</p>
            )}
          </div>
        )}

        {isLoading && (
          <div className="monitor-overlay">
            <div className="download-box">
              <div className="download-box-top">
                <span>{stageLabel(progress?.stage)}</span>
                <span className="mono-num">{pct.toFixed(1)}%</span>
              </div>
              <div className="download-track">
                <div className="download-fill" style={{ width: `${pct}%` }} />
              </div>
              <div className="download-box-actions">
                <button
                  type="button"
                  className="studio-btn"
                  onClick={onCancelDownload}
                >
                  <X size={13} />
                  <span>Cancel</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {error && !isLoading && (
          <div className="monitor-error" role="alert">
            <span>{error}</span>
            {showYtdlpUpdateBtn && (
              <button
                type="button"
                className="micro-btn"
                disabled={isUpdatingYtdlp}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onUpdateYtdlp?.();
                }}
              >
                <RefreshCw size={11} className={isUpdatingYtdlp ? 'spin-icon' : ''} />
                <span>{isUpdatingYtdlp ? 'Updating…' : 'Update yt-dlp'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      <div className="transport-strip">
        <div className="transport-group">
          <button
            type="button"
            className={`studio-btn play-main-btn ${isPlaying ? 'is-on' : ''}`}
            onClick={(e) => {
              e.currentTarget.blur();
              onTogglePlay();
            }}
            disabled={!streamUrl}
            title="Play / Pause (Space)"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            className="studio-btn seek-step-btn mono-num"
            onClick={(e) => {
              e.currentTarget.blur();
              onSeekBy(-1);
            }}
            disabled={!streamUrl}
            title="Seek back 1s (Left Arrow)"
          >
            -1s
          </button>

          <button
            type="button"
            className="studio-btn seek-step-btn mono-num"
            onClick={(e) => {
              e.currentTarget.blur();
              onSeekBy(1);
            }}
            disabled={!streamUrl}
            title="Seek forward 1s (Right Arrow)"
          >
            +1s
          </button>

          <div
            className="timecode-readout mono-num"
            title="Left/Right Arrow: ±1s · Shift+Arrow: ±5s · Ctrl+Arrow: ±0.1s"
          >
            <span className="timecode-current">{formatTime(currentTime)}</span>
            <span className="timecode-sep">/</span>
            <span className="timecode-total">{formatTime(durationSec)}</span>
          </div>
        </div>

        <div className="transport-group">
          <div ref={speedPopoverRef} className="popover-anchor">
            <div className="speed-pill-group">
              <button
                type="button"
                className="speed-step-btn"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onPlaybackRateChange(clampRate(playbackRate - 0.05));
                }}
                disabled={playbackRate <= 0.25}
                title="Decrease speed (-0.05x)"
                aria-label="Decrease playback speed"
              >
                <Minus size={12} />
              </button>

              <button
                type="button"
                className={`speed-pill-trigger mono-num ${Math.abs(playbackRate - 1) >= 0.01 ? 'is-active' : ''}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setSpeedOpen((prev) => !prev);
                }}
                aria-expanded={speedOpen}
                title="Playback speed presets and slider"
              >
                <Gauge size={13} />
                <span>{playbackRate.toFixed(2)}x</span>
                <ChevronDown size={11} />
              </button>

              <button
                type="button"
                className="speed-step-btn"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onPlaybackRateChange(clampRate(playbackRate + 0.05));
                }}
                disabled={playbackRate >= 2.0}
                title="Increase speed (+0.05x)"
                aria-label="Increase playback speed"
              >
                <Plus size={12} />
              </button>
            </div>

            {speedOpen && (
              <div
                className="speed-popover"
                role="dialog"
                aria-label="Playback speed"
              >
                <div className="popover-row">
                  <span className="popover-label">Speed</span>
                  {Math.abs(playbackRate - 1) >= 0.01 && (
                    <button
                      type="button"
                      className="micro-btn"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onPlaybackRateChange(1.0);
                      }}
                    >
                      Reset 1.0x
                    </button>
                  )}
                </div>

                <div className="speed-presets-grid">
                  {SPEED_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`micro-btn mono-num ${Math.abs(playbackRate - preset) < 0.01 ? 'is-active' : ''}`}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onPlaybackRateChange(preset);
                      }}
                    >
                      {preset}x
                    </button>
                  ))}
                </div>

                <div className="popover-row">
                  <input
                    type="range"
                    className="studio-range speed-popover-range"
                    min={0.25}
                    max={2.0}
                    step={0.05}
                    value={playbackRate}
                    onChange={(e) =>
                      onPlaybackRateChange(clampRate(Number(e.target.value)))
                    }
                    onPointerUp={(e) => e.currentTarget.blur()}
                    aria-label="Playback speed"
                  />
                  <span className="mono-num speed-val">
                    {playbackRate.toFixed(2)}x
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="transport-group">
          <button
            type="button"
            className="studio-btn icon-only-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            title={isMuted ? 'Unmute' : 'Mute'}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>

          <input
            type="range"
            className="studio-range vol-range"
            min={0}
            max={1}
            step={0.02}
            value={isMuted ? 0 : volume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            onPointerUp={(e) => e.currentTarget.blur()}
            aria-label="Video volume"
          />

          <button
            type="button"
            className="studio-btn icon-only-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              handleToggleFullscreen();
            }}
            disabled={!streamUrl}
            title="Fullscreen"
            aria-label="Fullscreen"
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>
    </section>
  );
}
