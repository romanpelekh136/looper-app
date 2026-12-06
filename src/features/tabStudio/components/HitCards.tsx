import { buildHitCards } from '../../../lib/tab/format';
import type { NormalizedTabBar } from '../../../types/tab';

export interface HitCardsProps {
  bar: NormalizedTabBar;
  activeEventIndex: number;
  onSelectEvent: (eventIndex: number) => void;
}

export function HitCards({
  bar,
  activeEventIndex,
  onSelectEvent,
}: HitCardsProps) {
  const cards = buildHitCards(bar);

  return (
    <section className="tab-panel hit-cards-panel" aria-label="Proportional beat hits">
      <div className="hit-cards-header">
        <span className="hit-cards-title">Hit Strip (Bar {bar.number})</span>
        <span className="hit-cards-hint">
          Card width is proportional to duration (click a card to inspect)
        </span>
      </div>

      <div className="hit-cards-strip">
        {cards.map((card) => {
          const isActive = card.mergedEventIndices.includes(activeEventIndex);
          const arrow = card.isRest
            ? 'rest'
            : card.stroke === 'up'
              ? '↑'
              : card.stroke === 'down'
                ? '↓'
                : '•';

          const markerFlags = [
            card.hasBend ? 'bend' : null,
            card.hasVibrato ? '~' : null,
            card.hasSlide ? 'sl' : null,
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <button
              key={card.eventIndex}
              type="button"
              style={{ flex: card.durationTicks }}
              className={`hit-card-btn ${isActive ? 'is-active' : ''} ${
                card.isRest ? 'is-rest' : ''
              }`}
              onClick={() => onSelectEvent(card.eventIndex)}
              title={`Beat ${card.beatLabel} - ${card.label}`}
            >
              <span className="hit-card-beat mono-num">
                {card.beatLabel}
                {card.isTuplet ? ' 3' : ''}
              </span>
              <span className="hit-card-arrow">{arrow}</span>
              <span className="hit-card-label">
                {card.label}
                {markerFlags ? ` ${markerFlags}` : ''}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
