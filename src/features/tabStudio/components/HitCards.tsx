import { Fragment, useEffect, useRef } from 'react';
import { buildHitCards } from '../../../lib/tab/format';
import type { ChordShape, NormalizedTabBar } from '../../../types/tab';

export interface HitCardsProps {
  bar: NormalizedTabBar;
  activeEventIndex: number;
  shapes?: Record<string, ChordShape>;
  tuning?: readonly string[];
  onSelectEvent: (eventIndex: number) => void;
}

function formatBendTag(semitones?: number): string {
  if (semitones === undefined) return 'BEND';
  if (Math.abs(semitones - 0.5) < 0.05) return 'BEND +½';
  if (Math.abs(semitones - 0.25) < 0.05) return 'BEND +¼';
  if (Math.abs(semitones - 1) < 0.05) return 'BEND +1';
  if (Math.abs(semitones - 2) < 0.05) return 'BEND +2';
  return `BEND +${semitones}`;
}

export function HitCards({
  bar,
  activeEventIndex,
  shapes,
  tuning,
  onSelectEvent,
}: HitCardsProps) {
  const activeCardRef = useRef<HTMLButtonElement | null>(null);
  const cards = buildHitCards(bar, shapes, tuning);
  const stringCount = Math.max(1, tuning?.length ?? 6);
  const allStringNums = Array.from({ length: stringCount }, (_, idx) => idx + 1);

  useEffect(() => {
    activeCardRef.current?.scrollIntoView({
      behavior: 'auto',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [bar.number, activeEventIndex]);

  return (
    <section className="tab-panel hit-cards-panel" aria-label="Beat and strum hit cards">
      <div className="hit-cards-header">
        <div className="hit-cards-title-group">
          <span className="hit-cards-title mono-num">
            Hit Strip - Bar {bar.number}
            {bar.chord ? ` (${bar.chord})` : ''}
          </span>
          <span className="hit-cards-ts mono-num">
            {bar.timeSignature[0]}/{bar.timeSignature[1]}
          </span>
        </div>

        <div className="hit-cards-legend">
          <span className="hit-legend-chip is-down">↓ Down</span>
          <span className="hit-legend-chip is-up">↑ Up</span>
          <span className="hit-cards-hint">Click any hit to hear it</span>
        </div>
      </div>

      <div className="hit-cards-strip">
        {cards.map((card, idx) => {
          const isActive = card.mergedEventIndices.includes(activeEventIndex);
          const showBeatDivider = idx > 0 && card.beatIndex !== cards[idx - 1].beatIndex;
          const hitStringSet = new Set(card.strings);

          const techTags = [
            card.hasBend ? formatBendTag(card.bendSemitones) : null,
            card.hasHarmonic ? 'HARM' : null,
            card.hasVibrato ? 'VIB ~' : null,
            card.hasSlide ? 'SLIDE' : null,
            card.hasPalmMute ? 'PM' : null,
            card.hasLetRing ? 'RING' : null,
            card.hasDead ? 'MUTE X' : null,
          ].filter((t): t is string => Boolean(t));

          const strokeClass = card.isRest
            ? 'is-rest'
            : card.stroke === 'up'
              ? 'is-up'
              : card.stroke === 'down'
                ? 'is-down'
                : 'is-neutral';

          const strokeText =
            card.stroke === 'up'
              ? '↑ Up'
              : card.stroke === 'down'
                ? '↓ Down'
                : '• Pick';

          const beatDisplay =
            card.isTuplet && !card.beatLabel.includes('trip')
              ? `${card.beatLabel} ×3`
              : card.beatLabel;

          const tooltipParts = [
            `Beat ${card.beatLabel}`,
            card.isRest ? 'Rest' : card.chordName ?? card.stringsSummary,
            card.notes.length > 0
              ? card.notes
                  .map((n) => `${n.stringNum}(${n.stringPitch}):${n.fretText}`)
                  .join(' ')
              : null,
            card.stroke === 'down'
              ? 'Downstroke'
              : card.stroke === 'up'
                ? 'Upstroke'
                : null,
            techTags.length > 0 ? techTags.join(', ') : null,
          ].filter(Boolean);

          return (
            <Fragment key={card.eventIndex}>
              {showBeatDivider && (
                <div className="hit-beat-divider" aria-hidden="true">
                  <span className="hit-beat-divider-num mono-num">{card.beatIndex + 1}</span>
                </div>
              )}

              <button
                ref={isActive ? activeCardRef : undefined}
                type="button"
                style={{ flex: `${card.durationTicks} 0 112px` }}
                className={`hit-card-btn ${strokeClass} ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectEvent(card.eventIndex)}
                title={tooltipParts.join(' | ')}
              >
                <div className="hit-card-top mono-num">
                  <div className="hit-card-top-left">
                    <span className="hit-card-beat">{beatDisplay}</span>
                    {(card.hasAccent || card.isSustained) && (
                      <span className="hit-card-flag">
                        {card.hasAccent ? '>' : 'HOLD'}
                      </span>
                    )}
                  </div>

                  {!card.isRest && (
                    <span className={`hit-card-stroke-pill ${strokeClass}`}>
                      {strokeText}
                    </span>
                  )}
                </div>

                {card.isRest ? (
                  <div className="hit-card-main is-rest-main">
                    <span className="hit-card-rest-label">REST</span>
                  </div>
                ) : (
                  <div className="hit-card-main">
                    <div className="hit-card-mini-strings" aria-hidden="true">
                      {allStringNums.map((sNum) => (
                        <span
                          key={sNum}
                          className={`hit-mini-str ${hitStringSet.has(sNum) ? 'is-hit' : ''}`}
                        />
                      ))}
                    </div>

                    <div className="hit-card-content">
                      {card.singleNote ? (
                        <div className="hit-card-note-row">
                          <span className="hit-card-string-tag mono-num">
                            {card.singleNote.stringNum} ({card.singleNote.stringPitch})
                          </span>
                          <span className="hit-card-fret-big mono-num">
                            {card.singleNote.fretText}
                          </span>
                        </div>
                      ) : (
                        <>
                          <div className="hit-card-chord-row">
                            {card.chordName && (
                              <span className="hit-card-chord-name">
                                {card.chordName}
                              </span>
                            )}
                            {card.stringsSummary && (
                              <span className="hit-card-strings-badge mono-num">
                                {card.stringsSummary}
                              </span>
                            )}
                          </div>

                          <div
                            className={`hit-card-note-grid ${
                              card.notes.length >= 4 ? 'is-dense' : ''
                            }`}
                          >
                            {card.notes.map((n) => (
                              <span
                                key={n.stringNum}
                                className="hit-card-note-chip mono-num"
                              >
                                <span className="hit-card-chip-str">
                                  {n.stringNum}
                                  {n.stringPitch}
                                </span>
                                <span className="hit-card-chip-fret">
                                  {n.fretText}
                                </span>
                              </span>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}

                <div className="hit-card-tech-rail">
                  {techTags.length > 0 && (
                    <div className="hit-card-tech-tags">
                      {techTags.slice(0, 2).map((tag) => (
                        <span key={tag} className="hit-card-tech-tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  <span className="hit-card-dur-bar" />
                </div>
              </button>
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}
