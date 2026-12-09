import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  FileMusic,
  Guitar,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { filterTabSummaries } from '../../../lib/tab/selection';
import type { TabFileSummary } from '../../../types/tab';
import type { AddTabModalTab } from './AddTabModal';

export interface TabLibraryHubProps {
  tabsDir: string;
  items: TabFileSummary[];
  isLoading: boolean;
  isBusySaving?: boolean;
  onSelect: (fileName: string) => void;
  onOpenAddTab: (initialTab: AddTabModalTab) => void;
  onLoadExample: () => void;
  onRequestDelete: (item: TabFileSummary) => void;
  onRefresh: () => void;
}

export function TabLibraryHub({
  tabsDir,
  items,
  isLoading,
  isBusySaving = false,
  onSelect,
  onOpenAddTab,
  onLoadExample,
  onRequestDelete,
  onRefresh,
}: TabLibraryHubProps) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(
    () => filterTabSummaries(items, query),
    [items, query],
  );

  return (
    <div className="tab-hub">
      <section className="tab-panel tab-hub-hero">
        <div className="tab-hub-hero-copy">
          <div className="tab-hub-title-row">
            <Guitar size={18} className="tab-hub-title-icon" />
            <h1 className="tab-hub-title">Tab Studio</h1>
            <span className="tab-hub-folder-badge mono-num" title={tabsDir || 'tabs/'}>
              {tabsDir || 'tabs/'}
            </span>
          </div>
          <p className="tab-hub-subtitle">
            Practice any song with an interactive guitar fretboard, strum cards, real guitar audio, and track sync.
          </p>
        </div>

        <div className="tab-hub-actions">
          <button
            type="button"
            className="studio-btn is-primary"
            onClick={() => onOpenAddTab('gp')}
            disabled={isBusySaving}
          >
            <Plus size={12} />
            <span>Add Song</span>
          </button>
          <button
            type="button"
            className="studio-btn"
            onClick={onRefresh}
            disabled={isLoading}
            title="Rescan tabs folder"
          >
            <RefreshCw size={12} className={isLoading ? 'spin-icon' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {items.length > 3 && (
        <div className="tab-hub-search-bar">
          <Search size={13} className="tab-hub-search-icon" />
          <input
            type="text"
            className="tab-hub-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search songs, artists, or track names..."
            aria-label="Search tab projects"
          />
          <span className="tab-hub-search-count mono-num">
            {filtered.length} / {items.length}
          </span>
        </div>
      )}

      {items.length === 0 ? (
        <section className="tab-panel tab-hub-quickstart">
          <h2 className="tab-hub-quickstart-title">Add your first song in seconds</h2>
          <ol className="tab-hub-steps">
            <li>
              <strong>Full songs (fastest):</strong> Click <strong>Add Song</strong> and drop a Guitar Pro file (<code>.gp3</code>, <code>.gp4</code>, <code>.gp5</code>, <code>.gpx</code>, <code>.gp</code>, MusicXML) from Ultimate Guitar, GuitarProTabs.org, or GProTab.net – you can even combine Lead + Rhythm into one guitar part.
            </li>
            <li>
              <strong>Short riffs from screenshots:</strong> Click <strong>Create with AI</strong> to copy the prompt, attach tab screenshots in Gemini / ChatGPT / Claude, and paste the JSON reply.
            </li>
            <li>
              <strong>Try immediately:</strong> Load the built-in 4-bar demo riff to test the fretboard, hit cards, and guitar tone right now.
            </li>
          </ol>
          <div className="tab-hub-quickstart-actions">
            <button
              type="button"
              className="studio-btn is-primary"
              onClick={() => onOpenAddTab('gp')}
              disabled={isBusySaving}
            >
              <Guitar size={12} />
              <span>Import Guitar Pro (.gp)</span>
            </button>
            <button
              type="button"
              className="studio-btn"
              onClick={() => onOpenAddTab('ai')}
              disabled={isBusySaving}
            >
              <Sparkles size={12} />
              <span>Create with AI</span>
            </button>
            <button
              type="button"
              className="studio-btn"
              onClick={onLoadExample}
              disabled={isBusySaving}
            >
              <FileMusic size={12} />
              <span>Try Built-in Example Riff</span>
            </button>
          </div>
        </section>
      ) : filtered.length === 0 ? (
        <section className="tab-panel tab-hub-empty-filter">
          <p>No tab projects match &ldquo;{query}&rdquo;.</p>
          <button type="button" className="micro-btn" onClick={() => setQuery('')}>
            Clear Search
          </button>
        </section>
      ) : (
        <div className="tab-hub-grid" role="list" aria-label="Saved tab projects">
          {filtered.map((item) => {
            const hasError = Boolean(item.parseError);
            return (
              <div
                key={item.fileName}
                role="listitem"
                tabIndex={0}
                className={`tab-hub-card ${hasError ? 'is-invalid' : ''}`}
                onClick={() => onSelect(item.fileName)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(item.fileName);
                  }
                }}
              >
                <div className="tab-hub-card-top">
                  <div className="tab-hub-card-titles">
                    <h2 className="tab-hub-card-title" title={item.title ?? item.fileName}>
                      {item.title ?? item.fileName}
                    </h2>
                    <span className="tab-hub-card-artist">
                      {item.artist || item.fileName}
                    </span>
                  </div>

                  <button
                    type="button"
                    className="icon-ghost-btn tab-hub-delete-btn"
                    title={`Delete ${item.fileName}`}
                    aria-label={`Delete ${item.title ?? item.fileName}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRequestDelete(item);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div className="tab-hub-card-badges">
                  {item.trackName && (
                    <span className="tab-track-pill" title={item.trackName}>
                      {item.trackName}
                    </span>
                  )}
                  {item.hasStudioState && (
                    <span className="tab-sync-pill" title="Saved sync points or practice groups">
                      Synced
                    </span>
                  )}
                  {hasError && (
                    <span className="tab-invalid-pill" title={item.parseError ?? 'Invalid file'}>
                      <AlertTriangle size={10} />
                      <span>Invalid</span>
                    </span>
                  )}
                </div>

                <div className="tab-hub-card-footer mono-num">
                  <span>
                    {item.barCount !== undefined && item.barCount !== null
                      ? `${item.barCount} bars`
                      : 'Unknown bars'}
                  </span>
                  <span>
                    {item.tempo !== undefined && item.tempo !== null
                      ? `${item.tempo} BPM`
                      : ''}
                  </span>
                  <span className="tab-hub-open-hint">Open →</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
