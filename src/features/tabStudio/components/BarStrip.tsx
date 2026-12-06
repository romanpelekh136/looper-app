import { formatBarSelectionSummary, selectBarRange } from '../../../lib/tab/selection';
import type {
  NormalizedTabBar,
  ReviewUncertainItem,
  TabSection,
} from '../../../types/tab';

export interface BarStripProps {
  bars: NormalizedTabBar[];
  sections: TabSection[];
  selectedBars: number[];
  activeBarNumber: number | null;
  uncertainItems: ReviewUncertainItem[];
  onToggleBar: (barNumber: number, shiftKey: boolean) => void;
  onSelectBars: (bars: number[], focusBar?: number) => void;
}

export function BarStrip({
  bars,
  sections,
  selectedBars,
  activeBarNumber,
  uncertainItems,
  onToggleBar,
  onSelectBars,
}: BarStripProps) {
  const availableBars = bars.map((b) => b.number);
  const selectedSet = new Set(selectedBars);
  const uncertainBars = new Set(uncertainItems.map((u) => u.bar));
  const summary = formatBarSelectionSummary(selectedBars, availableBars);

  const isSectionActive = (sec: TabSection): boolean => {
    const secBars = selectBarRange(sec.fromBar, sec.toBar, availableBars);
    return (
      secBars.length > 0 &&
      secBars.length === selectedBars.length &&
      secBars.every((b) => selectedSet.has(b))
    );
  };

  return (
    <section className="tab-panel bar-strip-panel" aria-label="Bar selector">
      <div className="bar-strip-toolbar">
        <div className="bar-strip-sections" role="group" aria-label="Song sections">
          <button
            type="button"
            className={`micro-btn ${
              selectedBars.length === availableBars.length ? 'is-active' : ''
            }`}
            onClick={() => onSelectBars(availableBars, availableBars[0])}
          >
            All ({availableBars.length})
          </button>
          {sections.map((sec) => {
            const active = isSectionActive(sec);
            return (
              <button
                key={`${sec.name}-${sec.fromBar}-${sec.toBar}`}
                type="button"
                className={`micro-btn ${active ? 'is-active' : ''}`}
                onClick={() => {
                  const range = selectBarRange(sec.fromBar, sec.toBar, availableBars);
                  onSelectBars(range, range[0]);
                }}
                title={`Bars ${sec.fromBar}-${sec.toBar}`}
              >
                {sec.name} ({sec.fromBar}-{sec.toBar})
              </button>
            );
          })}
        </div>

        <div className="bar-strip-actions">
          {activeBarNumber !== null && (
            <button
              type="button"
              className="micro-btn"
              onClick={() => onSelectBars([activeBarNumber], activeBarNumber)}
              title="Loop only the currently inspected bar"
            >
              Only #{activeBarNumber}
            </button>
          )}
          <span className="bar-selection-summary mono-num" title="Active cycle">
            Cycle: {summary}
          </span>
        </div>
      </div>

      <div className="bar-grid" role="group" aria-label="Bars in tab">
        {bars.map((bar) => {
          const inCycle = selectedSet.has(bar.number);
          const isCurrent = bar.number === activeBarNumber;
          const isUncertain = uncertainBars.has(bar.number);
          const isRestBar = bar.events.every((e) => e.isRest);

          return (
            <button
              key={bar.number}
              type="button"
              className={[
                'bar-cell-btn',
                inCycle ? 'is-in-cycle' : '',
                isCurrent ? 'is-current' : '',
                isRestBar ? 'is-rest-bar' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={(e) => onToggleBar(bar.number, e.shiftKey)}
              title={[
                `Bar ${bar.number}`,
                bar.chord ? `Chord: ${bar.chord}` : null,
                bar.repeatOf ? `Repeat of bar ${bar.repeatOf}` : null,
                isUncertain ? 'Flagged: check by ear' : null,
                'Click: toggle in cycle | Shift+Click: select range',
              ]
                .filter(Boolean)
                .join(' | ')}
            >
              <span className="bar-cell-num mono-num">{bar.number}</span>
              <span className="bar-cell-sub">
                {bar.chord ?? (isRestBar ? 'rest' : bar.repeatOf ? `=${bar.repeatOf}` : '')}
              </span>
              {isUncertain && <span className="bar-uncertain-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </section>
  );
}
