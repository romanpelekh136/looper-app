import type { ReactNode } from 'react';
import {
  ArrowLeft,
  AudioWaveform,
  ListMusic,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Square,
} from 'lucide-react';
import { SPEED_PRESETS, clampSpeed } from '../../../lib/tab/timeline';
import type { GuitarTone, StudioMixerState } from '../../../types/tab';

export type TabStudioMode = 'practice' | 'sync';

export interface TabTransportBarProps {
  title: string;
  trackName: string;
  tempo: number;
  timeSignature: [number, number];
  tuningSummary: string;
  barCount: number;
  capo: number;
  isPlaying: boolean;
  isRenderingTrack: boolean;
  speed: number;
  tone: GuitarTone;
  hasTrack: boolean;
  studioMode: TabStudioMode;
  leftOpen: boolean;
  rightOpen: boolean;
  mixerSlot: ReactNode;
  onBackToLibrary: () => void;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onTogglePlay: () => void;
  onSpeedChange: (speed: number) => void;
  onToneChange: (patch: Partial<StudioMixerState>) => void;
  onModeChange: (mode: TabStudioMode) => void;
}

const TONE_ORDER: GuitarTone[] = ['clean', 'crunch', 'distortion'];
const TONE_LABELS: Record<GuitarTone, string> = {
  clean: 'Clean',
  crunch: 'Crunch',
  distortion: 'Distortion',
};

export function TabTransportBar({
  title,
  trackName,
  tempo,
  timeSignature,
  tuningSummary,
  barCount,
  capo,
  isPlaying,
  isRenderingTrack,
  speed,
  tone,
  hasTrack,
  studioMode,
  leftOpen,
  rightOpen,
  mixerSlot,
  onBackToLibrary,
  onToggleLeft,
  onToggleRight,
  onTogglePlay,
  onSpeedChange,
  onToneChange,
  onModeChange,
}: TabTransportBarProps) {
  const nextTone =
    TONE_ORDER[(TONE_ORDER.indexOf(tone) + 1) % TONE_ORDER.length] ?? 'crunch';

  const specTooltip = [
    `${tempo} BPM`,
    `${timeSignature[0]}/${timeSignature[1]}`,
    `Tuning: ${tuningSummary}`,
    capo > 0 ? `Capo ${capo}` : null,
    `${barCount} bars`,
  ]
    .filter(Boolean)
    .join(' | ');

  const speedPct = Math.round(speed * 100);
  const isPreset = SPEED_PRESETS.some((p) => Math.round(p * 100) === speedPct);

  return (
    <header className="tab-panel tab-transport-header">
      <div className="tab-transport-left">
        <button
          type="button"
          className="micro-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onBackToLibrary();
          }}
          title="Back to Tab Studio Library Hub"
        >
          <ArrowLeft size={12} />
          <span>Library</span>
        </button>

        <button
          type="button"
          className={`micro-btn ${leftOpen ? 'is-active' : ''}`}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleLeft();
          }}
          title={leftOpen ? 'Hide Tabs list' : 'Show Tabs list'}
          aria-pressed={leftOpen}
        >
          {leftOpen ? <PanelLeftClose size={12} /> : <PanelLeftOpen size={12} />}
          <span>Tabs</span>
        </button>

        <div className="tab-compact-title-wrap" title={`${title} (${trackName}) - ${specTooltip}`}>
          <h1 className="tab-compact-title">{title}</h1>
          <span className="tab-track-pill">{trackName}</span>
          <span className="tab-compact-specs mono-num">
            {tempo} BPM · {timeSignature[0]}/{timeSignature[1]}
          </span>
        </div>
      </div>

      <div className="tab-transport-center">
        <button
          type="button"
          className={`studio-btn tab-play-btn ${isPlaying ? 'is-active' : 'is-primary'}`}
          disabled={isRenderingTrack}
          onClick={(e) => {
            e.currentTarget.blur();
            onTogglePlay();
          }}
          title="Play or stop tab loop (Space)"
        >
          {isPlaying ? <Square size={12} /> : <Play size={12} />}
          <span>{isRenderingTrack ? 'Loading...' : isPlaying ? 'Stop' : 'Play'}</span>
        </button>

        <div className="tab-speed-compact" role="group" aria-label="Playback speed">
          <button
            type="button"
            className="micro-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              onSpeedChange(clampSpeed(speed - 0.05));
            }}
            disabled={speed <= 0.4}
            title="Slow down playback by 5%"
            aria-label="Slower 5%"
          >
            -5%
          </button>

          <select
            className="tab-compact-select mono-num"
            value={String(speedPct)}
            onChange={(e) => {
              onSpeedChange(clampSpeed(Number(e.target.value) / 100));
              e.currentTarget.blur();
            }}
            aria-label="Speed preset"
            title="Playback speed without changing pitch"
          >
            {!isPreset && <option value={String(speedPct)}>{speedPct}%</option>}
            {SPEED_PRESETS.map((preset) => {
              const pct = Math.round(preset * 100);
              return (
                <option key={pct} value={String(pct)}>
                  {pct}%
                </option>
              );
            })}
          </select>

          <button
            type="button"
            className="micro-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              onSpeedChange(clampSpeed(speed + 0.05));
            }}
            disabled={speed >= 1.0}
            title="Speed up playback by 5%"
            aria-label="Faster 5%"
          >
            +5%
          </button>
        </div>

        <button
          type="button"
          className="micro-btn tab-tone-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onToneChange({ tone: nextTone });
          }}
          title={`Switch guitar amp tone (next: ${TONE_LABELS[nextTone]})`}
        >
          Tone: {TONE_LABELS[tone]}
        </button>
      </div>

      <div className="tab-transport-right">
        {mixerSlot}

        <div className="tab-mode-switch" role="group" aria-label="Tab Studio mode">
          <button
            type="button"
            className={`micro-btn ${studioMode === 'practice' ? 'is-active' : ''}`}
            onClick={(e) => {
              e.currentTarget.blur();
              onModeChange('practice');
            }}
            aria-pressed={studioMode === 'practice'}
            title="Practice bars, chords, and tabs"
          >
            <ListMusic size={11} />
            <span>Practice</span>
          </button>
          <button
            type="button"
            className={`micro-btn ${studioMode === 'sync' ? 'is-active' : ''}`}
            onClick={(e) => {
              e.currentTarget.blur();
              onModeChange('sync');
            }}
            aria-pressed={studioMode === 'sync'}
            title="Align tab beats with original song audio"
          >
            <AudioWaveform size={11} />
            <span>Sync Audio</span>
            {hasTrack && <span className="tab-mixer-dot" aria-hidden="true" />}
          </button>
        </div>

        <button
          type="button"
          className={`micro-btn ${rightOpen ? 'is-active' : ''}`}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleRight();
          }}
          title={rightOpen ? 'Hide Practice Groups & Notes panel' : 'Show Practice Groups & Notes panel'}
          aria-pressed={rightOpen}
        >
          {rightOpen ? <PanelRightClose size={12} /> : <PanelRightOpen size={12} />}
          <span>Groups</span>
        </button>
      </div>
    </header>
  );
}
