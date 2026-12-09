export type NoteDuration = 1 | 2 | 4 | 8 | 16 | 32;

export type TupletKind = 3 | 5 | 6;

export type StrokeDirection = 'down' | 'up';

export type GuitarTone = 'clean' | 'crunch' | 'distortion';

export type TimeSignatureDenominator = 2 | 4 | 8 | 16;

export type TimeSignature = [number, TimeSignatureDenominator];

export type NoteSlide =
  | 'up'
  | 'down'
  | 'into-up'
  | 'into-down'
  | 'out-up'
  | 'out-down';

export interface NoteBend {
  semitones: number;
  release?: boolean;
}

export interface TabNote {
  s: number;
  f: number;
  tie?: boolean;
  bend?: NoteBend;
  slide?: NoteSlide;
  hammer?: boolean;
  pull?: boolean;
  vibrato?: boolean;
  palmMute?: boolean;
  ghost?: boolean;
  dead?: boolean;
  letRing?: boolean;
  accent?: boolean;
  harmonic?: boolean;
}

export interface ChordShapeNote {
  s: number;
  f: number;
}

export interface ChordShape {
  name?: string;
  notes: ChordShapeNote[];
  alternatives?: ChordShapeNote[][];
}

export interface TabEvent {
  dur: NoteDuration;
  dots?: 0 | 1 | 2;
  tuplet?: TupletKind;
  rest?: boolean;
  stroke?: StrokeDirection;
  tie?: boolean;
  vibrato?: boolean;
  bend?: NoteBend;
  palmMute?: boolean;
  letRing?: boolean;
  accent?: boolean;
  slide?: NoteSlide;
  notes?: TabNote[];
  shape?: string;
  strings?: number[];
  label?: string;
}

export interface TabBar {
  number: number;
  chord?: string;
  timeSignature?: TimeSignature;
  tempo?: number;
  repeatOf?: number;
  events?: TabEvent[];
}

export interface TabSection {
  name: string;
  fromBar: number;
  toBar: number;
}

export interface SuggestedGroup {
  name: string;
  bars: number[];
  note?: string;
}

export interface TabAnnotation {
  bars: number[];
  text: string;
  source?: 'ai' | 'user';
}

export interface ReviewUncertainItem {
  bar: number;
  event?: number;
  text: string;
}

export interface TabReview {
  uncertain?: ReviewUncertainItem[];
  verifiedBars?: number[];
}

