import { AlertCircle, CheckCircle2 } from 'lucide-react';
import type { ReviewUncertainItem } from '../../../types/tab';

export interface ReviewPanelProps {
  uncertain: ReviewUncertainItem[];
  activeBarNumber: number | null;
  activeEventIndex: number;
  onJumpToItem: (barNumber: number, eventIndex: number) => void;
}

export function ReviewPanel({
  uncertain,
  activeBarNumber,
  activeEventIndex,
  onJumpToItem,
}: ReviewPanelProps) {
  return (
    <div className="review-panel-section">
      <div className="pane-header">
        <span>Check by Ear</span>
        <span className="pane-count mono-num">{uncertain.length}</span>
      </div>

      <div className="review-list">
        {uncertain.length === 0 ? (
          <div className="review-empty">
            <CheckCircle2 size={14} />
            <span>No uncertain spots flagged in this tab.</span>
          </div>
        ) : (
          uncertain.map((item, idx) => {
            const targetEvent = item.event ?? 0;
            const isFocused =
              item.bar === activeBarNumber &&
              (item.event === undefined || item.event === activeEventIndex);

            return (
              <button
                key={`${item.bar}-${item.event ?? 'bar'}-${idx}`}
                type="button"
                className={`review-item-btn ${isFocused ? 'is-active' : ''}`}
                onClick={() => onJumpToItem(item.bar, targetEvent)}
              >
                <div className="review-item-top">
                  <AlertCircle size={12} className="review-item-icon" />
                  <span className="mono-num">
                    Bar {item.bar}
                    {item.event !== undefined ? ` · Hit #${item.event + 1}` : ''}
                  </span>
                </div>
                <p className="review-item-text">{item.text}</p>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
