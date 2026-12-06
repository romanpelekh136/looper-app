import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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
  onStepActiveBar: (delta: -1 | 1) => void;
}

export function BarStrip({
  bars,
  sections,
  selectedBars,
  activeBarNumber,
  uncertainItems,
  onToggleBar,
  onSelectBars,
  onStepActiveBar,
}: BarStripProps) {
  const [showAllBars, setShowAllBars] = useState(false);

  const availableBars = useMemo(() => bars.map((b) => b.number), [bars]);
  const selectedSet = useMemo(() => new Set(selectedBars), [selectedBars]);
  const uncertainBars = useMemo(
    () => new Set(uncertainItems.map((u) => u.bar)),
    [uncertainItems],
  );
  const summary = useMemo(
    () => formatBarSelectionSummary(selectedBars, availableBars),
    [selectedBars, availableBars],
  );

  // Locate which section contains activeBarNumber (or first section)
  const activeSectionIdx = useMemo(() => {
    if (sections.length === 0) return -1;
    if (activeBarNumber !== null) {
      const idx = sections.findIndex(
        (s) => activeBarNumber >= s.fromBar && activeBarNumber <= s.toBar,
      );
      if (idx >= 0) return idx;
    }
    return 0;
  }, [sections, activeBarNumber]);

  const currentSection =
    activeSectionIdx >= 0 ? sections[activeSectionIdx] : null;

  // Reset to compact section mode when switching tabs with many bars
  const tabFirstBar = bars[0]?.number ?? null;
  useEffect(() => {
    setShowAllBars(bars.length <= 16 || sections.length === 0);
  }, [bars.length, sections.length, tabFirstBar]);

  const visibleBars = useMemo(() => {
    if (showAllBars || !currentSection) return bars;
    return bars.filter(
      (b) =>
        b.number >= currentSection.fromBar && b.number <= currentSection.toBar,
    );
  }, [bars, showAllBars, currentSection]);

  const hiddenSelectedCount = useMemo(() => {
    if (showAllBars || !currentSection) return 0;
    const visibleSet = new Set(visibleBars.map((b) => b.number));
    return selectedBars.filter((b) => !visibleSet.has(b)).length;
  }, [showAllBars, currentSection, visibleBars, selectedBars]);

  const selectValue = showAllBars
    ? 'all'
    : activeSectionIdx >= 0
      ? String(activeSectionIdx)
      : 'all';

  return (
    <section className="tab-panel bar-strip-panel" aria-label="Bar selector">
      <div className="bar-strip-toolbar">
        <div className="bar-strip-sections">
          {sections.length > 0 && (
            <>
              <label className="bar-section-label">
                <span>Section:</span>
                <select
                  className="tab-compact-select"
                  value={selectValue}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === 'all') {
                      setShowAllBars(true);
                      onSelectBars(availableBars, availableBars[0]);
                    } else {
                      const idx = Number(val);
                      const sec = sections[idx];
                      if (sec) {
                        setShowAllBars(false);
                        const range = selectBarRange(
                          sec.fromBar,
                          sec.toBar,
                          availableBars,
                        );
                        onSelectBars(range, range[0]);
                      }
                    }
                    e.currentTarget.blur();
                  }}
                  aria-label="Select song section"
                >
                  {sections.map((sec, idx) => (
                    <option key={`${sec.name}-${sec.fromBar}-${idx}`} value={String(idx)}>
                      {sec.name} ({sec.fromBar}-{sec.toBar})
                    </option>
                  ))}
                  <option value="all">All Bars ({availableBars.length})</option>
                </select>
              </label>

              <button
                type="button"
                className={`micro-btn ${showAllBars ? 'is-active' : ''}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setShowAllBars((prev) => !prev);
                }}
                title={showAllBars ? 'Show only current section bars' : 'Expand all bars in tab'}
              >
                {showAllBars ? 'Section Only' : `All ${availableBars.length}`}
              </button>
            </>
          )}

          {hiddenSelectedCount > 0 && (
            <button
              type="button"
              className="micro-btn"
              onClick={() => setShowAllBars(true)}
              title="Some bars in your loop cycle are outside this section. Click to show all bars."
            >
              +{hiddenSelectedCount} outside
            </button>
          )}
        </div>

        <div className="bar-strip-actions">
          <div className="tab-step-group" role="group" aria-label="Step bars">
            <button
              type="button"
              className="micro-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onStepActiveBar(-1);
              }}
              title="Previous bar in cycle"
              aria-label="Previous bar"
            >
              <ChevronLeft size={12} />
            </button>
            <span className="tab-step-label mono-num">
              {activeBarNumber !== null ? `Bar ${activeBarNumber}` : 'Bar -'}
            </span>
            <button
              type="button"
              className="micro-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onStepActiveBar(1);
              }}
              title="Next bar in cycle"
              aria-label="Next bar"
            >
              <ChevronRight size={12} />
            </button>
          </div>

          {activeBarNumber !== null && (
            <button
              type="button"
              className="micro-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onSelectBars([activeBarNumber], activeBarNumber);
              }}
              title="Loop only the currently inspected bar"
            >
              Only #{activeBarNumber}
            </button>
          )}
          <span className="bar-selection-summary mono-num" title="Active loop cycle">
            Cycle: {summary}
          </span>
        </div>
      </div>

      <div
        className={`bar-grid ${showAllBars ? 'is-expanded' : 'is-scoped'}`}
        role="group"
        aria-label="Bars in tab"
      >
        {visibleBars.map((bar) => {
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
