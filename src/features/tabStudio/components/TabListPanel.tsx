import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  FileMusic,
  FolderOpen,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { filterTabSummaries } from '../../../lib/tab/selection';
import type { TabFileSummary } from '../../../types/tab';

export interface TabListPanelProps {
  tabsDir: string;
  items: TabFileSummary[];
  activeFileName: string | null;
  activeHasValidationError: boolean;
  isLoading: boolean;
  onSelect: (fileName: string) => void;
  onOpenAddTab: () => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
}

export function TabListPanel({
  tabsDir,
  items,
  activeFileName,
  activeHasValidationError,
  isLoading,
  onSelect,
  onOpenAddTab,
  onRefresh,
  onOpenSettings,
}: TabListPanelProps) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(
    () => filterTabSummaries(items, query),
    [items, query],
  );

  return (
    <aside className="library-pane">
      <div className="pane-header">
        <span>Tabs</span>
        <div className="tab-pane-header-right">
          <span className="pane-count mono-num">{items.length}</span>
          <button
            type="button"
            className="tab-header-icon-btn"
            onClick={onOpenAddTab}
            title="Add tab (.tab.json or AI)"
            aria-label="Add tab"
          >
            <Plus size={11} />
          </button>
          <button
            type="button"
            className="tab-header-icon-btn"
            onClick={onRefresh}
            disabled={isLoading}
            title="Refresh tabs folder"
            aria-label="Refresh tabs folder"
          >
            <RefreshCw size={11} className={isLoading ? 'spin-icon' : ''} />
          </button>
        </div>
      </div>

      <div className="library-search-box">
        <Search size={12} className="library-search-icon" />
        <input
          type="text"
          className="library-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter tabs..."
          aria-label="Filter tabs"
        />
      </div>

      <div className="library-list" role="listbox" aria-label="Tab projects">
        {filtered.length === 0 ? (
          <div className="pane-empty">
            <FileMusic size={20} />
            <p>
              {items.length === 0
                ? 'No *.tab.json files found in the tabs folder.'
                : 'No tabs match your search.'}
            </p>
            {items.length === 0 && (
              <button
                type="button"
                className="micro-btn is-primary"
                onClick={onOpenAddTab}
              >
                <Plus size={11} />
                <span>Add Tab</span>
              </button>
            )}
          </div>
        ) : (
          filtered.map((item) => {
            const isActive = item.fileName === activeFileName;
            const hasError =
              Boolean(item.parseError) || (isActive && activeHasValidationError);

            return (
              <div
                key={item.fileName}
                role="option"
                aria-selected={isActive}
                tabIndex={0}
                className={`tab-list-item ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelect(item.fileName)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(item.fileName);
                  }
                }}
              >
                <div className="tab-list-item-top">
                  <span className="tab-list-title" title={item.title ?? item.fileName}>
                    {item.title ?? item.fileName}
                  </span>
                  {hasError && (
                    <span className="tab-invalid-pill" title={item.parseError ?? 'Validation error'}>
                      <AlertTriangle size={10} />
                      <span>Invalid</span>
                    </span>
                  )}
                </div>

                <div className="tab-list-sub">
                  <span className="tab-list-artist">
                    {item.artist
                      ? `${item.artist}${item.trackName ? ` - ${item.trackName}` : ''}`
                      : item.fileName}
                  </span>
                </div>

                <div className="tab-list-meta mono-num">
                  {item.barCount !== undefined && item.barCount !== null && (
                    <span>{item.barCount} bars</span>
                  )}
                  {item.tempo !== undefined && item.tempo !== null && (
                    <span>{item.tempo} BPM</span>
                  )}
                  {item.hasStudioState && <span className="tab-sync-pill">Sync</span>}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="library-footer tab-list-footer">
        <span className="tab-folder-path mono-num" title={tabsDir || 'tabs/'}>
          {tabsDir || 'tabs/'}
        </span>
        <button
          type="button"
          className="micro-btn"
          onClick={onOpenSettings}
          title="Change tabs folder in Settings"
        >
          <FolderOpen size={11} />
          <span>Folder…</span>
        </button>
      </div>
    </aside>
  );
}
