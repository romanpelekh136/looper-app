import { useMemo, useState } from 'react';
import { Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import type { LoopBounds } from '../lib/loopBounds';
import { formatTime } from '../lib/time';
import type { LoopSegment } from '../types';

export interface LoopsPanelProps {
  loops: LoopSegment[];
  activeLoopId: string | null;
  bounds: LoopBounds;
  durationSec: number;
  hasVideo: boolean;
  onCreateLoop: (name: string) => void;
  onApplyLoop: (loop: LoopSegment) => void;
  onUpdateLoopBounds: (loopId: string) => void;
  onRenameLoop: (loopId: string, name: string) => void;
  onDeleteLoop: (loopId: string) => void;
}

export function LoopsPanel({
  loops,
  activeLoopId,
  bounds,
  durationSec,
  hasVideo,
  onCreateLoop,
  onApplyLoop,
  onUpdateLoopBounds,
  onRenameLoop,
  onDeleteLoop,
}: LoopsPanelProps) {
  const [newLoopName, setNewLoopName] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const [editingLoopId, setEditingLoopId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const canCreate = hasVideo && durationSec > 0;

  const filteredLoops = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return loops;
    return loops.filter((loop) => loop.name.toLowerCase().includes(q));
  }, [loops, filterQuery]);

  const activeLoop = useMemo(
    () => loops.find((l) => l.id === activeLoopId) ?? null,
    [loops, activeLoopId],
  );

  const activeBoundsModified =
    Boolean(activeLoop) &&
    (Math.abs(bounds.startSec - activeLoop!.startSec) >= 0.05 ||
      Math.abs(bounds.endSec - activeLoop!.endSec) >= 0.05);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) return;
    onCreateLoop(newLoopName);
    setNewLoopName('');
  };

  const startRename = (loop: LoopSegment) => {
    setEditingLoopId(loop.id);
    setDraftName(loop.name);
  };

  const commitRename = (loopId: string) => {
    const trimmed = draftName.trim();
    if (trimmed) {
      onRenameLoop(loopId, trimmed);
    }
    setEditingLoopId(null);
  };

  const cancelRename = () => {
    setEditingLoopId(null);
    setDraftName('');
  };

  const countLabel =
    filterQuery.trim().length > 0
      ? `${filteredLoops.length}/${loops.length}`
      : `${loops.length}`;

  return (
    <aside className="loops-pane" aria-label="Saved A-B loops">
      <div className="pane-header">
        <span>Saved Loops</span>
        <span className="mono-num pane-count">{countLabel}</span>
      </div>

      {/* Quick Save Current A-B + Filter */}
      <div className="loops-pane-controls">
        <form className="loop-create-form" onSubmit={handleCreateSubmit}>
          <input
            type="text"
            className="studio-input loop-name-input"
            value={newLoopName}
            disabled={!canCreate}
            onChange={(e) => setNewLoopName(e.target.value)}
            placeholder="Loop name (e.g. Solo 1)"
            aria-label="New loop name"
          />
          <button
            type="submit"
            className="studio-btn loop-save-btn"
            disabled={!canCreate}
            onClick={(e) => e.currentTarget.blur()}
            title="Save current A-B range as a named loop"
          >
            <Plus size={12} />
            <span>Save A-B</span>
          </button>
        </form>

        <div className="loops-filter-box">
          <Search size={12} className="library-search-icon" />
          <input
            type="search"
            className="library-search-input"
            value={filterQuery}
            disabled={loops.length === 0}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter loops..."
            aria-label="Filter saved loops"
          />
          {filterQuery && (
            <button
              type="button"
              className="icon-ghost-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                setFilterQuery('');
              }}
              title="Clear filter"
              aria-label="Clear filter"
            >
              <X size={11} />
            </button>
          )}
        </div>
      </div>

      {/* Classic Win2K ListView Table */}
      <div className="loops-table-frame">
        <div className="loops-table-header mono-num">
          <div className="col-no">#</div>
          <div className="col-name">Name</div>
          <div className="col-range">A - B</div>
          <div className="col-len">Len</div>
        </div>

        <div className="loops-table-body">
          {!hasVideo ? (
            <div className="pane-empty">
              <p>Open a video to create and manage A-B loops.</p>
            </div>
          ) : loops.length === 0 ? (
            <div className="pane-empty">
              <p>Set A and B on the timeline and click &ldquo;Save A-B&rdquo;.</p>
            </div>
          ) : filteredLoops.length === 0 ? (
            <div className="pane-empty">
              <p>No loops match &ldquo;{filterQuery.trim()}&rdquo;.</p>
            </div>
          ) : (
            filteredLoops.map((loop) => {
              const originalIndex = loops.findIndex((l) => l.id === loop.id) + 1;
              const isActive = loop.id === activeLoopId;
              const isEditing = editingLoopId === loop.id;
              const lenSec = Math.max(0, loop.endSec - loop.startSec);

              return (
                <div
                  key={loop.id}
                  role="button"
                  tabIndex={0}
                  className={`loop-table-row ${isActive ? 'is-active' : ''}`}
                  onClick={() => {
                    if (!isEditing) onApplyLoop(loop);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    startRename(loop);
                  }}
                  onKeyDown={(e) => {
                    if (isEditing) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onApplyLoop(loop);
                    }
                  }}
                  title={`${loop.name} (${formatTime(loop.startSec)} - ${formatTime(loop.endSec)}) · Double-click to rename`}
                >
                  <div className="col-no mono-num">
                    {String(originalIndex).padStart(2, '0')}
                  </div>
                  <div className="col-name">
                    {isEditing ? (
                      <input
                        type="text"
                        className="studio-input loop-rename-input"
                        value={draftName}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setDraftName(e.target.value)}
                        onBlur={() => commitRename(loop.id)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitRename(loop.id);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelRename();
                          }
                        }}
                        aria-label="Rename loop"
                      />
                    ) : (
                      <span className="loop-row-name-text">{loop.name}</span>
                    )}
                  </div>
                  <div className="col-range mono-num">
                    {formatTime(loop.startSec, { showTenths: false })}-
                    {formatTime(loop.endSec, { showTenths: false })}
                  </div>
                  <div className="col-len mono-num">{lenSec.toFixed(1)}s</div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Selected Loop Actions Footer (fixed height, zero row clutter) */}
      <div className="loops-pane-footer">
        <button
          type="button"
          className={`micro-btn loops-footer-btn ${activeBoundsModified ? 'is-on' : ''}`}
          disabled={!activeLoop}
          onClick={(e) => {
            e.currentTarget.blur();
            if (activeLoop) onUpdateLoopBounds(activeLoop.id);
          }}
          title="Overwrite selected loop with current A-B bounds"
        >
          <RefreshCw size={11} />
          <span>Update</span>
        </button>

        <button
          type="button"
          className="micro-btn loops-footer-btn"
          disabled={!activeLoop}
          onClick={(e) => {
            e.currentTarget.blur();
            if (activeLoop) startRename(activeLoop);
          }}
          title="Rename selected loop"
        >
          <Pencil size={11} />
          <span>Rename</span>
        </button>

        <button
          type="button"
          className="micro-btn loops-footer-btn is-danger-text"
          disabled={!activeLoop}
          onClick={(e) => {
            e.currentTarget.blur();
            if (activeLoop) onDeleteLoop(activeLoop.id);
          }}
          title="Delete selected loop"
        >
          <Trash2 size={11} />
          <span>Delete</span>
        </button>
      </div>
    </aside>
  );
}
