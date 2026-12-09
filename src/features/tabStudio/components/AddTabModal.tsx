import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  ClipboardPaste,
  FileMusic,
  FolderOpen,
  Guitar,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  pickGuitarProFile,
  pickTabFile,
  readExternalBinaryFile,
  readExternalTabFile,
} from '../../../lib/api';
import {
  buildAiFixPrompt,
  buildAiTabPrompt,
  prepareTabJsonInput,
} from '../../../lib/tab/aiPrompt';
import {
  buildCombinedArrangement,
  parseGuitarProBytes,
  type ParsedGpScore,
} from '../../../lib/tab/gpImport';

export type AddTabModalTab = 'gp' | 'json' | 'ai';

export interface AddTabModalProps {
  open: boolean;
  inTauri: boolean;
  initialTab: AddTabModalTab;
  existingIds: ReadonlySet<string>;
  onClose: () => void;
  onSaveTab: (tabId: string, rawJson: string) => Promise<void>;
  onLoadExample: () => Promise<void>;
}

function chooseDefaultTracks(parsed: ParsedGpScore): {
  mode: 'single' | 'combine';
  primaryIdx: number;
  fillIdx: number | null;
} {
  const guitars = parsed.tracks.filter(
    (t) => t.isGuitarLikely && t.activeBarCount > 0,
  );
  const candidates =
    guitars.length > 0
      ? guitars
      : parsed.tracks.filter((t) => !t.isPercussion && t.activeBarCount > 0);
  const pool = candidates.length > 0 ? candidates : parsed.tracks;

  if (pool.length === 0) {
    return { mode: 'single', primaryIdx: 0, fillIdx: null };
  }
  if (pool.length === 1) {
    return { mode: 'single', primaryIdx: pool[0].index, fillIdx: null };
  }

  const lead =
    pool.find((t) => /\blead\b|solo|melody/i.test(t.name)) ?? pool[0];
  const rhythm =
    pool.find(
      (t) => t.index !== lead.index && /\brhythm\b|chords?|accomp/i.test(t.name),
    ) ?? pool.find((t) => t.index !== lead.index);

  if (rhythm) {
    return {
      mode: 'combine',
      primaryIdx: lead.index,
      fillIdx: rhythm.index,
    };
  }
  return { mode: 'single', primaryIdx: lead.index, fillIdx: null };
}

