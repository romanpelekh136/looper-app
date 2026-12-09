import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  RefreshCw,
  SkipBack,
  Trash2,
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
import { DEMO_TAB_PROJECT } from '../../lib/tab/demoTab';
import { computeFretboardMaxFret } from '../../lib/tab/fretboard';
import { formatBarSelectionSummary } from '../../lib/tab/selection';
import type { Song } from '../../types';
import type {
  AudioOverviewData,
  AudioSourceKind,
  SoundFontListResponse,
  TabFileSummary,
} from '../../types/tab';
import { AddTabModal, type AddTabModalTab } from './components/AddTabModal';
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
import { TabLibraryHub } from './components/TabLibraryHub';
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
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightPaneTab>('groups');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addModalTab, setAddModalTab] = useState<AddTabModalTab>('gp');
  const [deleteTabTarget, setDeleteTabTarget] = useState<TabFileSummary | null>(null);
  const [isDeletingTab, setIsDeletingTab] = useState(false);
  const [isLoadingDemo, setIsLoadingDemo] = useState(false);
  const [overview, setOverview] = useState<AudioOverviewData | null>(null);
  const [isLoadingOverview, setIsLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [soundfontList, setSoundfontList] = useState<SoundFontListResponse | null>(null);
  const [isDownloadingSf2, setIsDownloadingSf2] = useState(false);
  const [downloadingPresetId, setDownloadingPresetId] = useState<string | null>(null);
  const [sf2DownloadPct, setSf2DownloadPct] = useState<number | null>(null);
  const [sf2ActionError, setSf2ActionError] = useState<string | null>(null);
  const [sfBannerDismissed, setSfBannerDismissed] = useState(false);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);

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
    closeActiveTab,
    saveAndOpenTab,
    removeTabFile,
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
    playheadCycleSec,
    playheadTrackTimeRef,
    speed,
    mixer,
    timeline,
    isRenderingTrack,
    trackStatusText,
    trackError,
    soundfontStatus,
    soundfontLabel,
    soundfontError,
    togglePlay,
    stop,
    seekToSec,
    seekToBarEvent,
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
      : soundfontList.installed.find(
          (e) => e.fileName === 'FreePats-Fender-DI-Full.sf2',
        ) ??
        soundfontList.installed.find(
          (e) => e.fileName === 'FreePats-Fender-Clean-Full.sf2',
        ) ??
        soundfontList.installed[0];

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
    if (!active || modalOpen || addModalOpen || deleteTabTarget !== null || !normalizedProject) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) {
        return;
      }
      if (e.code === 'Space') {
        if (e.repeat) return;
        e.preventDefault();
        togglePlay();
        return;
      }
      if (studioMode !== 'practice' || selectedBars.length === 0) return;

      const curIdx = activeBarNumber !== null ? selectedBars.indexOf(activeBarNumber) : 0;
      const safeIdx = curIdx >= 0 ? curIdx : 0;

      if (e.code === 'ArrowLeft') {
        e.preventDefault();
        const prevBar = selectedBars[Math.max(0, safeIdx - 1)];
        if (prevBar !== undefined) {
          seekToBarEvent(prevBar, 0);
        }
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        const nextBar = selectedBars[Math.min(selectedBars.length - 1, safeIdx + 1)];
        if (nextBar !== undefined) {
          seekToBarEvent(nextBar, 0);
        }
      } else if (e.code === 'Home') {
        e.preventDefault();
        seekToSec(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    active,
    modalOpen,
    addModalOpen,
    deleteTabTarget,
    normalizedProject,
    togglePlay,
    studioMode,
    selectedBars,
    activeBarNumber,
    seekToBarEvent,
    seekToSec,
  ]);

  useEffect(() => {
    if (!deleteTabTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDeleteTabTarget(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deleteTabTarget]);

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

  const existingTabIds = useMemo(
    () => new Set(tabList.map((t) => t.id)),
    [tabList],
  );

  const openAddTabModal = useCallback((initial: AddTabModalTab) => {
    setAddModalTab(initial);
    setAddModalOpen(true);
  }, []);

  const handleLoadDemoTab = useCallback(async () => {
    if (!inTauri || isLoadingDemo) return;
    setIsLoadingDemo(true);
    try {
      await saveAndOpenTab(
        DEMO_TAB_PROJECT.id,
        JSON.stringify(DEMO_TAB_PROJECT, null, 2),
      );
      setLeftOpen(false);
    } finally {
      setIsLoadingDemo(false);
    }
  }, [inTauri, isLoadingDemo, saveAndOpenTab]);

  const handleBackToLibrary = useCallback(() => {
    stop();
    setStudioMode('practice');
    closeActiveTab();
  }, [stop, closeActiveTab]);

  const handleConfirmDeleteTab = useCallback(async () => {
    if (!deleteTabTarget || isDeletingTab) return;
    setIsDeletingTab(true);
    try {
      await removeTabFile(deleteTabTarget.fileName);
      setDeleteTabTarget(null);
    } finally {
      setIsDeletingTab(false);
    }
  }, [deleteTabTarget, isDeletingTab, removeTabFile]);

  const scrubAtClientX = useCallback(
    (clientX: number) => {
      const el = scrubberRef.current;
      if (!el || !timeline || timeline.totalRealSec <= 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      seekToSec(frac * timeline.totalRealSec);
    },
    [timeline, seekToSec],
  );

  const cycleBarPosIndex = useMemo(() => {
    if (activeBarNumber === null || selectedBars.length === 0) return 0;
    const idx = selectedBars.indexOf(activeBarNumber);
    return idx >= 0 ? idx : 0;
  }, [activeBarNumber, selectedBars]);

  const activeHasValidationError = Boolean(
    activeFileName && (loadError || (validationResult && !validationResult.valid)),
  );
  const uncertainCount = normalizedProject?.review.uncertain.length ?? 0;

  const projectMaxFret = useMemo(
    () =>
      computeFretboardMaxFret(
        normalizedProject?.bars ?? [],
        activeBar ?? undefined,
      ),
    [normalizedProject?.bars, activeBar],
  );

  const showLeftDrawer =
    activeFileName !== null && (leftOpen || activeHasValidationError);
  const showRightDrawer =
    activeFileName !== null && rightOpen && !activeHasValidationError && Boolean(normalizedProject);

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
            setLeftOpen(false);
          }}
          onOpenAddTab={() => openAddTabModal('gp')}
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
        ) : activeFileName === null ? (
          <TabLibraryHub
            tabsDir={tabsDir}
            items={tabList}
            isLoading={isLoadingList}
            isBusySaving={isLoadingDemo}
            onSelect={(fileName) => {
              selectTabFile(fileName);
              setLeftOpen(false);
            }}
            onOpenAddTab={openAddTabModal}
            onLoadExample={() => void handleLoadDemoTab()}
            onRequestDelete={(item) => setDeleteTabTarget(item)}
            onRefresh={() => void refreshAll()}
          />
        ) : activeHasValidationError ? (
          <div className="tab-validation-card" role="alert">
            <div className="tab-validation-head">
              <div className="tab-validation-title">
                <AlertTriangle size={16} />
                <span>
                  Invalid tab file: <code className="mono-num">{activeFileName}</code>
                </span>
              </div>
              <div className="tab-validation-actions">
                <button
                  type="button"
                  className="studio-btn"
                  onClick={handleBackToLibrary}
                >
                  <ArrowLeft size={12} />
                  <span>Library</span>
                </button>
                <button
                  type="button"
                  className="studio-btn"
                  onClick={() => void refreshAll()}
                >
                  <RefreshCw size={12} />
                  <span>Reload</span>
                </button>
                <button
                  type="button"
                  className="studio-btn is-danger"
                  onClick={() => {
                    const item = tabList.find((t) => t.fileName === activeFileName);
                    if (item) setDeleteTabTarget(item);
                  }}
                >
                  <Trash2 size={12} />
                  <span>Delete</span>
                </button>
              </div>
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
              onBackToLibrary={handleBackToLibrary}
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
                  soundEngineTag={
                    soundfontStatus === 'ready'
                      ? 'SF2'
                      : soundfontStatus === 'loading'
                        ? '...'
                        : 'Synth'
                  }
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

                {timeline && timeline.totalRealSec > 0 && (
                  <div className="tab-panel tab-scrubber-bar">
                    <button
                      type="button"
                      className="micro-btn"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        seekToSec(0);
                      }}
                      title="Restart cycle (Home)"
                      aria-label="Restart cycle"
                    >
                      <SkipBack size={11} />
                    </button>

                    <button
                      type="button"
                      className="micro-btn"
                      disabled={cycleBarPosIndex <= 0}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        const prevBar = selectedBars[Math.max(0, cycleBarPosIndex - 1)];
                        if (prevBar !== undefined) seekToBarEvent(prevBar, 0);
                      }}
                      title="Previous bar (Left Arrow)"
                      aria-label="Previous bar"
                    >
                      <ChevronLeft size={12} />
                    </button>

                    <div
                      ref={scrubberRef}
                      className="tab-scrubber-track"
                      role="slider"
                      tabIndex={0}
                      aria-label="Cycle playback position"
                      aria-valuemin={0}
                      aria-valuemax={Math.round(timeline.totalRealSec * 10) / 10}
                      aria-valuenow={Math.round(playheadCycleSec * 10) / 10}
                      title="Click or drag to seek within current loop"
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        isScrubbingRef.current = true;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        scrubAtClientX(e.clientX);
                      }}
                      onPointerMove={(e) => {
                        if (!isScrubbingRef.current) return;
                        scrubAtClientX(e.clientX);
                      }}
                      onPointerUp={(e) => {
                        isScrubbingRef.current = false;
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                      }}
                      onPointerCancel={() => {
                        isScrubbingRef.current = false;
                      }}
                    >
                      <div
                        className="tab-scrubber-fill"
                        style={{
                          width: `${Math.max(
                            0,
                            Math.min(100, (playheadCycleSec / timeline.totalRealSec) * 100),
                          )}%`,
                        }}
                      />
                      <div className="tab-scrubber-ticks" aria-hidden="true">
                        {timeline.bars.map((sBar, idx) => {
                          const leftPct = (sBar.cycleStartRealSec / timeline.totalRealSec) * 100;
                          const labelStep =
                            timeline.bars.length > 32
                              ? Math.ceil(timeline.bars.length / 10)
                              : timeline.bars.length > 16
                                ? 2
                                : 1;
                          const showLabel = idx % labelStep === 0;
                          return (
                            <span
                              key={sBar.bar.number}
                              className="tab-scrubber-tick"
                              style={{ left: `${leftPct}%` }}
                            >
                              {showLabel && (
                                <span className="tab-scrubber-tick-label mono-num">
                                  {sBar.bar.number}
                                </span>
                              )}
                            </span>
                          );
                        })}
                      </div>
                      <div
                        className="tab-scrubber-thumb"
                        style={{
                          left: `${Math.max(
                            0,
                            Math.min(100, (playheadCycleSec / timeline.totalRealSec) * 100),
                          )}%`,
                        }}
                      />
                    </div>

                    <button
                      type="button"
                      className="micro-btn"
                      disabled={cycleBarPosIndex >= selectedBars.length - 1}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        const nextBar =
                          selectedBars[Math.min(selectedBars.length - 1, cycleBarPosIndex + 1)];
                        if (nextBar !== undefined) seekToBarEvent(nextBar, 0);
                      }}
                      title="Next bar (Right Arrow)"
                      aria-label="Next bar"
                    >
                      <ChevronRight size={12} />
                    </button>

                    <span className="tab-scrubber-readout mono-num">
                      Bar {activeBar.number} ({cycleBarPosIndex + 1}/{selectedBars.length})
                    </span>
                  </div>
                )}

                {inTauri &&
                  soundfontList &&
                  soundfontList.installed.length === 0 &&
                  !sfBannerDismissed && (
                    <div className="tab-sf-banner">
                      <span className="tab-sf-banner-text">
                        Using basic synth. Download Studio Fender Electric Guitar DI (~63 MB) for authentic amp sound:
                      </span>
                      <div className="tab-sf-banner-actions">
                        <button
                          type="button"
                          className="micro-btn is-primary"
                          disabled={isDownloadingSf2}
                          onClick={() => void handleDownloadPresetSf2('freepats-fender-direct')}
                        >
                          <Download size={11} />
                          <span>
                            {isDownloadingSf2 && downloadingPresetId === 'freepats-fender-direct'
                              ? sf2DownloadPct !== null
                                ? `Downloading ${Math.round(sf2DownloadPct)}%`
                                : 'Downloading...'
                              : 'Download Studio Fender DI (63 MB)'}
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
                      Fretboard + Hits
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
                      maxFret={projectMaxFret}
                      capo={normalizedProject.capo}
                    />

                    <HitCards
                      bar={activeBar}
                      activeEventIndex={activeEventIndex}
                      shapes={normalizedProject.shapes}
                      tuning={normalizedProject.tuning}
                      onSelectEvent={(evIdx) => {
                        seekToBarEvent(activeBar.number, evIdx);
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
                      seekToBarEvent(barNum, evIdx);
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

      {showRightDrawer && (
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

      <AddTabModal
        open={addModalOpen}
        inTauri={inTauri}
        initialTab={addModalTab}
        existingIds={existingTabIds}
        onClose={() => setAddModalOpen(false)}
        onSaveTab={async (tabId, rawJson) => {
          await saveAndOpenTab(tabId, rawJson);
          setLeftOpen(false);
        }}
        onLoadExample={handleLoadDemoTab}
      />

      {deleteTabTarget && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !isDeletingTab) {
              setDeleteTabTarget(null);
            }
          }}
        >
          <div
            className="modal-card tab-delete-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="tab-delete-title"
          >
            <div className="modal-header">
              <h2 id="tab-delete-title" className="modal-title">
                Delete Tab Project
              </h2>
              <button
                type="button"
                className="icon-ghost-btn"
                onClick={() => setDeleteTabTarget(null)}
                disabled={isDeletingTab}
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              <p className="tab-delete-text">
                Delete{' '}
                <strong>
                  {deleteTabTarget.title ?? deleteTabTarget.fileName}
                </strong>{' '}
                (<code>{deleteTabTarget.fileName}</code>) and its saved sync/practice state?
              </p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="studio-btn"
                onClick={() => setDeleteTabTarget(null)}
                disabled={isDeletingTab}
              >
                Cancel
              </button>
              <button
                type="button"
                className="studio-btn is-danger"
                onClick={() => void handleConfirmDeleteTab()}
                disabled={isDeletingTab}
              >
                <Trash2 size={12} />
                <span>{isDeletingTab ? 'Deleting...' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
