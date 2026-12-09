import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteTabProject,
  listTabProjects,
  readStudioState,
  readTabProject,
  saveTabProject,
  writeStudioState,
} from '../../../lib/api';
import { normalizeTabProject } from '../../../lib/tab/format';
import {
  createDefaultStudioState,
  selectBarRange,
  toggleBarInSelection,
} from '../../../lib/tab/selection';
import { validateTabProject } from '../../../lib/tab/validate';
import type {
  NormalizedTabBar,
  NormalizedTabProject,
  StudioCustomGroup,
  StudioState,
  TabFileSummary,
  TabProject,
  ValidationResult,
} from '../../../types/tab';

export interface UseTabProjectOptions {
  inTauri: boolean;
  active: boolean;
  tabsFolderKey?: string;
}

export interface UseTabProjectResult {
  tabsDir: string;
  tabList: TabFileSummary[];
  isLoadingList: boolean;
  listError: string | null;
  activeFileName: string | null;
  isLoadingProject: boolean;
  loadError: string | null;
  validationResult: ValidationResult | null;
  rawProject: TabProject | null;
  normalizedProject: NormalizedTabProject | null;
  studioState: StudioState | null;
  selectedBars: number[];
  activeBarNumber: number | null;
  activeEventIndex: number;
  activeBar: NormalizedTabBar | null;
  selectTabFile: (fileName: string) => void;
  closeActiveTab: () => void;
  saveAndOpenTab: (tabId: string, rawJson: string) => Promise<void>;
  removeTabFile: (fileName: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  setSelectedBars: (bars: number[], focusBar?: number, focusEvent?: number) => void;
  toggleBarSelection: (barNumber: number, shiftKey?: boolean) => void;
  focusBarAndEvent: (barNumber: number, eventIndex?: number, ensureInCycle?: boolean) => void;
  stepActiveBar: (delta: -1 | 1) => void;
  setShapeAlternative: (shapeName: string, altIndex: number) => Promise<void>;
  patchStudioState: (patch: Partial<StudioState>, immediate?: boolean) => void;
  saveCustomGroup: (name: string, bars: number[]) => Promise<void>;
  deleteCustomGroup: (groupId: string) => Promise<void>;
}

export function useTabProject({
  inTauri,
  active,
  tabsFolderKey = '',
}: UseTabProjectOptions): UseTabProjectResult {
  const [tabsDir, setTabsDir] = useState('');
  const [tabList, setTabList] = useState<TabFileSummary[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [activeFileName, setActiveFileName] = useState<string | null>(null);
  const [isLoadingProject, setIsLoadingProject] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [validationResult, setValidationResult] = useState<ValidationResult | null>(null);
  const [rawProject, setRawProject] = useState<TabProject | null>(null);
  const [studioState, setStudioState] = useState<StudioState | null>(null);

  const [selectedBars, setSelectedBarsState] = useState<number[]>([]);
  const [activeBarNumber, setActiveBarNumber] = useState<number | null>(null);
  const [activeEventIndex, setActiveEventIndex] = useState(0);

  const activeFileRef = useRef<string | null>(null);
  const lastModifiedRef = useRef<number | null>(null);
  const lastLoadedTabIdRef = useRef<string | null>(null);
  const selectedBarsRef = useRef<number[]>([]);
  const activeBarRef = useRef<number | null>(null);
  const persistTimerRef = useRef<number | null>(null);

  activeFileRef.current = activeFileName;
  selectedBarsRef.current = selectedBars;
  activeBarRef.current = activeBarNumber;

  const persistStudioState = useCallback(
    async (next: StudioState) => {
      if (!inTauri) return;
      try {
        await writeStudioState(next.tabId, {
          ...next,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Non-fatal sidecar persistence failure
      }
    },
    [inTauri],
  );

  const schedulePersistSelectedBars = useCallback(
    (bars: number[], currentStudio: StudioState | null) => {
      if (!inTauri || !currentStudio) return;
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      const nextState: StudioState = {
        ...currentStudio,
        selectedBars: bars,
      };
      setStudioState(nextState);
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        void persistStudioState(nextState);
      }, 300);
    },
    [inTauri, persistStudioState],
  );

  useEffect(() => {
    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
    };
  }, []);

  const loadTabFile = useCallback(
    async (fileName: string, preserveSelectionIfSameTab: boolean, knownModifiedMs?: number) => {
      if (!inTauri) return;
      setIsLoadingProject(true);
      setLoadError(null);

      try {
        const res = await readTabProject(fileName);
        let parsed: unknown;
        try {
          parsed = JSON.parse(res.rawJson);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setRawProject(null);
          setStudioState(null);
          setValidationResult(null);
          setLoadError(`Invalid JSON syntax: ${msg}`);
          lastModifiedRef.current = knownModifiedMs ?? null;
          return;
        }

        const validation = validateTabProject(parsed, { expectedId: res.id });
        setValidationResult(validation);
        if (!validation.valid) {
          setRawProject(null);
          setStudioState(null);
          setLoadError(null);
          lastModifiedRef.current = knownModifiedMs ?? null;
          return;
        }

        const project = parsed as TabProject;
        let loadedStudio: StudioState | null = null;
        try {
          loadedStudio = await readStudioState(project.id);
        } catch {
          loadedStudio = null;
        }

        const resolvedStudio: StudioState = loadedStudio
          ? {
              ...createDefaultStudioState(project.id),
              ...loadedStudio,
              tabId: project.id,
              syncPoints: Array.isArray(loadedStudio.syncPoints)
                ? loadedStudio.syncPoints
                : [],
              customGroups: Array.isArray(loadedStudio.customGroups)
                ? loadedStudio.customGroups
                : [],
            }
          : createDefaultStudioState(project.id);

        const availableBars = project.bars.map((b) => b.number);
        const isSameTab =
          preserveSelectionIfSameTab && lastLoadedTabIdRef.current === project.id;

        let nextSelected: number[] = [];
        if (isSameTab) {
          nextSelected = availableBars.filter((b) =>
            selectedBarsRef.current.includes(b),
          );
        } else if (resolvedStudio.selectedBars && resolvedStudio.selectedBars.length > 0) {
          nextSelected = availableBars.filter((b) =>
            resolvedStudio.selectedBars!.includes(b),
          );
        }
        if (nextSelected.length === 0) {
          nextSelected = [...availableBars];
        }

        let nextActiveBar: number | null = null;
        if (
          isSameTab &&
          activeBarRef.current !== null &&
          availableBars.includes(activeBarRef.current)
        ) {
          nextActiveBar = activeBarRef.current;
        } else {
          nextActiveBar = nextSelected[0] ?? availableBars[0] ?? null;
        }

        lastLoadedTabIdRef.current = project.id;
        lastModifiedRef.current = knownModifiedMs ?? null;
        setRawProject(project);
        setStudioState(resolvedStudio);
        setSelectedBarsState(nextSelected);
        setActiveBarNumber(nextActiveBar);
        if (!isSameTab) {
          setActiveEventIndex(0);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setRawProject(null);
        setStudioState(null);
        setValidationResult(null);
        setLoadError(msg);
      } finally {
        setIsLoadingProject(false);
      }
    },
    [inTauri],
  );

  const refreshAll = useCallback(
    async (forceReloadActive = true) => {
      if (!inTauri) return;
      setIsLoadingList(true);
      setListError(null);

      try {
        const res = await listTabProjects();
        setTabsDir(res.tabsDir);
        setTabList(res.items);

        const currentName = activeFileRef.current;
        const stillExists = currentName
          ? res.items.find((i) => i.fileName === currentName)
          : undefined;

        if (!stillExists) {
          setActiveFileName(null);
          setRawProject(null);
          setStudioState(null);
          setValidationResult(null);
          setLoadError(null);
          setSelectedBarsState([]);
          setActiveBarNumber(null);
          lastLoadedTabIdRef.current = null;
          lastModifiedRef.current = null;
          return;
        }

        const fileChanged =
          lastModifiedRef.current === null ||
          lastModifiedRef.current !== stillExists.modifiedMs;

        if (forceReloadActive || fileChanged) {
          await loadTabFile(
            stillExists.fileName,
            true,
            stillExists.modifiedMs,
          );
        }
      } catch (err) {
        setListError(err instanceof Error ? err.message : String(err));
      } finally {
        setIsLoadingList(false);
      }
    },
    [inTauri, loadTabFile],
  );

  useEffect(() => {
    if (!inTauri) return;
    void refreshAll(true);
  }, [inTauri, tabsFolderKey, refreshAll]);

  useEffect(() => {
    if (!inTauri || !active) return;
    const onFocus = () => {
      void refreshAll(false);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [inTauri, active, refreshAll]);

  const normalizedProject = useMemo(() => {
    if (!rawProject) return null;
    return normalizeTabProject(rawProject, studioState?.shapeAlternatives);
  }, [rawProject, studioState?.shapeAlternatives]);

  const availableBars = useMemo(
    () => normalizedProject?.bars.map((b) => b.number) ?? [],
    [normalizedProject],
  );

  const activeBar = useMemo(() => {
    if (!normalizedProject || activeBarNumber === null) return null;
    return (
      normalizedProject.bars.find((b) => b.number === activeBarNumber) ??
      normalizedProject.bars[0] ??
      null
    );
  }, [normalizedProject, activeBarNumber]);

  const selectTabFile = useCallback(
    (fileName: string) => {
      setActiveFileName(fileName);
      const summary = tabList.find((i) => i.fileName === fileName);
      void loadTabFile(fileName, false, summary?.modifiedMs);
    },
    [tabList, loadTabFile],
  );

  const closeActiveTab = useCallback(() => {
    setActiveFileName(null);
    setRawProject(null);
    setStudioState(null);
    setValidationResult(null);
    setLoadError(null);
    setSelectedBarsState([]);
    setActiveBarNumber(null);
    setActiveEventIndex(0);
    lastLoadedTabIdRef.current = null;
    lastModifiedRef.current = null;
  }, []);

  const saveAndOpenTab = useCallback(
    async (tabId: string, rawJson: string) => {
      if (!inTauri) return;
      const summary = await saveTabProject(tabId, rawJson);
      const res = await listTabProjects();
      setTabsDir(res.tabsDir);
      setTabList(res.items);
      setActiveFileName(summary.fileName);
      await loadTabFile(summary.fileName, false, summary.modifiedMs);
    },
    [inTauri, loadTabFile],
  );

  const removeTabFile = useCallback(
    async (fileName: string) => {
      if (!inTauri) return;
      await deleteTabProject(fileName);
      if (activeFileRef.current === fileName) {
        closeActiveTab();
      }
      const res = await listTabProjects();
      setTabsDir(res.tabsDir);
      setTabList(res.items);
    },
    [inTauri, closeActiveTab],
  );

  const setSelectedBars = useCallback(
    (bars: number[], focusBar?: number, focusEvent = 0) => {
      const validSet = new Set(availableBars);
      const ordered = availableBars.filter((b) => bars.includes(b) && validSet.has(b));
      const finalBars =
        ordered.length > 0
          ? ordered
          : availableBars.length > 0
            ? [availableBars[0]]
            : [];

      setSelectedBarsState(finalBars);
      if (focusBar !== undefined && availableBars.includes(focusBar)) {
        setActiveBarNumber(focusBar);
        setActiveEventIndex(focusEvent);
      } else if (
        activeBarRef.current === null ||
        !finalBars.includes(activeBarRef.current)
      ) {
        setActiveBarNumber(finalBars[0] ?? null);
        setActiveEventIndex(0);
      }

      schedulePersistSelectedBars(finalBars, studioState);
    },
    [availableBars, schedulePersistSelectedBars, studioState],
  );

  const toggleBarSelection = useCallback(
    (barNumber: number, shiftKey = false) => {
      if (!availableBars.includes(barNumber)) return;

      if (shiftKey && activeBarRef.current !== null) {
        const ranged = selectBarRange(activeBarRef.current, barNumber, availableBars);
        setSelectedBarsState(ranged);
        setActiveBarNumber(barNumber);
        setActiveEventIndex(0);
        schedulePersistSelectedBars(ranged, studioState);
        return;
      }

      const next = toggleBarInSelection(
        selectedBarsRef.current,
        barNumber,
        availableBars,
      );
      setSelectedBarsState(next);
      if (next.includes(barNumber)) {
        setActiveBarNumber(barNumber);
      } else if (activeBarRef.current === barNumber) {
        setActiveBarNumber(next[0] ?? null);
      }
      setActiveEventIndex(0);
      schedulePersistSelectedBars(next, studioState);
    },
    [availableBars, schedulePersistSelectedBars, studioState],
  );

  const focusBarAndEvent = useCallback(
    (barNumber: number, eventIndex = 0, ensureInCycle = false) => {
      if (!normalizedProject) return;
      const bar = normalizedProject.bars.find((b) => b.number === barNumber);
      if (!bar) return;

      const clampedEv = Math.max(0, Math.min(bar.events.length - 1, eventIndex));
      setActiveBarNumber(barNumber);
      setActiveEventIndex(clampedEv);

      if (ensureInCycle && !selectedBarsRef.current.includes(barNumber)) {
        const next = availableBars.filter(
          (b) => b === barNumber || selectedBarsRef.current.includes(b),
        );
        setSelectedBarsState(next);
        schedulePersistSelectedBars(next, studioState);
      }
    },
    [normalizedProject, availableBars, schedulePersistSelectedBars, studioState],
  );

  const stepActiveBar = useCallback(
    (delta: -1 | 1) => {
      const pool = selectedBarsRef.current.length > 0 ? selectedBarsRef.current : availableBars;
      if (pool.length === 0) return;
      const idx = activeBarRef.current !== null ? pool.indexOf(activeBarRef.current) : -1;
      const nextIdx =
        idx === -1
          ? 0
          : (idx + delta + pool.length) % pool.length;
      setActiveBarNumber(pool[nextIdx]);
      setActiveEventIndex(0);
    },
    [availableBars],
  );

  const setShapeAlternative = useCallback(
    async (shapeName: string, altIndex: number) => {
      if (!studioState) return;
      const next: StudioState = {
        ...studioState,
        shapeAlternatives: {
          ...(studioState.shapeAlternatives ?? {}),
          [shapeName]: altIndex,
        },
      };
      setStudioState(next);
      await persistStudioState(next);
    },
    [studioState, persistStudioState],
  );

  const patchStudioState = useCallback(
    (patch: Partial<StudioState>, immediate = false) => {
      setStudioState((prev) => {
        if (!prev) return prev;
        const next: StudioState = {
          ...prev,
          ...patch,
          tabId: prev.tabId,
        };
        if (inTauri) {
          if (persistTimerRef.current !== null) {
            window.clearTimeout(persistTimerRef.current);
            persistTimerRef.current = null;
          }
          if (immediate) {
            void persistStudioState(next);
          } else {
            persistTimerRef.current = window.setTimeout(() => {
              persistTimerRef.current = null;
              void persistStudioState(next);
            }, 300);
          }
        }
        return next;
      });
    },
    [inTauri, persistStudioState],
  );

  const saveCustomGroup = useCallback(
    async (name: string, bars: number[]) => {
      if (!studioState) return;
      const trimmed = name.trim();
      if (!trimmed || bars.length === 0) return;

      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `grp-${Date.now()}`;

      const newGroup: StudioCustomGroup = {
        id,
        name: trimmed,
        bars: availableBars.filter((b) => bars.includes(b)),
      };
      const next: StudioState = {
        ...studioState,
        customGroups: [...studioState.customGroups, newGroup],
      };
      setStudioState(next);
      await persistStudioState(next);
    },
    [studioState, availableBars, persistStudioState],
  );

  const deleteCustomGroup = useCallback(
    async (groupId: string) => {
      if (!studioState) return;
      const next: StudioState = {
        ...studioState,
        customGroups: studioState.customGroups.filter((g) => g.id !== groupId),
      };
      setStudioState(next);
      await persistStudioState(next);
    },
    [studioState, persistStudioState],
  );

  const handleManualRefresh = useCallback(async () => {
    await refreshAll(true);
  }, [refreshAll]);

  return {
    tabsDir,
    tabList,
    isLoadingList,
    listError,
    activeFileName,
    isLoadingProject,
    loadError,
    validationResult,
    rawProject,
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
    refreshAll: handleManualRefresh,
    setSelectedBars,
    toggleBarSelection,
    focusBarAndEvent,
    stepActiveBar,
    setShapeAlternative,
    patchStudioState,
    saveCustomGroup,
    deleteCustomGroup,
  };
}