export function AddTabModal({
  open,
  inTauri,
  initialTab,
  existingIds,
  onClose,
  onSaveTab,
  onLoadExample,
}: AddTabModalProps) {
  const [activeTab, setActiveTab] = useState<AddTabModalTab>(initialTab);

  // Tab 1: Guitar Pro (.gp3/.gp4/.gp5/.gpx/.gp/MusicXML)
  const [gpFileName, setGpFileName] = useState<string | null>(null);
  const [parsedGp, setParsedGp] = useState<ParsedGpScore | null>(null);
  const [gpParseError, setGpParseError] = useState<string | null>(null);
  const [gpTitle, setGpTitle] = useState('');
  const [gpArtist, setGpArtist] = useState('');
  const [gpMode, setGpMode] = useState<'single' | 'combine'>('single');
  const [primaryTrackIdx, setPrimaryTrackIdx] = useState(0);
  const [fillTrackIdx, setFillTrackIdx] = useState<number | null>(null);
  const [showAllTracks, setShowAllTracks] = useState(false);
  const [barOverrides, setBarOverrides] = useState<Record<number, 'primary' | 'fill'>>({});
  const [isGpDragOver, setIsGpDragOver] = useState(false);

  // Tab 2: Tab JSON (File / Paste)
  const [jsonFileName, setJsonFileName] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [jsonReadError, setJsonReadError] = useState<string | null>(null);
  const [isJsonDragOver, setIsJsonDragOver] = useState(false);
  const [copiedFixPrompt, setCopiedFixPrompt] = useState(false);

  // Tab 3: Create with AI
  const [titleHint, setTitleHint] = useState('');
  const [artistHint, setArtistHint] = useState('');
  const [trackHint, setTrackHint] = useState('');
  const [barsHint, setBarsHint] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const gpInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setSaveError(null);
    setGpParseError(null);
    setJsonReadError(null);
    setCopiedPrompt(false);
    setCopiedFixPrompt(false);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const gpVisibleTracks = useMemo(() => {
    if (!parsedGp) return [];
    if (showAllTracks) return parsedGp.tracks;
    const filtered = parsedGp.tracks.filter((t) => t.isGuitarLikely);
    return filtered.length > 0 ? filtered : parsedGp.tracks.filter((t) => !t.isPercussion);
  }, [parsedGp, showAllTracks]);

  const gpResult = useMemo(() => {
    if (!parsedGp || parsedGp.tracks.length === 0) return null;
    return buildCombinedArrangement(parsedGp, {
      mode: gpMode,
      primaryTrackIndex: primaryTrackIdx,
      fillTrackIndex: fillTrackIdx,
      barOverrides,
      title: gpTitle,
      artist: gpArtist,
    });
  }, [parsedGp, gpMode, primaryTrackIdx, fillTrackIdx, barOverrides, gpTitle, gpArtist]);

  const jsonResult = useMemo(
    () =>
      jsonText.trim()
        ? prepareTabJsonInput(jsonText, jsonFileName ?? undefined)
        : null,
    [jsonText, jsonFileName],
  );

  const aiPrompt = useMemo(
    () =>
      buildAiTabPrompt({
        title: titleHint,
        artist: artistHint,
        trackName: trackHint,
        barsHint,
      }),
    [titleHint, artistHint, trackHint, barsHint],
  );

  if (!open) return null;

  const loadGpBuffer = (bytes: Uint8Array, name: string) => {
    setGpParseError(null);
    setSaveError(null);
    try {
      const parsed = parseGuitarProBytes(bytes, name);
      if (parsed.tracks.length === 0 || parsed.barCount === 0) {
        setParsedGp(null);
        setGpParseError('This file contains no playable tracks or bars.');
        return;
      }
      const defaults = chooseDefaultTracks(parsed);
      setGpFileName(name);
      setParsedGp(parsed);
      setGpTitle(parsed.title);
      setGpArtist(parsed.artist);
      setGpMode(defaults.mode);
      setPrimaryTrackIdx(defaults.primaryIdx);
      setFillTrackIdx(defaults.fillIdx);
      setBarOverrides({});
      setShowAllTracks(false);
    } catch (err) {
      setParsedGp(null);
      setGpParseError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleChooseGpFile = async () => {
    setGpParseError(null);
    setSaveError(null);
    if (inTauri) {
      try {
        const path = await pickGuitarProFile();
        if (!path) return;
        const bytes = await readExternalBinaryFile(path);
        const baseName = path.split(/[\\/]/).pop() ?? 'song.gp';
        loadGpBuffer(bytes, baseName);
      } catch (err) {
        setGpParseError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    gpInputRef.current?.click();
  };

  const handleWebGpFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      loadGpBuffer(new Uint8Array(buf), file.name);
    } catch (err) {
      setGpParseError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDropGp = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsGpDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleWebGpFile(file);
    }
  };

  const handleSaveGp = async () => {
    if (!gpResult || !gpResult.validation.valid || isSaving) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      await onSaveTab(gpResult.project.id, gpResult.formattedJson);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleBarOverride = (barIdx: number) => {
    const currentSrc = gpResult?.barSources[barIdx] ?? 'primary';
    const nextSrc: 'primary' | 'fill' = currentSrc === 'fill' ? 'primary' : 'fill';
    setBarOverrides((prev) => ({ ...prev, [barIdx]: nextSrc }));
  };

  const handleToggleSectionSource = (startIdx: number, endIdx: number) => {
    if (!gpResult) return;
    let primaryCount = 0;
    let fillCount = 0;
    for (let i = startIdx; i <= endIdx; i++) {
      if (gpResult.barSources[i] === 'fill') fillCount += 1;
      else primaryCount += 1;
    }
    const target: 'primary' | 'fill' = primaryCount >= fillCount ? 'fill' : 'primary';
    setBarOverrides((prev) => {
      const next = { ...prev };
      for (let i = startIdx; i <= endIdx; i++) {
        next[i] = target;
      }
      return next;
    });
  };

  const handleChooseJsonFile = async () => {
    setJsonReadError(null);
    setSaveError(null);
    if (inTauri) {
      try {
        const path = await pickTabFile();
        if (!path) return;
        const content = await readExternalTabFile(path);
        const baseName = path.split(/[\\/]/).pop() ?? 'imported.tab.json';
        setJsonFileName(baseName);
        setJsonText(content);
      } catch (err) {
        setJsonReadError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    jsonInputRef.current?.click();
  };

  const handleWebJsonFile = async (file: File | undefined) => {
    if (!file) return;
    setJsonReadError(null);
    setSaveError(null);
    try {
      const content = await file.text();
      setJsonFileName(file.name);
      setJsonText(content);
    } catch (err) {
      setJsonReadError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDropJson = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsJsonDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleWebJsonFile(file);
    }
  };

  const handleSaveJson = async () => {
    if (!jsonResult || !jsonResult.ok || !jsonResult.validation.valid || isSaving) {
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    try {
      await onSaveTab(jsonResult.id, jsonResult.formattedJson);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const copyText = async (text: string, onDone: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone();
    } catch {
      // Clipboard may be restricted
    }
  };

  const handleLoadExampleClick = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      await onLoadExample();
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const primaryTrack = parsedGp?.tracks[primaryTrackIdx];
  const fillTrack =
    fillTrackIdx !== null ? parsedGp?.tracks[fillTrackIdx] : undefined;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card add-tab-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-tab-modal-title"
      >
        <div className="modal-header">
          <h2 id="add-tab-modal-title" className="modal-title">
            Add Song to Tab Studio
          </h2>
          <button
            type="button"
            className="icon-ghost-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        <div className="add-tab-tabs" role="tablist" aria-label="Add song methods">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'gp'}
            className={`micro-btn add-tab-tab-btn ${activeTab === 'gp' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('gp')}
          >
            <Guitar size={12} />
            <span>1. Guitar Pro (.gp)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'json'}
            className={`micro-btn add-tab-tab-btn ${activeTab === 'json' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('json')}
          >
            <ClipboardPaste size={12} />
            <span>2. Tab JSON (File / Paste)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ai'}
            className={`micro-btn add-tab-tab-btn ${activeTab === 'ai' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('ai')}
          >
            <Sparkles size={12} />
            <span>3. Create with AI</span>
          </button>
        </div>

        <div className="modal-body add-tab-body">
          {activeTab === 'gp' && (
            <div className="add-tab-pane">
              <input
                ref={gpInputRef}
                type="file"
                accept=".gp3,.gp4,.gp5,.gpx,.gp,.xml,.mxl,.musicxml"
                className="sr-only-input"
                onChange={(e) => void handleWebGpFile(e.target.files?.[0])}
              />

              <div
                className={`add-tab-dropzone ${parsedGp ? 'is-compact' : ''} ${
                  isGpDragOver ? 'is-drag-over' : ''
                }`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsGpDragOver(true);
                }}
                onDragLeave={() => setIsGpDragOver(false)}
                onDrop={handleDropGp}
              >
                <div className="add-tab-drop-row">
                  <Guitar size={18} className="add-tab-drop-icon" />
                  <div className="add-tab-drop-copy">
                    <p className="add-tab-drop-title">
                      {gpFileName
                        ? `Loaded: ${gpFileName}`
                        : 'Drop a Guitar Pro or MusicXML file here (.gp3, .gp4, .gp5, .gpx, .gp, .xml)'}
                    </p>
                    {!parsedGp && (
                      <p className="add-tab-subhint">
                        Imports the whole song in 1 click and lets you combine Lead + Rhythm into one guitar part.
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    className="studio-btn is-primary"
                    onClick={() => void handleChooseGpFile()}
                  >
                    <FolderOpen size={12} />
                    <span>{parsedGp ? 'Change File…' : 'Choose Guitar Pro File…'}</span>
                  </button>
                </div>
              </div>

              {gpParseError && (
                <div className="add-tab-error-box" role="alert">
                  <div className="add-tab-status-title">
                    <AlertTriangle size={14} />
                    <span>Could not parse Guitar Pro file</span>
                  </div>
                  <p className="add-tab-error-msg">{gpParseError}</p>
                </div>
              )}

              {parsedGp && gpResult && (
                <>
                  <div className="add-tab-meta-grid">
                    <label className="add-tab-field">
                      <span>Song Title</span>
                      <input
                        type="text"
                        className="add-tab-input"
                        value={gpTitle}
                        onChange={(e) => setGpTitle(e.target.value)}
                      />
                    </label>
                    <label className="add-tab-field">
                      <span>Artist</span>
                      <input
                        type="text"
                        className="add-tab-input"
                        value={gpArtist}
                        onChange={(e) => setGpArtist(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="gp-combiner-box">
                    <div className="gp-combiner-top">
                      <div className="gp-mode-group" role="group" aria-label="Arrangement mode">
                        <button
                          type="button"
                          className={`micro-btn ${gpMode === 'single' ? 'is-active' : ''}`}
                          onClick={() => setGpMode('single')}
                        >
                          Single Track
                        </button>
                        <button
                          type="button"
                          className={`micro-btn ${gpMode === 'combine' ? 'is-active' : ''}`}
                          disabled={parsedGp.tracks.length < 2}
                          onClick={() => {
                            setGpMode('combine');
                            if (fillTrackIdx === null || fillTrackIdx === primaryTrackIdx) {
                              const alt = parsedGp.tracks.find(
                                (t) => t.index !== primaryTrackIdx && !t.isPercussion,
                              );
                              if (alt) setFillTrackIdx(alt.index);
                            }
                          }}
                        >
                          Combine into 1 Guitar (Lead + Rhythm)
                        </button>
                      </div>

                      <label className="tab-check-label">
                        <input
                          type="checkbox"
                          checked={showAllTracks}
                          onChange={(e) => setShowAllTracks(e.target.checked)}
                        />
                        <span>Show bass &amp; other tracks</span>
                      </label>
                    </div>

                    <div className="gp-track-selects">
                      <label className="add-tab-field">
                        <span>{gpMode === 'combine' ? 'Primary Track (Lead / Main)' : 'Guitar Track'}</span>
                        <select
                          className="add-tab-input"
                          value={primaryTrackIdx}
                          onChange={(e) => {
                            setPrimaryTrackIdx(Number(e.target.value));
                            setBarOverrides({});
                          }}
                        >
                          {(gpVisibleTracks.some((t) => t.index === primaryTrackIdx)
                            ? gpVisibleTracks
                            : parsedGp.tracks
                          ).map((t) => (
                            <option key={t.index} value={t.index}>
                              {t.name} ({t.activeBarCount}/{parsedGp.barCount} bars · {t.tuning.join(' ')})
                            </option>
                          ))}
                        </select>
                      </label>

                      {gpMode === 'combine' && (
                        <label className="add-tab-field">
                          <span>Fill Track (Rhythm / fills rests)</span>
                          <select
                            className="add-tab-input"
                            value={fillTrackIdx ?? ''}
                            onChange={(e) => {
                              const val = e.target.value === '' ? null : Number(e.target.value);
                              setFillTrackIdx(val);
                              setBarOverrides({});
                            }}
                          >
                            {(gpVisibleTracks.some((t) => t.index === fillTrackIdx)
                              ? gpVisibleTracks
                              : parsedGp.tracks
                            )
                              .filter((t) => t.index !== primaryTrackIdx)
                              .map((t) => (
                                <option key={t.index} value={t.index}>
                                  {t.name} ({t.activeBarCount}/{parsedGp.barCount} bars)
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                    </div>

                    {gpMode === 'combine' && fillTrack && (
                      <div className="gp-barmap-wrap">
                        <div className="gp-barmap-head">
                          <span className="gp-barmap-legend">
                            <span className="gp-legend-pill is-primary-src">
                              P: {primaryTrack?.name ?? 'Primary'}
                            </span>
                            <span className="gp-legend-pill is-fill-src">
                              F: {fillTrack.name}
                            </span>
                            <span className="gp-legend-note">
                              Amber dot = both play (click bar or section to switch)
                            </span>
                          </span>
                          <button
                            type="button"
                            className="micro-btn"
                            onClick={() => setBarOverrides({})}
                            disabled={Object.keys(barOverrides).length === 0}
                            title="Reset manual bar overrides to auto-fill"
                          >
                            <RotateCcw size={10} />
                            <span>Auto</span>
                          </button>
                        </div>

                        {parsedGp.sections.length > 0 && (
                          <div className="gp-section-bar">
                            {parsedGp.sections.map((sec, sIdx) => (
                              <button
                                key={`${sec.name}-${sIdx}`}
                                type="button"
                                className="micro-btn gp-section-chip"
                                onClick={() =>
                                  handleToggleSectionSource(sec.startBarIndex, sec.endBarIndex)
                                }
                                title={`Toggle all bars in ${sec.name} (${sec.startBarIndex + 1}-${sec.endBarIndex + 1})`}
                              >
                                {sec.name} ({sec.startBarIndex + 1}-{sec.endBarIndex + 1})
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="gp-barmap-grid" role="group" aria-label="Per-bar track assignment">
                          {gpResult.barSources.map((src, bIdx) => {
                            const pActive = primaryTrack?.activeBarMask[bIdx] ?? false;
                            const fActive = fillTrack.activeBarMask[bIdx] ?? false;
                            const bothPlay = pActive && fActive;
                            const srcClass =
                              src === 'primary'
                                ? 'is-primary-src'
                                : src === 'fill'
                                  ? 'is-fill-src'
                                  : 'is-empty-src';
                            const tag = src === 'primary' ? 'P' : src === 'fill' ? 'F' : '-';

                            return (
                              <button
                                key={bIdx}
                                type="button"
                                className={`gp-bar-chip mono-num ${srcClass} ${
                                  bothPlay ? 'has-both' : ''
                                }`}
                                onClick={() => handleToggleBarOverride(bIdx)}
                                title={`Bar ${bIdx + 1}: using ${
                                  src === 'primary'
                                    ? primaryTrack?.name
                                    : src === 'fill'
                                      ? fillTrack.name
                                      : 'Rest'
                                }${bothPlay ? ' (both tracks play here - click to switch)' : ''}`}
                              >
                                <span>{bIdx + 1}</span>
                                <span className="gp-bar-tag">{tag}</span>
                                {bothPlay && <span className="gp-both-dot" aria-hidden="true" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="add-tab-preview-card">
                    <div className="add-tab-preview-head">
                      <div className="add-tab-preview-ok">
                        <Check size={14} />
                        <span>
                          Ready: <code>{gpResult.project.id}.tab.json</code> ({gpResult.project.bars.length} bars, {gpResult.project.tempo} BPM)
                        </span>
                      </div>
                      <button
                        type="button"
                        className="studio-btn is-primary"
                        disabled={!gpResult.validation.valid || isSaving}
                        onClick={() => void handleSaveGp()}
                      >
                        <span>{isSaving ? 'Saving...' : 'Save & Open Tab'}</span>
                      </button>
                    </div>
                    {existingIds.has(gpResult.project.id) && (
                      <div className="add-tab-preview-meta mono-num">
                        <span className="add-tab-warn">
                          Replaces existing <code>{gpResult.project.id}.tab.json</code> (sync points &amp; groups in <code>.studio.json</code> stay preserved).
                        </span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'json' && (
            <div className="add-tab-pane">
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json,application/json"
                className="sr-only-input"
                onChange={(e) => void handleWebJsonFile(e.target.files?.[0])}
              />

              <div
                className={`add-tab-dropzone is-compact ${
                  isJsonDragOver ? 'is-drag-over' : ''
                }`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsJsonDragOver(true);
                }}
                onDragLeave={() => setIsJsonDragOver(false)}
                onDrop={handleDropJson}
              >
                <div className="add-tab-drop-row">
                  <Upload size={18} className="add-tab-drop-icon" />
                  <div className="add-tab-drop-copy">
                    <p className="add-tab-drop-title">
                      {jsonFileName
                        ? `Loaded file: ${jsonFileName}`
                        : 'Drop a .tab.json file or paste JSON from AI below'}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="studio-btn"
                    onClick={() => void handleChooseJsonFile()}
                  >
                    <FolderOpen size={12} />
                    <span>Choose .tab.json…</span>
                  </button>
                </div>
              </div>

              {jsonReadError && (
                <div className="add-tab-error-box" role="alert">
                  <div className="add-tab-status-title">
                    <AlertTriangle size={14} />
                    <span>Could not read file</span>
                  </div>
                  <p className="add-tab-error-msg">{jsonReadError}</p>
                </div>
              )}

              <div className="add-tab-paste-toolbar">
                <span className="add-tab-subhint">
                  Accepts raw JSON or a markdown <code>```json ... ```</code> block. Rhythm ticks are checked live.
                </span>
                {jsonText && (
                  <button
                    type="button"
                    className="micro-btn"
                    onClick={() => {
                      setJsonText('');
                      setJsonFileName(null);
                      setSaveError(null);
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>

              <textarea
                className="add-tab-textarea mono-num"
                value={jsonText}
                onChange={(e) => {
                  setJsonText(e.target.value);
                  setSaveError(null);
                }}
                placeholder='{ "schemaVersion": 1, "id": "my-song", ... }'
                aria-label="Tab Studio JSON"
                rows={9}
              />

              {jsonResult && !jsonResult.ok && (
                <div className="add-tab-error-box" role="alert">
                  <div className="add-tab-status-title">
                    <AlertTriangle size={14} />
                    <span>Invalid JSON syntax</span>
                  </div>
                  <p className="add-tab-error-msg mono-num">{jsonResult.parseError}</p>
                </div>
              )}

              {jsonResult && jsonResult.ok && !jsonResult.validation.valid && (
                <div className="add-tab-error-box" role="alert">
                  <div className="add-tab-status-head">
                    <div className="add-tab-status-title">
                      <AlertTriangle size={14} />
                      <span>
                        Validation found {jsonResult.validation.errors.length} issue(s)
                      </span>
                    </div>
                    <button
                      type="button"
                      className="micro-btn is-primary"
                      onClick={() => {
                        const fixText = buildAiFixPrompt(jsonResult.validation.errors);
                        void copyText(fixText, () => {
                          setCopiedFixPrompt(true);
                          window.setTimeout(() => setCopiedFixPrompt(false), 2000);
                        });
                      }}
                    >
                      {copiedFixPrompt ? <Check size={11} /> : <ClipboardCopy size={11} />}
                      <span>
                        {copiedFixPrompt ? 'Copied fix prompt!' : 'Copy Fix Prompt for AI'}
                      </span>
                    </button>
                  </div>
                  <ul className="add-tab-error-list mono-num">
                    {jsonResult.validation.errors.map((err, idx) => (
                      <li key={idx}>
                        <strong>[{err.path}]</strong> {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {jsonResult && jsonResult.ok && jsonResult.validation.valid && (
                <div className="add-tab-preview-card">
                  <div className="add-tab-preview-head">
                    <div className="add-tab-preview-ok">
                      <Check size={14} />
                      <span>
                        Valid Tab Studio project (<code>{jsonResult.id}.tab.json</code>)
                      </span>
                    </div>
                    <button
                      type="button"
                      className="studio-btn is-primary"
                      disabled={isSaving}
                      onClick={() => void handleSaveJson()}
                    >
                      <span>{isSaving ? 'Saving...' : 'Save & Open Tab'}</span>
                    </button>
                  </div>
                  <div className="add-tab-preview-meta mono-num">
                    <span>
                      <strong>
                        {jsonResult.project.artist} - {jsonResult.project.title}
                      </strong>{' '}
                      · {jsonResult.project.bars.length} bars · {jsonResult.project.tempo} BPM
                    </span>
                    {jsonResult.idAutoFixed && (
                      <span className="add-tab-note">
                        ID normalized to <code>{jsonResult.id}</code>
                      </span>
                    )}
                    {existingIds.has(jsonResult.id) && (
                      <span className="add-tab-warn">
                        Replaces existing <code>{jsonResult.id}.tab.json</code> (sync points &amp; groups stay preserved).
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'ai' && (
            <div className="add-tab-pane">
              <div className="add-tab-info-box">
                <p>
                  <strong>Best for short riffs, PDFs, or YouTube lessons</strong> without a Guitar Pro file:
                </p>
                <ol className="add-tab-ai-steps">
                  <li>Take screenshots of the tab bars you want to learn.</li>
                  <li>Click <strong>Copy AI Prompt</strong> below, then paste the prompt <strong>together with your screenshots</strong> into Gemini, ChatGPT, or Claude.</li>
                  <li>Copy the JSON reply and paste it in <strong>2. Tab JSON (File / Paste)</strong>.</li>
                </ol>
              </div>

              <div className="add-tab-meta-grid">
                <label className="add-tab-field">
                  <span>Song Title (optional)</span>
                  <input
                    type="text"
                    className="add-tab-input"
                    value={titleHint}
                    onChange={(e) => setTitleHint(e.target.value)}
                    placeholder="e.g. Come As You Are"
                  />
                </label>
                <label className="add-tab-field">
                  <span>Artist (optional)</span>
                  <input
                    type="text"
                    className="add-tab-input"
                    value={artistHint}
                    onChange={(e) => setArtistHint(e.target.value)}
                    placeholder="e.g. Nirvana"
                  />
                </label>
                <label className="add-tab-field">
                  <span>Track (optional)</span>
                  <input
                    type="text"
                    className="add-tab-input"
                    value={trackHint}
                    onChange={(e) => setTrackHint(e.target.value)}
                    placeholder="e.g. Clean Guitar"
                  />
                </label>
                <label className="add-tab-field">
                  <span>Bars (optional)</span>
                  <input
                    type="text"
                    className="add-tab-input"
                    value={barsHint}
                    onChange={(e) => setBarsHint(e.target.value)}
                    placeholder="e.g. 1-16"
                  />
                </label>
              </div>

              <div className="add-tab-prompt-actions">
                <button
                  type="button"
                  className="studio-btn is-primary"
                  onClick={() =>
                    void copyText(aiPrompt, () => {
                      setCopiedPrompt(true);
                      window.setTimeout(() => setCopiedPrompt(false), 2000);
                    })
                  }
                >
                  {copiedPrompt ? <Check size={12} /> : <ClipboardCopy size={12} />}
                  <span>{copiedPrompt ? 'Copied AI Prompt!' : 'Copy AI Prompt'}</span>
                </button>
                <button
                  type="button"
                  className="studio-btn"
                  onClick={() => setActiveTab('json')}
                >
                  <span>Next: Paste JSON →</span>
                </button>
                <button
                  type="button"
                  className="micro-btn"
                  onClick={() => setShowPromptPreview((prev) => !prev)}
                >
                  {showPromptPreview ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  <span>{showPromptPreview ? 'Hide prompt preview' : 'Show prompt preview'}</span>
                </button>
              </div>

              {showPromptPreview && (
                <textarea
                  readOnly
                  className="add-tab-prompt-preview mono-num"
                  value={aiPrompt}
                  aria-label="Generated AI prompt"
                  rows={9}
                />
              )}
            </div>
          )}

          {saveError && (
            <div className="add-tab-error-box" role="alert">
              <div className="add-tab-status-title">
                <AlertTriangle size={14} />
                <span>Save failed</span>
              </div>
              <p className="add-tab-error-msg">{saveError}</p>
            </div>
          )}
        </div>

        <div className="modal-footer add-tab-footer">
          <button
            type="button"
            className="studio-btn"
            disabled={isSaving}
            onClick={() => void handleLoadExampleClick()}
          >
            <FileMusic size={12} />
            <span>Try Example Riff</span>
          </button>

          <button type="button" className="studio-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
