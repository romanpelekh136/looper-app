import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileMusic,
  Info,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  downloadSoundfont,
  getAudioOverview,
  importLocalSoundfont,
  listSoundfonts,
  onSoundfontDownloadProgress,
  pickSoundfontFile,
  renderPracticeAudio,
} from '../../lib/api';
import { formatBarSelectionSummary } from '../../lib/tab/selection';
import type { Song } from '../../types';
import type { AudioOverviewData, AudioSourceKind, SoundFontListResponse } from '../../types/tab';
import { BarStrip } from './components/BarStrip';
import { HitCards } from './components/HitCards';
import { MiniTab } from './components/MiniTab';
import { MiniWaveformStrip } from './components/MiniWaveformStrip';
import { MixerPopover } from './components/MixerPopover';
import { PracticeGroupsPanel } from './components/PracticeGroupsPanel';
import { ReviewPanel } from './components/ReviewPanel';
import { SoundFontControl } from './components/SoundFontControl';
import { StringsView } from './components/StringsView';
import { SyncWorkspace } from './components/SyncWorkspace';
import { TabListPanel } from './components/TabListPanel';
import { TabTransportBar, type TabStudioMode } from './components/TabTransportBar';
import { useTabPlayer } from './hooks/useTabPlayer';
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
  modalOpen?: boolean;
  tabsFolder?: string;
  tabSoundfont?: string;
  librarySongs?: Song[];
  cachedVideoIds?: ReadonlySet<string>;
  looperCurrentTime?: number;
  looperYoutubeId?: string | null;
  onOpenSettings: () => void;
  onTabSoundfontChange?: (fileName: string | undefined) => void;
  onStatusChange?: (status: TabStudioStatusSummary) => void;
}

type PracticeViewMode = 'cards' | 'tab' | 'split';
type RightPaneTab = 'groups' | 'review';

const TEXT_INPUT_TYPES = new Set([
  'text',
  'search',
  'url',
  'email',
  'password',
  'number',
  'tel',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return true;
  }
  if (target instanceof HTMLInputElement) {
    return TEXT_INPUT_TYPES.has((target.type || 'text').toLowerCase());
  }
  return false;
}

const EMPTY_CACHED_SET = new Set<string>();

