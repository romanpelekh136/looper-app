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
  downloadingPresetId: string | null;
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
  downloadingPresetId,
  isDownloading,
  onSelectSoundfont,
  onDownloadPreset,
  onImportLocal,
}: SoundFontControlProps) {
  const installed = soundfontList?.installed ?? [];
  const catalog = soundfontList?.catalog ?? [
    {
      id: 'freepats-fender-clean',
      name: 'Fender Electric Guitar (Real Samples)',
      fileName: 'FreePats-Fender-Electric.sf2',
      sizeHintMb: 7,
      installed: false,
    },
    {
      id: 'generaluser-gs',
      name: 'GeneralUser GS (GM Guitar + Bass + Drums)',
      fileName: 'GeneralUser-GS.sf2',
      sizeHintMb: 30,
      installed: false,
    },
  ];
  const uninstalledPresets = catalog.filter((p) => !p.installed);
  const fenderPreset = catalog.find((p) => p.id === 'freepats-fender-clean');
  const usingGeneralUserOnly =
    selectedValue === 'GeneralUser-GS.sf2' &&
    fenderPreset &&
    !fenderPreset.installed;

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
          <span>Active: Karplus-Strong Synth (download Fender Guitar below)</span>
        )}
        {soundfontStatus === 'error' && (
          <span className="is-error">SF2 Error: {soundfontError ?? 'Failed'}</span>
        )}
      </div>

      {usingGeneralUserOnly && (
        <div className="tab-sf-tip">
          Tip: Get Fender Electric Guitar (~7 MB) for cleaner crunch and distortion guitar tones.
        </div>
      )}

      <div className="tab-sf-actions">
        {uninstalledPresets.map((preset, idx) => {
          const isThisDownloading = isDownloading && downloadingPresetId === preset.id;
          const shortLabel =
            preset.id === 'freepats-fender-clean'
              ? `Get Fender Electric Guitar (~${preset.sizeHintMb} MB)`
              : preset.id === 'generaluser-gs'
                ? `Get GeneralUser GS (~${preset.sizeHintMb} MB)`
                : `Get ${preset.name} (~${preset.sizeHintMb} MB)`;

          return (
            <button
              key={preset.id}
              type="button"
              className={`micro-btn ${idx === 0 ? 'is-primary' : ''}`}
              disabled={!inTauri || isDownloading}
              onClick={() => onDownloadPreset(preset.id)}
              title={preset.name}
            >
              <Download size={11} />
              <span>
                {isThisDownloading
                  ? downloadProgressPct !== null
                    ? `Downloading ${Math.round(downloadProgressPct)}%`
                    : 'Downloading...'
                  : shortLabel}
              </span>
            </button>
          );
        })}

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
