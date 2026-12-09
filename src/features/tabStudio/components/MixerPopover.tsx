import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { ChordShape, StudioMixerState } from '../../../types/tab';

export interface ShapeFingeringOption {
  shapeName: string;
  label: string;
  nextAltIndex: number;
}

export interface MixerPopoverProps {
  mixer: StudioMixerState;
  hasTrack: boolean;
  soundEngineTag?: string;
  shapeEntries: Array<[string, ChordShape]>;
  shapeAlternatives?: Record<string, number>;
  onMixerChange: (patch: Partial<StudioMixerState>) => void;
  onChangeShapeAlternative: (shapeName: string, nextAltIndex: number) => void;
  soundfontSection?: ReactNode;
}

function formatFretGrip(notes: ReadonlyArray<{ s: number; f: number }>): string {
  return [...notes]
    .sort((a, b) => b.s - a.s)
    .map((n) => n.f)
    .join('-');
}

export function MixerPopover({
  mixer,
  hasTrack,
  soundEngineTag,
  shapeEntries,
  shapeAlternatives,
  onMixerChange,
  onChangeShapeAlternative,
  soundfontSection,
}: MixerPopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="popover-anchor">
      <button
        type="button"
        className={`micro-btn tab-mixer-trigger ${open ? 'is-active' : ''}`}
        onClick={(e) => {
          e.currentTarget.blur();
          setOpen((prev) => !prev);
        }}
        aria-expanded={open}
        title="Soundfont, mixer levels, and chord fingerings"
      >
        <SlidersHorizontal size={12} />
        <span>Sound &amp; Mixer</span>
        {soundEngineTag && (
          <span className="tab-mixer-engine-tag mono-num">{soundEngineTag}</span>
        )}
        {hasTrack && <span className="tab-mixer-dot" aria-hidden="true" />}
      </button>

      {open && (
        <div
          className="tab-mixer-popover"
          role="dialog"
          aria-label="Tab Studio Mixer"
        >
          <div className="tab-mixer-section">
            <div className="tab-mixer-section-title">Levels &amp; Routing</div>

            <div className="tab-mixer-row">
              <span className="tab-mixer-label">Guitar</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(mixer.guitarVolume * 100)}
                onChange={(e) =>
                  onMixerChange({ guitarVolume: Number(e.target.value) / 100 })
                }
                onPointerUp={(e) => e.currentTarget.blur()}
                className="studio-range tab-mixer-range"
                aria-label="Guitar volume"
              />
              <span className="mono-num tab-mixer-pct">
                {Math.round(mixer.guitarVolume * 100)}%
              </span>
            </div>

            {hasTrack && (
              <div className="tab-mixer-row">
                <span className="tab-mixer-label">Track</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(mixer.trackVolume * 100)}
                  onChange={(e) =>
                    onMixerChange({ trackVolume: Number(e.target.value) / 100 })
                  }
                  onPointerUp={(e) => e.currentTarget.blur()}
                  className="studio-range tab-mixer-range"
                  aria-label="Original track volume"
                />
                <span className="mono-num tab-mixer-pct">
                  {Math.round(mixer.trackVolume * 100)}%
                </span>
              </div>
            )}

            <div className="tab-mixer-checks">
              {hasTrack && (
                <label className="tab-check-label">
                  <input
                    type="checkbox"
                    checked={mixer.stereoSplit}
                    onChange={(e) =>
                      onMixerChange({ stereoSplit: e.target.checked })
                    }
                  />
                  <span>Track L / Guitar R</span>
                </label>
              )}

              <label className="tab-check-label">
                <input
                  type="checkbox"
                  checked={mixer.backingEnabled}
                  onChange={(e) =>
                    onMixerChange({ backingEnabled: e.target.checked })
                  }
                />
                <span>Synth Bass &amp; Drums</span>
              </label>
            </div>
          </div>

          {shapeEntries.length > 0 && (
            <div className="tab-mixer-section">
              <div className="tab-mixer-section-title">Chord Fingering</div>
              <div className="tab-mixer-shapes">
                {shapeEntries.map(([shapeName, shape]) => {
                  const totalAlts = 1 + (shape.alternatives?.length ?? 0);
                  const currentAlt =
                    (shapeAlternatives?.[shapeName] ?? 0) % totalAlts;
                  const nextAlt = (currentAlt + 1) % totalAlts;
                  const gripNotes =
                    currentAlt === 0
                      ? shape.notes
                      : shape.alternatives![currentAlt - 1];
                  const gripLabel =
                    currentAlt === 0 && shape.name
                      ? shape.name
                      : formatFretGrip(gripNotes);

                  return (
                    <button
                      key={shapeName}
                      type="button"
                      className="micro-btn"
                      onClick={() => onChangeShapeAlternative(shapeName, nextAlt)}
                      title={`Switch ${shapeName} fingering`}
                    >
                      {shapeName}: {gripLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {soundfontSection && (
            <div className="tab-mixer-section">{soundfontSection}</div>
          )}
        </div>
      )}
    </div>
  );
}
