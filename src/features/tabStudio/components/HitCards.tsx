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

          const tooltipParts = [
            `Beat ${card.beatLabel}`,
            card.isRest ? 'Rest' : card.chordName ?? card.fretsSummary,
            card.stroke === 'down' ? 'Downstroke' : card.stroke === 'up' ? 'Upstroke' : null,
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
                style={{ flex: `${card.durationTicks} 0 66px` }}
                className={`hit-card-btn ${strokeClass} ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectEvent(card.eventIndex)}
                title={tooltipParts.join(' | ')}
              >
                <div className="hit-card-top mono-num">
                  <span className="hit-card-beat">
                    {card.beatLabel}
                    {card.isTuplet ? ' 3' : ''}
                  </span>
                  {(card.hasAccent || card.isSustained) && (
                    <span className="hit-card-flag">
                      {card.hasAccent ? '>' : 'HOLD'}
                    </span>
                  )}
                </div>

                {card.isRest ? (
                  <div className="hit-card-main">
                    <span className="hit-card-rest-label">REST</span>
                  </div>
                ) : card.singleNote ? (
                  <div className="hit-card-main">
                    <div className="hit-card-note-row">
                      <span className="hit-card-string-tag mono-num">
                        {card.singleNote.stringPitch}
                      </span>
                      <span className="hit-card-fret-big mono-num">
                        {card.singleNote.fretText}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="hit-card-main">
                    <div className="hit-card-chord-row">
                      <span className="hit-card-chord-name">
                        {card.chordName ?? 'Chord'}
                      </span>
                      <span className={`hit-card-stroke-pill ${strokeClass}`}>
                        {card.stroke === 'up'
                          ? '↑'
                          : card.stroke === 'down'
                            ? '↓'
                            : '•'}
                      </span>
                    </div>
                    <div className="hit-card-frets-sub mono-num">
                      {card.fretsSummary}
                    </div>
                  </div>
                )}

                <div className="hit-card-tech-rail">
                  {techTags.length > 0 ? (
                    <span className="hit-card-tech-tag">{techTags[0]}</span>
                  ) : (
                    <span className="hit-card-dur-bar" />
                  )}
                </div>
              </button>
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}