export function TabStudio({
  inTauri,
  active,
  modalOpen = false,
  tabsFolder,
  tabSoundfont,
  librarySongs = [],
  cachedVideoIds = EMPTY_CACHED_SET,
  looperCurrentTime = 0,
  looperYoutubeId = null,
  onOpenSettings,
  onTabSoundfontChange,
  onStatusChange,
}: TabStudioProps) {
  const [studioMode, setStudioMode] = useState<TabStudioMode>('practice');
  const [practiceView, setPracticeView] = useState<PracticeViewMode>('cards');
  const [leftOpen, setLeftOpen] = useState(true);
  const [leftAutoCollapsed, setLeftAutoCollapsed] = useState(false);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightPaneTab>('groups');
  const [overview, setOverview] = useState<AudioOverviewData | null>(null);
  const [isLoadingOverview, setIsLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [soundfontList, setSoundfontList] = useState<SoundFontListResponse | null>(null);
  const [isDownloadingSf2, setIsDownloadingSf2] = useState(false);
  const [downloadingPresetId, setDownloadingPresetId] = useState<string | null>(null);
  const [sf2DownloadPct, setSf2DownloadPct] = useState<number | null>(null);
  const [sf2ActionError, setSf2ActionError] = useState<string | null>(null);
  const [sfBannerDismissed, setSfBannerDismissed] = useState(false);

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
    setShapeAlternative,
    patchStudioState,
    saveCustomGroup,
    deleteCustomGroup,
  } = useTabProject({
    inTauri,
    active,
    tabsFolderKey: tabsFolder ?? '',
  });

  // Auto-collapse left drawer once a single tab loads so the guitar workspace stays clean
  useEffect(() => {
    if (!leftAutoCollapsed && tabList.length === 1 && normalizedProject) {
      setLeftOpen(false);
      setLeftAutoCollapsed(true);
    }
  }, [leftAutoCollapsed, tabList.length, normalizedProject]);

  const audioSource = useMemo<AudioSourceKind | null>(() => {
    if (studioState?.audioLocalPath) {
      return { kind: 'localFile', path: studioState.audioLocalPath };
    }
    const ytId = studioState?.audioYoutubeId ?? normalizedProject?.audio?.youtubeId;
    if (ytId && cachedVideoIds.has(ytId)) {
      return { kind: 'youtube', videoId: ytId };
    }
    return null;
  }, [
    studioState?.audioLocalPath,
    studioState?.audioYoutubeId,
    normalizedProject?.audio?.youtubeId,
    cachedVideoIds,
  ]);

  const handlePlayheadTick = useCallback(
    (barNumber: number, eventIndex: number) => {
      focusBarAndEvent(barNumber, eventIndex, false);
    },
    [focusBarAndEvent],
  );

  const {
    isPlaying,
    isRawPreviewPlaying,
    rawPreviewTimeSec,
    playBeatIndex,
    playheadTrackTimeRef,
    speed,
    mixer,
    isRenderingTrack,
    trackStatusText,
    trackError,
    soundfontStatus,
    soundfontLabel,
    soundfontError,
    togglePlay,
    startRawPreview,
    stopRawPreview,
    auditionEvent,
    setSpeed,
    updateMixer,
    setSoundFontSource,
  } = useTabPlayer({
    inTauri,
    active,
    project: normalizedProject,
    studioState,
    selectedBars,
    audioSource,
    renderRegionAudio: renderPracticeAudio,
    onPatchStudioState: patchStudioState,
    onPlayheadTick: handlePlayheadTick,
  });

  // Scan installed SoundFonts on mount / refresh
  const refreshSoundfonts = useCallback(async () => {
    if (!inTauri) return;
    try {
      const list = await listSoundfonts();
      setSoundfontList(list);
    } catch {
      // Non-fatal; fallback synth remains active
    }
  }, [inTauri]);

  useEffect(() => {
    if (!inTauri) return;
    void refreshSoundfonts();
    let unlisten: (() => void) | undefined;
    void onSoundfontDownloadProgress((prog) => {
      setSf2DownloadPct(prog.percent ?? null);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [inTauri, refreshSoundfonts]);

  // Keep engine SoundFont synchronized with settings + installed list
  useEffect(() => {
    if (!inTauri || !soundfontList) return;
    if (tabSoundfont === 'synth') {
      void setSoundFontSource(null);
      return;
    }
    const targetEntry = tabSoundfont
      ? soundfontList.installed.find((e) => e.fileName === tabSoundfont)
      : soundfontList.installed[0];

    if (targetEntry) {
      if (!tabSoundfont && onTabSoundfontChange) {
        onTabSoundfontChange(targetEntry.fileName);
      }
      void setSoundFontSource(targetEntry);
    } else {
      void setSoundFontSource(null);
    }
  }, [inTauri, soundfontList, tabSoundfont, setSoundFontSource, onTabSoundfontChange]);

  const handleSelectSoundfont = useCallback(
    (value: string) => {
      setSf2ActionError(null);
      if (value === 'synth') {
        onTabSoundfontChange?.('synth');
      } else {
        onTabSoundfontChange?.(value);
      }
    },
    [onTabSoundfontChange],
  );

  const handleDownloadPresetSf2 = useCallback(
    async (presetId: string) => {
      if (!inTauri || isDownloadingSf2) return;
      setIsDownloadingSf2(true);
      setDownloadingPresetId(presetId);
      setSf2DownloadPct(0);
      setSf2ActionError(null);
      try {
        const entry = await downloadSoundfont(presetId);
        await refreshSoundfonts();
        onTabSoundfontChange?.(entry.fileName);
      } catch (err) {
        setSf2ActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setIsDownloadingSf2(false);
        setDownloadingPresetId(null);
        setSf2DownloadPct(null);
      }
    },
    [inTauri, isDownloadingSf2, refreshSoundfonts, onTabSoundfontChange],
  );

  const handleImportLocalSf2 = useCallback(async () => {
    if (!inTauri || isDownloadingSf2) return;
    setSf2ActionError(null);
    const chosen = await pickSoundfontFile();
    if (!chosen) return;
    try {
      const entry = await importLocalSoundfont(chosen);
      await refreshSoundfonts();
      onTabSoundfontChange?.(entry.fileName);
    } catch (err) {
      setSf2ActionError(err instanceof Error ? err.message : String(err));
    }
  }, [inTauri, isDownloadingSf2, refreshSoundfonts, onTabSoundfontChange]);

  const selectedSf2Value = useMemo(() => {
    if (tabSoundfont === 'synth') return 'synth';
    if (
      tabSoundfont &&
      soundfontList?.installed.some((e) => e.fileName === tabSoundfont)
    ) {
      return tabSoundfont;
    }
    return 'synth';
  }, [tabSoundfont, soundfontList]);

  // Load audio overview waveform whenever audioSource changes
  const audioSourceKey = audioSource
    ? audioSource.kind === 'youtube'
      ? `yt:${audioSource.videoId}`
      : `file:${audioSource.path}`
    : '';
  useEffect(() => {
    if (!inTauri || !audioSource) {
      setOverview(null);
      setOverviewError(null);
      setIsLoadingOverview(false);
      return;
    }
    let cancelled = false;
    setIsLoadingOverview(true);
    setOverviewError(null);
    void getAudioOverview(audioSource)
      .then((res) => {
        if (!cancelled) {
          setOverview(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setOverview(null);
          setOverviewError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingOverview(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [inTauri, audioSourceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active || modalOpen || !normalizedProject) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) {
        return;
      }
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, modalOpen, normalizedProject, togglePlay]);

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
  const uncertainCount = normalizedProject?.review.uncertain.length ?? 0;

  const showLeftDrawer =
    leftOpen || Boolean(listError) || tabList.length === 0 || activeHasValidationError;

  return (
    <div
      className={`studio-body tab-studio-body ${!active ? 'is-tab-hidden' : ''}`}
    >
      {showLeftDrawer && (
        <TabListPanel
          tabsDir={tabsDir}
          items={tabList}
          activeFileName={activeFileName}
          activeHasValidationError={activeHasValidationError}
          isLoading={isLoadingList || isLoadingProject}
          onSelect={(fileName) => {
            selectTabFile(fileName);
            if (tabList.length >= 1) {
              setLeftOpen(false);
            }
          }}
          onRefresh={() => void refreshAll()}
          onOpenSettings={onOpenSettings}
        />
      )}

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
            <p>Loading tab project...</p>
          </div>
        ) : (
          <div className="tab-workspace-stack">
            <TabTransportBar
              title={`${normalizedProject.artist} - ${normalizedProject.title}`}
              trackName={normalizedProject.track.name}
              tempo={activeBar.tempo}
              timeSignature={activeBar.timeSignature}
              tuningSummary={normalizedProject.tuning.join(' ')}
              barCount={normalizedProject.bars.length}
              capo={normalizedProject.capo}
              isPlaying={isPlaying}
              isRenderingTrack={isRenderingTrack}
              speed={speed}
              tone={mixer.tone}
              hasTrack={Boolean(audioSource)}
              studioMode={studioMode}
              leftOpen={showLeftDrawer}
              rightOpen={rightOpen}
              onToggleLeft={() => setLeftOpen((prev) => !prev)}
              onToggleRight={() => setRightOpen((prev) => !prev)}
              onTogglePlay={togglePlay}
              onSpeedChange={setSpeed}
              onToneChange={updateMixer}
              onModeChange={setStudioMode}
              mixerSlot={
                <MixerPopover
                  mixer={mixer}
                  hasTrack={Boolean(audioSource)}
                  shapeEntries={shapeEntries}
                  shapeAlternatives={studioState?.shapeAlternatives}
                  onMixerChange={updateMixer}
                  onChangeShapeAlternative={(shapeName, nextAlt) =>
                    void setShapeAlternative(shapeName, nextAlt)
                  }
                  soundfontSection={
                    <SoundFontControl
                      inTauri={inTauri}
                      soundfontList={soundfontList}
                      selectedValue={selectedSf2Value}
                      soundfontStatus={soundfontStatus}
                      soundfontLabel={soundfontLabel}
                      soundfontError={sf2ActionError ?? soundfontError}
                      downloadProgressPct={sf2DownloadPct}
                      downloadingPresetId={downloadingPresetId}
                      isDownloading={isDownloadingSf2}
                      onSelectSoundfont={handleSelectSoundfont}
                      onDownloadPreset={(id) => void handleDownloadPresetSf2(id)}
                      onImportLocal={() => void handleImportLocalSf2()}
                    />
                  }
                />
              }
            />

            {studioMode === 'sync' ? (
              <SyncWorkspace
                inTauri={inTauri}
                project={normalizedProject}
                studioState={studioState}
                selectedBars={selectedBars}
                activeBarNumber={activeBar.number}
                librarySongs={librarySongs}
                cachedVideoIds={cachedVideoIds}
                looperCurrentTime={looperCurrentTime}
                looperYoutubeId={looperYoutubeId}
                audioSource={audioSource}
                overview={overview}
                isLoadingOverview={isLoadingOverview}
                overviewError={overviewError}
                mixer={mixer}
                isPlaying={isPlaying}
                isRawPreviewPlaying={isRawPreviewPlaying}
                isRenderingTrack={isRenderingTrack}
                rawPreviewTimeSec={rawPreviewTimeSec}
                playheadTrackTimeRef={playheadTrackTimeRef}
                trackStatusText={trackStatusText}
                trackError={trackError}
                onTogglePlayOverlay={togglePlay}
                onStartRawPreview={(sec) => void startRawPreview(sec)}
                onStopRawPreview={stopRawPreview}
                onMixerChange={updateMixer}
                onPatchStudioState={patchStudioState}
                onSelectBar={(barNum) => focusBarAndEvent(barNum, 0, false)}
                onDonePractice={() => setStudioMode('practice')}
              />
            ) : (
              <>
                <BarStrip
                  bars={normalizedProject.bars}
                  sections={normalizedProject.sections}
                  selectedBars={selectedBars}
                  activeBarNumber={activeBar.number}
                  uncertainItems={normalizedProject.review.uncertain}
                  onToggleBar={toggleBarSelection}
                  onSelectBars={(bars, focusBar) =>
                    setSelectedBars(bars, focusBar, 0)
                  }
                />

                {inTauri &&
                  soundfontList &&
                  soundfontList.installed.length === 0 &&
                  !sfBannerDismissed && (
                    <div className="tab-sf-banner">
                      <span className="tab-sf-banner-text">
                        Using basic synth. Download real Fender Electric Guitar samples (~7 MB) for authentic sound:
                      </span>
                      <div className="tab-sf-banner-actions">
                        <button
                          type="button"
                          className="micro-btn is-primary"
                          disabled={isDownloadingSf2}
                          onClick={() => void handleDownloadPresetSf2('freepats-fender-clean')}
                        >
                          <Download size={11} />
                          <span>
                            {isDownloadingSf2 && downloadingPresetId === 'freepats-fender-clean'
                              ? sf2DownloadPct !== null
                                ? `Downloading ${Math.round(sf2DownloadPct)}%`
                                : 'Downloading...'
                              : 'Download Fender Guitar (7 MB)'}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="icon-ghost-btn"
                          onClick={() => setSfBannerDismissed(true)}
                          title="Dismiss hint"
                          aria-label="Dismiss SoundFont banner"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  )}

                {audioSource && (
                  <MiniWaveformStrip
                    overview={overview}
                    bars={normalizedProject.bars}
                    selectedBars={selectedBars}
                    syncPoints={studioState?.syncPoints ?? []}
                    bpmOverride={studioState?.bpmOverride}
                    isPlaying={isPlaying}
                    playheadTrackTimeRef={playheadTrackTimeRef}
                    onOpenSync={() => setStudioMode('sync')}
                  />
                )}

                {trackError && audioSource && (
                  <div className="tab-compact-status is-error" role="alert">
                    Track error: {trackError}
                  </div>
                )}

                <div className="tab-view-bar">
                  <div
                    className="tab-view-switch"
                    role="group"
                    aria-label="Practice view layout"
                  >
                    <button
                      type="button"
                      className={`micro-btn ${practiceView === 'cards' ? 'is-active' : ''}`}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        setPracticeView('cards');
                      }}
                    >
                      Strings + Hits
                    </button>
                    <button
                      type="button"
                      className={`micro-btn ${practiceView === 'tab' ? 'is-active' : ''}`}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        setPracticeView('tab');
                      }}
                    >
                      Tablature
                    </button>
                    <button
                      type="button"
                      className={`micro-btn ${practiceView === 'split' ? 'is-active' : ''}`}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        setPracticeView('split');
                      }}
                    >
                      Both
                    </button>
                  </div>

                  <span className="tab-view-hint mono-num">
                    {audioSource
                      ? trackStatusText
                        ? `Audio: ${trackStatusText}`
                        : `Original audio linked${mixer.stereoSplit ? ' (Track L / Guitar R)' : ''}`
                      : 'Synth mode - open Sync Audio to align with song'}
                  </span>
                </div>

                {(practiceView === 'cards' || practiceView === 'split') && (
                  <>
                    <StringsView
                      bar={activeBar}
                      activeEventIndex={activeEventIndex}
                      playingBeatIndex={isPlaying ? playBeatIndex : null}
                      tuning={normalizedProject.tuning}
                      shapes={normalizedProject.shapes}
                      shapeAlternatives={studioState?.shapeAlternatives}
                    />

                    <HitCards
                      bar={activeBar}
                      activeEventIndex={activeEventIndex}
                      shapes={normalizedProject.shapes}
                      tuning={normalizedProject.tuning}
                      onSelectEvent={(evIdx) => {
                        focusBarAndEvent(activeBar.number, evIdx, false);
                        if (!isPlaying) {
                          auditionEvent(activeBar, evIdx);
                        }
                      }}
                    />
                  </>
                )}

                {(practiceView === 'tab' || practiceView === 'split') && (
                  <MiniTab
                    bars={normalizedProject.bars}
                    tuning={normalizedProject.tuning}
                    selectedBars={selectedBars}
                    activeBarNumber={activeBar.number}
                    activeEventIndex={activeEventIndex}
                    onSelectEvent={(barNum, evIdx) => {
                      focusBarAndEvent(barNum, evIdx, false);
                      const targetBar = normalizedProject.bars.find(
                        (b) => b.number === barNum,
                      );
                      if (targetBar && !isPlaying) {
                        auditionEvent(targetBar, evIdx);
                      }
                    }}
                  />
                )}
              </>
            )}
          </div>
        )}
      </main>

      {rightOpen && (
        <aside className="loops-pane tab-studio-right-pane">
          <div className="tab-right-tabs" role="tablist" aria-label="Right panel tabs">
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'groups'}
              className={`micro-btn tab-right-tab-btn ${rightTab === 'groups' ? 'is-active' : ''}`}
              onClick={() => setRightTab('groups')}
            >
              Groups
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'review'}
              className={`micro-btn tab-right-tab-btn ${rightTab === 'review' ? 'is-active' : ''}`}
              onClick={() => setRightTab('review')}
            >
              Notes &amp; Review ({uncertainCount + activeAnnotations.length})
            </button>
          </div>

          {rightTab === 'groups' ? (
            <PracticeGroupsPanel
              availableBars={availableBars}
              selectedBars={selectedBars}
              suggestedGroups={normalizedProject?.suggestedGroups ?? []}
              customGroups={studioState?.customGroups ?? []}
              onApplyGroup={(bars) => setSelectedBars(bars, bars[0], 0)}
              onSaveCustomGroup={saveCustomGroup}
              onDeleteCustomGroup={deleteCustomGroup}
            />
          ) : (
            <div className="tab-review-stack">
              {activeAnnotations.length > 0 && activeBar && (
                <section
                  className="tab-panel tab-annotations-panel"
                  aria-label="Bar practice notes"
                >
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

              <ReviewPanel
                uncertain={normalizedProject?.review.uncertain ?? []}
                activeBarNumber={activeBarNumber}
                activeEventIndex={activeEventIndex}
                onJumpToItem={(barNum, evIdx) => {
                  focusBarAndEvent(barNum, evIdx, true);
                  setStudioMode('practice');
                }}
              />
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
