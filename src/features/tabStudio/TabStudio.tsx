import { useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileMusic,
  Info,
  Play,
  RefreshCw,
} from 'lucide-react';
import { formatBarSelectionSummary } from '../../lib/tab/selection';
import type { ChordShapeNote } from '../../types/tab';
import { BarStrip } from './components/BarStrip';
import { HitCards } from './components/HitCards';
import { MiniTab } from './components/MiniTab';
import { PracticeGroupsPanel } from './components/PracticeGroupsPanel';
import { ReviewPanel } from './components/ReviewPanel';
import { StringsView } from './components/StringsView';
import { TabListPanel } from './components/TabListPanel';
import { useTabProject } from './hooks/useTabProject';
import './tabStudio.css';

export interface TabStudioStatusSummary {
  title: string;
  cycleSummary: string;
  currentBar: number | null;
  tempo: number | null;
}

export interface TabStudioProps {
  inTauri: boolean;
  active: boolean;
  tabsFolder?: string;
  onOpenSettings: () => void;
  onStatusChange?: (status: TabStudioStatusSummary) => void;
}

function formatFretGrip(notes: readonly ChordShapeNote[]): string {
  return [...notes]
    .sort((a, b) => b.s - a.s)
    .map((n) => n.f)
    .join('-');
}

