import { useState, type FormEvent } from 'react';
import { BookmarkPlus, Layers, Trash2 } from 'lucide-react';
import { formatBarSelectionSummary } from '../../../lib/tab/selection';
import type { StudioCustomGroup, SuggestedGroup } from '../../../types/tab';

export interface PracticeGroupsPanelProps {
  availableBars: number[];
  selectedBars: number[];
  suggestedGroups: SuggestedGroup[];
  customGroups: StudioCustomGroup[];
  onApplyGroup: (bars: number[]) => void;
  onSaveCustomGroup: (name: string, bars: number[]) => Promise<void>;
  onDeleteCustomGroup: (groupId: string) => Promise<void>;
}

function sameBars(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function PracticeGroupsPanel({
  availableBars,
  selectedBars,
  suggestedGroups,
  customGroups,
  onApplyGroup,
  onSaveCustomGroup,
  onDeleteCustomGroup,
}: PracticeGroupsPanelProps) {
  const [groupName, setGroupName] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const orderedSelected = availableBars.filter((b) => selectedBars.includes(b));
  const defaultPlaceholder = formatBarSelectionSummary(orderedSelected, availableBars);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (orderedSelected.length === 0 || isSaving) return;
    const finalName = groupName.trim() || defaultPlaceholder;
    setIsSaving(true);
    try {
      await onSaveCustomGroup(finalName, orderedSelected);
      setGroupName('');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="practice-groups-section">
      <div className="pane-header">
        <span>Practice Groups</span>
        <span className="pane-count mono-num">
          {customGroups.length + suggestedGroups.length}
        </span>
      </div>

      <form className="group-create-form" onSubmit={(e) => void handleSave(e)}>
        <input
          type="text"
          className="group-name-input"
          value={groupName}
          onChange={(e) => setGroupName(e.target.value)}
          placeholder={`Group name (${defaultPlaceholder})`}
          aria-label="New practice group name"
        />
        <button
          type="submit"
          className="studio-btn is-primary"
          disabled={orderedSelected.length === 0 || isSaving}
          title="Save selected bars as a custom practice group"
        >
          <BookmarkPlus size={12} />
          <span>Save</span>
        </button>
      </form>

      <div className="practice-groups-list">
        {customGroups.length > 0 && (
          <div className="group-sublist">
            <div className="group-sublist-title">My Groups</div>
            {customGroups.map((grp) => {
              const active = sameBars(orderedSelected, grp.bars);
              return (
                <div
                  key={grp.id}
                  className={`practice-group-row ${active ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="practice-group-main"
                    onClick={() => onApplyGroup(grp.bars)}
                    title={`Select bars: ${formatBarSelectionSummary(grp.bars, availableBars)}`}
                  >
                    <span className="practice-group-name">{grp.name}</span>
                    <span className="practice-group-bars mono-num">
                      {formatBarSelectionSummary(grp.bars, availableBars)}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-ghost-btn"
                    onClick={() => void onDeleteCustomGroup(grp.id)}
                    title="Delete custom group"
                    aria-label={`Delete ${grp.name}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="group-sublist">
          <div className="group-sublist-title">Suggested Chunks</div>
          {suggestedGroups.length === 0 ? (
            <div className="group-empty-hint">
              <Layers size={14} />
              <span>Select bars on the left and save custom loops here.</span>
            </div>
          ) : (
            suggestedGroups.map((grp, idx) => {
              const active = sameBars(orderedSelected, grp.bars);
              return (
                <button
                  key={`${grp.name}-${idx}`}
                  type="button"
                  className={`practice-group-card ${active ? 'is-active' : ''}`}
                  onClick={() => onApplyGroup(grp.bars)}
                >
                  <div className="practice-group-card-top">
                    <span className="practice-group-name">{grp.name}</span>
                    <span className="practice-group-bars mono-num">
                      {formatBarSelectionSummary(grp.bars, availableBars)}
                    </span>
                  </div>
                  {grp.note && <div className="practice-group-note">{grp.note}</div>}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
