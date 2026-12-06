import { Download, FolderOpen, RefreshCw } from 'lucide-react';
import type { SoundFontListResponse } from '../../../types/tab';
import type { SoundFontLoadStatus } from '../hooks/useTabPlayer';

export interface SoundFontControlProps {
  inTauri: boolean;
  soundfontList: SoundFontListResponse | null;
  selectedValue: string;
  soundfontStatus: SoundFontLoadStatus;
  soundfontLabel: string | null;
  soundfontError: string | null;
  downloadProgressPct: number | null;
  isDownloading: boolean;
  onSelectSoundfont: (fileName: string) => void;
  onDownloadPreset: (presetId: string) => void;
  onImportLocal: () => void;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SoundFontControl({
  inTauri,
  soundfontList,
  selectedValue,
  soundfontStatus,
  soundfontLabel,
  soundfontError,
  downloadProgressPct,
  isDownloading,
  onSelectSoundfont,
  onDownloadPreset,
  onImportLocal,
}: SoundFontControlProps) {
  const installed = soundfontList?.installed ?? [];
  const primaryPreset = soundfontList?.catalog[0] ?? {
    id: 'generaluser-gs',
    name: 'GeneralUser GS (Guitar + Bass + Drums)',
    fileName: 'GeneralUser-GS.sf2',
    sizeHintMb: 30,
    installed: false,
  };

  return (
    <div className="tab-sf-control">
      <div className="tab-mixer-section-title">Guitar Sound Engine</div>

      <select
        className="tab-compact-select tab-sf-select"
        disabled={!inTauri || isDownloading}
        value={selectedValue}
        onChange={(e) => onSelectSoundfont(e.target.value)}
        aria-label="Select guitar sound engine"
      >
        <option value="synth">Built-in Synth (Karplus-Strong)</option>
        {installed.map((entry) => (
          <option key={entry.fileName} value={entry.fileName}>
            {entry.fileName} ({formatMb(entry.sizeBytes)})
          </option>
        ))}
      </select>

      <div className="tab-sf-status mono-num">
        {soundfontStatus === 'loading' && (
          <span>
            <RefreshCw size={10} className="spin-icon" /> Loading {soundfontLabel}...
          </span>
        )}
        {soundfontStatus === 'ready' && (
          <span className="is-ready">Active SF2: {soundfontLabel} + Cab IR</span>
        )}
        {soundfontStatus === 'synth' && (
          <span>Active: Karplus-Strong + Cab IR (download SF2 for real samples)</span>
        )}
        {soundfontStatus === 'error' && (
          <span className="is-error">SF2 Error: {soundfontError ?? 'Failed'}</span>
        )}
      </div>

      <div className="tab-sf-actions">
        {!primaryPreset.installed && (
          <button
            type="button"
            className="micro-btn is-primary"
            disabled={!inTauri || isDownloading}
            onClick={() => onDownloadPreset(primaryPreset.id)}
            title="Download real sampled GM/GS guitars, bass, and drums (~30 MB)"
          >
            <Download size={11} />
            <span>
              {isDownloading
                ? downloadProgressPct !== null
                  ? `Downloading ${Math.round(downloadProgressPct)}%`
                  : 'Downloading...'
                : `Get GeneralUser GS (~${primaryPreset.sizeHintMb} MB)`}
            </span>
          </button>
        )}

        <button
          type="button"
          className="micro-btn"
          disabled={!inTauri || isDownloading}
          onClick={onImportLocal}
          title="Import any custom electric guitar SoundFont (.sf2) from disk"
        >
          <FolderOpen size={11} />
          <span>Import .sf2...</span>
        </button>
      </div>
    </div>
  );
}