export function TabStudio({
  inTauri,
  active,
  tabsFolder,
  onOpenSettings,
  onStatusChange,
}: TabStudioProps) {
  const {
    tabsDir,
    tabList,
    isLoadingList,
    listError,
    activeFileName,
    isLoadingProject,
    loadError,
    validationResult,
    normalizedProject,
    studioState,
    selectedBars,
    activeBarNumber,
    activeEventIndex,
    activeBar,
    selectTabFile,
    refreshAll,
    setSelectedBars,
    toggleBarSelection,
    focusBarAndEvent,
    stepActiveBar,
    setShapeAlternative,
    saveCustomGroup,
    deleteCustomGroup,
  } = useTabProject({
    inTauri,
    active,
    tabsFolderKey: tabsFolder ?? '',
  });

  const availableBars = useMemo(
    () => normalizedProject?.bars.map((b) => b.number) ?? [],
    [normalizedProject],
  );

  useEffect(() => {
    if (!onStatusChange) return;
    if (!normalizedProject) {
      onStatusChange({
        title: activeFileName ?? 'No tab loaded',
        cycleSummary: 'Ready',
        currentBar: null,
        tempo: null,
      });
      return;
    }

    onStatusChange({
      title: `${normalizedProject.artist} - ${normalizedProject.title}`,
      cycleSummary: formatBarSelectionSummary(selectedBars, availableBars),
      currentBar: activeBarNumber,
      tempo: activeBar?.tempo ?? normalizedProject.tempo,
    });
  }, [
    onStatusChange,
    normalizedProject,
    activeFileName,
    selectedBars,
    availableBars,
    activeBarNumber,
    activeBar,
  ]);

  const shapeEntries = useMemo(() => {
    if (!normalizedProject) return [];
    return Object.entries(normalizedProject.shapes).filter(
      ([, shape]) => shape.alternatives && shape.alternatives.length > 0,
    );
  }, [normalizedProject]);

  const activeAnnotations = useMemo(() => {
    if (!normalizedProject || activeBarNumber === null) return [];
    return normalizedProject.annotations.filter((ann) =>
      ann.bars.includes(activeBarNumber),
    );
  }, [normalizedProject, activeBarNumber]);

  const activeHasValidationError = Boolean(
    loadError || (validationResult && !validationResult.valid),
  );

  return (
    <div className={`studio-body tab-studio-body ${!active ? 'is-tab-hidden' : ''}`}>
      <TabListPanel
        tabsDir={tabsDir}
        items={tabList}
        activeFileName={activeFileName}
        activeHasValidationError={activeHasValidationError}
        isLoading={isLoadingList || isLoadingProject}
        onSelect={selectTabFile}
        onRefresh={() => void refreshAll()}
        onOpenSettings={onOpenSettings}
      />

      <main className="editor-workspace tab-studio-workspace">
        {!inTauri ? (
          <div className="tab-empty-card">
            <Info size={24} />
            <h2>Tab Studio works in the desktop window</h2>
            <p>
              Launch with <code>npm.cmd run tauri dev</code> to read local{' '}
              <code>tabs/*.tab.json</code> projects and save practice state.
            </p>
          </div>
        ) : listError ? (
          <div className="tab-error-card" role="alert">
            <AlertTriangle size={20} />
            <div>
              <h3>Could not scan tabs folder</h3>
              <p>{listError}</p>
              <button
                type="button"
                className="studio-btn"
                onClick={() => void refreshAll()}
              >
                <RefreshCw size={12} />
                <span>Retry</span>
              </button>
            </div>
          </div>
        ) : tabList.length === 0 && !isLoadingList ? (
          <div className="tab-empty-card">
            <FileMusic size={28} />
            <h2>No tabs found yet</h2>
            <p>
              Add a validated <code>*.tab.json</code> file into{' '}
              <code className="mono-num">{tabsDir || 'tabs/'}</code> (or choose a
              different folder in Settings) and click Refresh.
            </p>
            <button
              type="button"
              className="studio-btn is-primary"
              onClick={() => void refreshAll()}
            >
              <RefreshCw size={12} />
              <span>Refresh Folder</span>
            </button>
          </div>
        ) : activeHasValidationError ? (
          <div className="tab-validation-card" role="alert">
            <div className="tab-validation-head">
              <div className="tab-validation-title">
                <AlertTriangle size={16} />
                <span>
                  Invalid tab file: <code className="mono-num">{activeFileName}</code>
                </span>
              </div>
              <button
                type="button"
                className="studio-btn"
                onClick={() => void refreshAll()}
              >
                <RefreshCw size={12} />
                <span>Reload</span>
              </button>
            </div>
            {loadError && <p className="tab-validation-msg">{loadError}</p>}
            {validationResult && validationResult.errors.length > 0 && (
              <ul className="tab-validation-list mono-num">
                {validationResult.errors.map((err, idx) => (
                  <li key={idx}>
                    <strong>[{err.path}]</strong> {err.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : !normalizedProject || !activeBar ? (
          <div className="tab-empty-card">
            <RefreshCw size={20} className="spin-icon" />
            <p>Loading tab project…</p>
          </div>
        ) : (
          <div className="tab-workspace-stack">
            {/* Project header & transport preview */}
            <header className="tab-panel tab-project-header">
              <div className="tab-project-meta">
                <div className="tab-project-title-row">
                  <h1 className="tab-project-title">
                    {normalizedProject.artist} - {normalizedProject.title}
                  </h1>
                  <span className="tab-track-pill">
                    {normalizedProject.track.name} ({normalizedProject.track.tone})
                  </span>
                </div>
                <div className="tab-project-specs mono-num">
                  <span>{activeBar.tempo} BPM</span>
                  <span>
                    {activeBar.timeSignature[0]}/{activeBar.timeSignature[1]}
                  </span>
                  <span>Tuning: {normalizedProject.tuning.join(' ')}</span>
                  {normalizedProject.capo > 0 && (
                    <span>Capo {normalizedProject.capo}</span>
                  )}
                  <span>{normalizedProject.bars.length} bars</span>
                </div>
              </div>

              <div className="tab-project-controls">
                {shapeEntries.map(([shapeName, shape]) => {
                  const totalAlts = 1 + (shape.alternatives?.length ?? 0);
                  const currentAlt =
                    (studioState?.shapeAlternatives?.[shapeName] ?? 0) % totalAlts;
                  const nextAlt = (currentAlt + 1) % totalAlts;
                  const gripNotes =
                    currentAlt === 0
                      ? shape.notes
                      : shape.alternatives![currentAlt - 1];
                  const gripLabel =
                    currentAlt === 0 && shape.name
                      ? shape.name
                      : formatFretGrip(gripNotes);

                  return (
                    <button
                      key={shapeName}
                      type="button"
                      className="studio-btn"
                      onClick={() => void setShapeAlternative(shapeName, nextAlt)}
                      title={`Switch ${shapeName} fingering`}
                    >
                      {shapeName}: {gripLabel}
                    </button>
                  );
                })}

                <div className="tab-step-group" role="group" aria-label="Step bars">
                  <button
                    type="button"
                    className="micro-btn"
                    onClick={() => stepActiveBar(-1)}
                    title="Previous bar in cycle"
                    aria-label="Previous bar"
                  >
                    <ChevronLeft size={13} />
                  </button>
                  <span className="tab-step-label mono-num">
                    Bar {activeBar.number}
                  </span>
                  <button
                    type="button"
                    className="micro-btn"
                    onClick={() => stepActiveBar(1)}
                    title="Next bar in cycle"
                    aria-label="Next bar"
                  >
                    <ChevronRight size={13} />
                  </button>
                </div>

                <button
                  type="button"
                  className="studio-btn"
                  disabled
                  title="Audio playback engine will be added in Phase 4"
                >
                  <Play size={12} />
                  <span>Play (Phase 4)</span>
                </button>
              </div>
            </header>

            <BarStrip
              bars={normalizedProject.bars}
              sections={normalizedProject.sections}
              selectedBars={selectedBars}
              activeBarNumber={activeBar.number}
              uncertainItems={normalizedProject.review.uncertain}
              onToggleBar={toggleBarSelection}
              onSelectBars={(bars, focusBar) => setSelectedBars(bars, focusBar, 0)}
            />

            <MiniTab
              bars={normalizedProject.bars}
              tuning={normalizedProject.tuning}
              selectedBars={selectedBars}
              activeBarNumber={activeBar.number}
              activeEventIndex={activeEventIndex}
              onSelectEvent={(barNum, evIdx) =>
                focusBarAndEvent(barNum, evIdx, false)
              }
            />

            <StringsView
              bar={activeBar}
              activeEventIndex={activeEventIndex}
              tuning={normalizedProject.tuning}
              shapes={normalizedProject.shapes}
              shapeAlternatives={studioState?.shapeAlternatives}
            />

            <HitCards
              bar={activeBar}
              activeEventIndex={activeEventIndex}
              onSelectEvent={(evIdx) =>
                focusBarAndEvent(activeBar.number, evIdx, false)
              }
            />

            {activeAnnotations.length > 0 && (
              <section className="tab-panel tab-annotations-panel" aria-label="Bar practice notes">
                <div className="tab-annotations-title">
                  Practice Notes (Bar {activeBar.number})
                </div>
                <ul className="tab-annotations-list">
                  {activeAnnotations.map((ann, idx) => (
                    <li key={idx}>{ann.text}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </main>

      <aside className="loops-pane tab-studio-right-pane">
        <PracticeGroupsPanel
          availableBars={availableBars}
          selectedBars={selectedBars}
          suggestedGroups={normalizedProject?.suggestedGroups ?? []}
          customGroups={studioState?.customGroups ?? []}
          onApplyGroup={(bars) => setSelectedBars(bars, bars[0], 0)}
          onSaveCustomGroup={saveCustomGroup}
          onDeleteCustomGroup={deleteCustomGroup}
        />

        <ReviewPanel
          uncertain={normalizedProject?.review.uncertain ?? []}
          activeBarNumber={activeBarNumber}
          activeEventIndex={activeEventIndex}
          onJumpToItem={(barNum, evIdx) => focusBarAndEvent(barNum, evIdx, true)}
        />
      </aside>
    </div>
  );
}
