import { useEffect, useRef } from 'react';
import type {
  NormalizedTabBar,
  NormalizedTabEvent,
  TabNote,
} from '../../../types/tab';

export interface MiniTabProps {
  bars: NormalizedTabBar[];
  tuning: string[];
  selectedBars: number[];
  activeBarNumber: number | null;
  activeEventIndex: number;
  onSelectEvent: (barNumber: number, eventIndex: number) => void;
}

function formatPitchNameOnly(pitch: string): string {
  return pitch.replace(/-?\d+$/, '');
}

function formatNoteCell(note: TabNote, isPureTie: boolean): string {
  if (note.dead) return 'x';
  const base = note.harmonic ? `◇${note.f}` : `${note.f}`;
  if (note.tie || isPureTie) return `(${base})`;
  let suffix = '';
  if (note.bend) suffix += 'b';
  if (note.slide) suffix += '/';
  if (note.hammer) suffix += 'h';
  if (note.pull) suffix += 'p';
  if (note.vibrato) suffix += '~';
  return `${base}${suffix}`;
}

function eventWidthPx(ev: NormalizedTabEvent): number {
  if (ev.durationTicks >= 1920) return 46;
  if (ev.durationTicks >= 960) return 34;
  if (ev.durationTicks >= 480) return 26;
  return 22;
}

export function MiniTab({
  bars,
  tuning,
  selectedBars,
  activeBarNumber,
  activeEventIndex,
  onSelectEvent,
}: MiniTabProps) {
  const activeBarRef = useRef<HTMLDivElement>(null);

  const selectedSet = new Set(selectedBars);
  const visibleBars = bars.filter((b) => selectedSet.has(b.number));
  const renderedBars = visibleBars.length > 0 ? visibleBars : bars.slice(0, 8);
  const stringCount = tuning.length;
  const stringNumbers = Array.from({ length: stringCount }, (_, idx) => idx + 1);

  useEffect(() => {
    activeBarRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeBarNumber]);

  return (
    <section className="tab-panel minitab-panel" aria-label="Horizontal tablature">
      <div className="minitab-header">
        <span className="minitab-title">Tablature View</span>
        <span className="minitab-hint mono-num">
          Showing {renderedBars.length} bar{renderedBars.length === 1 ? '' : 's'} from cycle
          (click any beat to jump or play from there)
        </span>
      </div>

      <div className="minitab-scroll">
        <div className="minitab-track">
          {/* Sticky left string labels column */}
          <div className="minitab-tuning-col" aria-hidden="true">
            <div className="minitab-bar-head-spacer" />
            {stringNumbers.map((sNum) => {
              const pitch = tuning[stringCount - sNum] ?? '';
              return (
                <div key={sNum} className="minitab-tuning-cell mono-num">
                  {formatPitchNameOnly(pitch)}
                </div>
              );
            })}
            <div className="minitab-rhythm-spacer" />
          </div>

          {renderedBars.map((bar) => {
            const isCurrentBar = bar.number === activeBarNumber;

            return (
              <div
                key={bar.number}
                ref={isCurrentBar ? activeBarRef : undefined}
                className={`minitab-bar ${isCurrentBar ? 'is-current' : ''}`}
              >
                <div className="minitab-bar-head">
                  <span className="minitab-bar-num mono-num">{bar.number}</span>
                  {bar.chord && <span className="minitab-bar-chord">{bar.chord}</span>}
                  {bar.repeatOf && (
                    <span className="minitab-bar-repeat mono-num">={bar.repeatOf}</span>
                  )}
                </div>

                <div className="minitab-events-row">
                  {bar.events.map((ev) => {
                    const isCurrentEvent = isCurrentBar && ev.index === activeEventIndex;
                    const noteByString = new Map<number, TabNote>();
                    for (const n of ev.notes) {
                      noteByString.set(n.s, n);
                    }
                    const width = eventWidthPx(ev);

                    return (
                      <button
                        key={ev.index}
                        type="button"
                        style={{ width: `${width}px` }}
                        className={`minitab-event-col ${
                          isCurrentEvent ? 'is-current-event' : ''
                        } ${ev.isPureTieContinuation ? 'is-tie-cont' : ''}`}
                        onClick={() => onSelectEvent(bar.number, ev.index)}
                        title={`Bar ${bar.number}, Beat ${ev.beatLabel}`}
                      >
                        {stringNumbers.map((sNum) => {
                          const note = noteByString.get(sNum);
                          const cellText = note
                            ? formatNoteCell(note, ev.isPureTieContinuation)
                            : ev.isRest && sNum === Math.ceil(stringCount / 2)
                              ? '-'
                              : '';

                          return (
                            <div key={sNum} className="minitab-string-cell">
                              <span className="minitab-string-line" aria-hidden="true" />
                              {cellText && (
                                <span
                                  className={`minitab-fret mono-num ${
                                    note?.harmonic ? 'is-harmonic' : ''
                                  } ${ev.isRest ? 'is-rest-glyph' : ''}`}
                                >
                                  {ev.isRest ? 'rest' : cellText}
                                </span>
                              )}
                            </div>
                          );
                        })}

                        <div className="minitab-rhythm-cell mono-num">
                          {ev.stroke === 'down'
                            ? '↓'
                            : ev.stroke === 'up'
                              ? '↑'
                              : ev.isPureTieContinuation
                                ? '‿'
                                : ev.tuplet
                                  ? `${ev.tuplet}`
                                  : '·'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