export interface TabSource {
  kind: 'songsterr-screenshot' | 'songsterr-url' | 'manual' | 'gp-import' | 'prototype';
  url?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TabAudioRef {
  youtubeId?: string;
  localFile?: string;
}

export interface TabTrackInfo {
  name: string;
  tone?: GuitarTone;
}

export interface TabProject {
  schemaVersion: 1;
  id: string;
  title: string;
  artist: string;
  track: TabTrackInfo;
  audio?: TabAudioRef;
  tuning: string[];
  capo?: number;
  tempo: number;
  timeSignature: TimeSignature;
  shapes?: Record<string, ChordShape>;
  bars: TabBar[];
  sections?: TabSection[];
  suggestedGroups?: SuggestedGroup[];
  annotations?: TabAnnotation[];
  review?: TabReview;
  source?: TabSource;
}

export interface StudioSyncPoint {
  bar: number;
  timeSec: number;
}

export interface StudioCustomGroup {
  id: string;
  name: string;
  bars: number[];
}

export interface StudioMixerState {
  trackVolume: number;
  guitarVolume: number;
  backingEnabled: boolean;
  stereoSplit: boolean;
  tone: GuitarTone;
}

export interface StudioState {
  schemaVersion: 1;
  tabId: string;
  audioYoutubeId?: string;
  audioLocalPath?: string;
  bpmOverride?: number;
  syncPoints: StudioSyncPoint[];
  customGroups: StudioCustomGroup[];
  selectedBars?: number[];
  speed?: number;
  mixer?: StudioMixerState;
  shapeAlternatives?: Record<string, number>;
  updatedAt?: string;
}

export type AudioSourceKind =
  | { kind: 'youtube'; videoId: string }
  | { kind: 'localFile'; path: string };

export interface RenderPracticeAudioResult {
  streamUrl: string;
  regionStartSec: number;
  regionEndSec: number;
  speed: number;
  cached: boolean;
  usedFilter: string;
}

export interface AudioOverviewData {
  sourceKey: string;
  durationSec: number;
  bins: number;
  peaks: number[];
  rms: number[];
}

export interface WaveformWindowData {
  startSec: number;
  endSec: number;
  bins: number;
  peaks: number[];
  rms: number[];
}

export interface SoundFontEntry {
  fileName: string;
  sizeBytes: number;
  streamUrl: string;
}

export interface SoundFontPresetInfo {
  id: string;
  name: string;
  fileName: string;
  sizeHintMb: number;
  installed: boolean;
}

export interface SoundFontListResponse {
  soundfontsDir: string;
  installed: SoundFontEntry[];
  catalog: SoundFontPresetInfo[];
  activeFileName: string | null;
}

export interface SoundFontDownloadProgress {
  presetId: string;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export interface NormalizedTabEvent {
  index: number;
  startTick: number;
  durationTicks: number;
  sustainTicks: number;
  dur: NoteDuration;
  dots: 0 | 1 | 2;
  tuplet?: TupletKind;
  beatIndex: number;
  beatLabel: string;
  isRest: boolean;
  isPureTieContinuation: boolean;
  tiedFromPrev: boolean;
  tiedToNext: boolean;
  stroke?: StrokeDirection;
  notes: TabNote[];
  shape?: string;
  label?: string;
}

export interface NormalizedTabBar {
  number: number;
  chord?: string;
  timeSignature: TimeSignature;
  tempo: number;
  durationTicks: number;
  repeatOf?: number;
  events: NormalizedTabEvent[];
}

export interface NormalizedTabProject {
  id: string;
  title: string;
  artist: string;
  track: {
    name: string;
    tone: GuitarTone;
  };
  audio?: TabAudioRef;
  tuning: string[];
  capo: number;
  tempo: number;
  timeSignature: TimeSignature;
  shapes: Record<string, ChordShape>;
  bars: NormalizedTabBar[];
  sections: TabSection[];
  suggestedGroups: SuggestedGroup[];
  annotations: TabAnnotation[];
  review: Required<TabReview>;
  source?: TabSource;
}

export interface HitCardNote {
  stringNum: number;
  stringPitch: string;
  fretText: string;
}

export type HitCardSingleNote = HitCardNote;

export interface HitCard {
  eventIndex: number;
  mergedEventIndices: number[];
  startTick: number;
  durationTicks: number;
  beatIndex: number;
  beatLabel: string;
  stroke?: StrokeDirection;
  isRest: boolean;
  strings: number[];
  label: string;
  chordName?: string;
  fretsSummary: string;
  stringsSummary: string;
  notes: HitCardNote[];
  singleNote?: HitCardSingleNote;
  isSustained: boolean;
  hasBend: boolean;
  bendSemitones?: number;
  hasVibrato: boolean;
  hasSlide: boolean;
  slideDir?: NoteSlide;
  hasHarmonic: boolean;
  hasPalmMute: boolean;
  hasAccent: boolean;
  hasDead: boolean;
  hasLetRing: boolean;
  isTuplet: boolean;
}

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  path: string;
  bar?: number;
  event?: number;
  message: string;
  severity: ValidationSeverity;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface TabFileSummary {
  id: string;
  fileName: string;
  filePath: string;
  title?: string | null;
  artist?: string | null;
  trackName?: string | null;
  barCount?: number | null;
  tempo?: number | null;
  parseError?: string | null;
  hasStudioState: boolean;
  modifiedMs: number;
}

export interface TabProjectListResponse {
  tabsDir: string;
  items: TabFileSummary[];
}

export interface TabProjectFileResponse {
  id: string;
  fileName: string;
  filePath: string;
  rawJson: string;
}
