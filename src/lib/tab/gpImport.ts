import { Settings, importer, model } from '@coderline/alphatab';
import type {
  GuitarTone,
  NoteDuration,
  NoteSlide,
  StrokeDirection,
  SuggestedGroup,
  TabBar,
  TabEvent,
  TabNote,
  TabProject,
  TabSection,
  TimeSignature,
  TimeSignatureDenominator,
  TupletKind,
  ValidationResult,
} from '../../types/tab';
import { slugifyTabId } from './aiPrompt';
import {
  STANDARD_TUNING,
  VALID_TIME_SIG_DENOMS,
  barDurationTicks,
  eventDurationTicks,
} from './ticks';
import { validateTabProject } from './validate';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const MAX_UNFOLDED_BARS = 600;

const REST_TOKENS: ReadonlyArray<{
  ticks: number;
  dur: NoteDuration;
  dots?: 1;
  tuplet?: TupletKind;
}> = [
  { ticks: 5760, dur: 1, dots: 1 },
  { ticks: 3840, dur: 1 },
  { ticks: 2880, dur: 2, dots: 1 },
  { ticks: 1920, dur: 2 },
  { ticks: 1440, dur: 4, dots: 1 },
  { ticks: 960, dur: 4 },
  { ticks: 720, dur: 8, dots: 1 },
  { ticks: 640, dur: 4, tuplet: 3 },
  { ticks: 480, dur: 8 },
  { ticks: 360, dur: 16, dots: 1 },
  { ticks: 320, dur: 8, tuplet: 3 },
  { ticks: 240, dur: 16 },
  { ticks: 180, dur: 32, dots: 1 },
  { ticks: 160, dur: 16, tuplet: 3 },
  { ticks: 120, dur: 32 },
  { ticks: 80, dur: 32, tuplet: 3 },
];

export interface ParsedGpTrackSummary {
  index: number;
  name: string;
  isPercussion: boolean;
  isGuitarLikely: boolean;
  stringCount: number;
  tuning: string[];
  capo: number;
  tone: GuitarTone;
  activeBarCount: number;
  activeBarMask: boolean[];
}

export interface ParsedGpSection {
  name: string;
  startBarIndex: number;
  endBarIndex: number;
}

export interface ParsedGpScore {
  title: string;
  artist: string;
  tempo: number;
  timeSignature: TimeSignature;
  barCount: number;
  tracks: ParsedGpTrackSummary[];
  sections: ParsedGpSection[];
  trackBars: TabBar[][];
}

export interface GpCombineOptions {
  mode: 'single' | 'combine';
  primaryTrackIndex: number;
  fillTrackIndex?: number | null;
  barOverrides?: Record<number, 'primary' | 'fill'>;
  title?: string;
  artist?: string;
  trackName?: string;
  tone?: GuitarTone;
}

export interface GpCombineResult {
  project: TabProject;
  validation: ValidationResult;
  formattedJson: string;
  barSources: Array<'primary' | 'fill' | 'empty'>;
}

function midiToPitchName(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const octave = Math.floor(clamped / 12) - 1;
  const note = NOTE_NAMES[clamped % 12];
  return `${note}${octave}`;
}

function clampTempo(bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) return 120;
  return Math.max(20, Math.min(300, Math.round(bpm)));
}

function normalizeTimeSignature(num: number, den: number): TimeSignature {
  const safeNum = Number.isInteger(num) && num >= 1 && num <= 16 ? num : 4;
  let safeDen: TimeSignatureDenominator = 4;
  if (VALID_TIME_SIG_DENOMS.includes(den as TimeSignatureDenominator)) {
    safeDen = den as TimeSignatureDenominator;
  }
  return [safeNum, safeDen];
}

function inferGuitarTone(program: number, trackName: string): GuitarTone {
  if (program === 30 || /distort|metal|heavy|lead/i.test(trackName)) {
    return program === 29 ? 'crunch' : 'distortion';
  }
  if (program === 29 || /overdrive|crunch|rhythm/i.test(trackName)) {
    return 'crunch';
  }
  if ((program >= 24 && program <= 28) || /clean|acoustic|jazz|nylon|steel/i.test(trackName)) {
    return 'clean';
  }
  return 'crunch';
}

function isLikelyGuitarTrack(track: model.Track, stringCount: number): boolean {
  if (track.isPercussion) return false;
  const prog = track.playbackInfo?.program ?? 0;
  const name = track.name || '';
  if (/bass/i.test(name) || (prog >= 32 && prog <= 39)) {
    return false;
  }
  if ((prog >= 24 && prog <= 31) || /guitar|gtr|lead|rhythm|clean|overdrive|dist/i.test(name)) {
    return true;
  }
  return stringCount >= 6 && stringCount <= 8;
}

function normalizeStaffTuning(staff: model.Staff | undefined): string[] {
  const raw = staff?.tuning ?? [];
  if (raw.length < 4) {
    return [...STANDARD_TUNING];
  }
  // alphaTab staff.tuning is ordered highest-to-lowest (top line first); Tab Studio is lowest-to-highest
  const reversed = [...raw].reverse().slice(0, 8);
  return reversed.map((midi) => midiToPitchName(midi));
}

function resolveRepeatOrder(masterBars: readonly model.MasterBar[]): number[] {
  if (masterBars.length === 0) return [];
  const order: number[] = [];
  let i = 0;
  let repeatStart = 0;
  let currentPass = 1;
  let activeGroup: model.RepeatGroup | null = masterBars[0].repeatGroup ?? null;
  let justJumped = false;

  while (i < masterBars.length && order.length < MAX_UNFOLDED_BARS) {
    const mb = masterBars[i];
    const mbGroup = mb.repeatGroup ?? null;

    if (!justJumped && mbGroup !== activeGroup) {
      activeGroup = mbGroup;
      currentPass = 1;
      repeatStart = mb.isRepeatStart ? i : (mbGroup?.opening?.index ?? i);
    } else if (!justJumped && mb.isRepeatStart) {
      repeatStart = i;
    }
    justJumped = false;

    const ae = mb.alternateEndings ?? 0;
    const passAllowed = ae === 0 || (ae & (1 << (currentPass - 1))) !== 0;

    if (passAllowed) {
      order.push(i);
    }

    const totalPasses = mb.repeatCount ?? 0;
    if (mb.isRepeatEnd && totalPasses >= 2 && currentPass < totalPasses) {
      currentPass += 1;
      i = Math.max(0, Math.min(masterBars.length - 1, repeatStart));
      justJumped = true;
      continue;
    }

    if (mb.isRepeatEnd && totalPasses >= 2 && currentPass >= totalPasses) {
      currentPass = 1;
    }

    i += 1;
  }

  return order;
}

function mapAlphaTabDuration(dur: model.Duration): NoteDuration {
  switch (dur) {
    case model.Duration.Whole:
    case model.Duration.DoubleWhole:
    case model.Duration.QuadrupleWhole:
      return 1;
    case model.Duration.Half:
      return 2;
    case model.Duration.Quarter:
      return 4;
    case model.Duration.Eighth:
      return 8;
    case model.Duration.Sixteenth:
      return 16;
    case model.Duration.ThirtySecond:
    default:
      return 32;
  }
}

function mapBeatStroke(beat: model.Beat): StrokeDirection | undefined {
  if (beat.pickStroke === model.PickStroke.Down) return 'down';
  if (beat.pickStroke === model.PickStroke.Up) return 'up';
  if (
    beat.brushType === model.BrushType.BrushDown ||
    beat.brushType === model.BrushType.ArpeggioDown
  ) {
    return 'down';
  }
  if (
    beat.brushType === model.BrushType.BrushUp ||
    beat.brushType === model.BrushType.ArpeggioUp
  ) {
    return 'up';
  }
  return undefined;
}

function mapNoteSlide(note: model.Note): NoteSlide | undefined {
  switch (note.slideOutType) {
    case model.SlideOutType.OutUp:
    case model.SlideOutType.PickSlideUp:
      return 'out-up';
    case model.SlideOutType.OutDown:
    case model.SlideOutType.PickSlideDown:
      return 'out-down';
    case model.SlideOutType.Shift:
    case model.SlideOutType.Legato:
      return 'up';
    default:
      break;
  }
  switch (note.slideInType) {
    case model.SlideInType.IntoFromBelow:
      return 'into-up';
    case model.SlideInType.IntoFromAbove:
      return 'into-down';
    default:
      return undefined;
  }
}

function buildRestEventsForTicks(remainingTicks: number): TabEvent[] | null {
  let rem = Math.round(remainingTicks);
  if (rem < 0) return null;
  if (rem === 0) return [];

  const rests: TabEvent[] = [];
  for (const tok of REST_TOKENS) {
    while (rem >= tok.ticks) {
      const ev: TabEvent = { dur: tok.dur, rest: true };
      if (tok.dots) ev.dots = tok.dots;
      if (tok.tuplet) ev.tuplet = tok.tuplet;
      rests.push(ev);
      rem -= tok.ticks;
    }
  }

  return rem === 0 ? rests : null;
}

function eventTicks(ev: TabEvent): number {
  return eventDurationTicks(ev.dur, ev.dots ?? 0, ev.tuplet);
}

function fitEventsToBarTicks(rawEvents: TabEvent[], expectedTicks: number): TabEvent[] {
  if (rawEvents.length === 0) {
    return buildRestEventsForTicks(expectedTicks) ?? [{ dur: 1, rest: true }];
  }

  const kept: TabEvent[] = [];
  let sum = 0;

  for (const ev of rawEvents) {
    const t = eventTicks(ev);
    if (sum + t <= expectedTicks) {
      kept.push(ev);
      sum += t;
    } else {
      break;
    }
  }

  const remaining = expectedTicks - sum;
  if (remaining === 0) {
    return kept;
  }

  const pad = buildRestEventsForTicks(remaining);
  if (pad) {
    return [...kept, ...pad];
  }

  // Fallback if an exotic tuplet left an unrepresentable remainder
  return buildRestEventsForTicks(expectedTicks) ?? [{ dur: 1, rest: true }];
}

function convertBarEvents(
  gpBar: model.Bar | undefined,
  staff: model.Staff | undefined,
  stringCount: number,
  expectedTicks: number,
): { events: TabEvent[]; chord?: string; hasNotes: boolean } {
  if (!gpBar) {
    return {
      events: fitEventsToBarTicks([], expectedTicks),
      hasNotes: false,
    };
  }

  const voice =
    gpBar.voices.find((v) => !v.isEmpty && v.beats.some((b) => !b.isEmpty && !b.isRest)) ??
    gpBar.voices.find((v) => !v.isEmpty && v.beats.length > 0) ??
    gpBar.voices[0];

  if (!voice || voice.beats.length === 0) {
    return {
      events: fitEventsToBarTicks([], expectedTicks),
      hasNotes: false,
    };
  }

  const rawEvents: TabEvent[] = [];
  let firstChord: string | undefined;
  let hasNotes = false;

  for (const beat of voice.beats) {
    if (beat.isEmpty || beat.graceType !== model.GraceType.None) {
      continue;
    }

    const dur = mapAlphaTabDuration(beat.duration);
    const dots = beat.dots === 1 ? 1 : beat.dots >= 2 ? 2 : 0;
    const tuplet =
      beat.tupletNumerator === 3 ||
      beat.tupletNumerator === 5 ||
      beat.tupletNumerator === 6
        ? (beat.tupletNumerator as TupletKind)
        : undefined;

    if (!firstChord && beat.chordId && staff?.chords) {
      const chordObj = staff.chords.get(beat.chordId);
      if (chordObj?.name) {
        firstChord = chordObj.name.trim();
      }
    }

    if (beat.isRest || beat.notes.length === 0) {
      const restEv: TabEvent = { dur, rest: true };
      if (dots > 0) restEv.dots = dots;
      if (tuplet) restEv.tuplet = tuplet;
      rawEvents.push(restEv);
      continue;
    }

    const notes: TabNote[] = [];
    const seenStrings = new Set<number>();

    for (const gpNote of beat.notes) {
      if (!gpNote.isVisible && gpNote.fret < 0) continue;

      // alphaTab: note.string is 1 (lowest) .. stringCount (highest)
      // Tab Studio: s is 1 (highest) .. stringCount (lowest)
      const rawString = gpNote.string >= 1 ? gpNote.string : 1;
      const mappedString = Math.max(1, Math.min(stringCount, stringCount - rawString + 1));
      if (seenStrings.has(mappedString)) continue;
      seenStrings.add(mappedString);

      const mappedFret = Math.max(0, Math.min(24, Math.round(Math.max(0, gpNote.fret))));
      const tabNote: TabNote = {
        s: mappedString,
        f: mappedFret,
      };

      if (gpNote.isTieDestination) tabNote.tie = true;
      if (gpNote.isDead) tabNote.dead = true;
      if (gpNote.isGhost) tabNote.ghost = true;
      if (gpNote.isPalmMute || beat.isPalmMute) tabNote.palmMute = true;
      if (gpNote.isLetRing || beat.isLetRing) tabNote.letRing = true;
      if (gpNote.harmonicType !== model.HarmonicType.None) tabNote.harmonic = true;
      if (
        gpNote.vibrato !== model.VibratoType.None ||
        beat.vibrato !== model.VibratoType.None
      ) {
        tabNote.vibrato = true;
      }
      if (
        gpNote.accentuated === model.AccentuationType.Normal ||
        gpNote.accentuated === model.AccentuationType.Heavy
      ) {
        tabNote.accent = true;
      }
      if (gpNote.isHammerPullDestination) {
        if (gpNote.hammerPullOrigin && gpNote.hammerPullOrigin.fret > gpNote.fret) {
          tabNote.pull = true;
        } else {
          tabNote.hammer = true;
        }
      }

      const slide = mapNoteSlide(gpNote);
      if (slide) tabNote.slide = slide;

      if (gpNote.bendPoints && gpNote.bendPoints.length > 0) {
        const maxVal = gpNote.bendPoints.reduce(
          (best, pt) => (pt.value > best ? pt.value : best),
          0,
        );
        if (maxVal > 0) {
          const semitones = Math.min(4, Math.max(0.25, maxVal * 0.5));
          const lastVal = gpNote.bendPoints[gpNote.bendPoints.length - 1].value;
          tabNote.bend = {
            semitones,
            ...(lastVal < maxVal && lastVal <= 1 ? { release: true } : {}),
          };
        }
      }

      notes.push(tabNote);
    }

    if (notes.length === 0) {
      const restEv: TabEvent = { dur, rest: true };
      if (dots > 0) restEv.dots = dots;
      if (tuplet) restEv.tuplet = tuplet;
      rawEvents.push(restEv);
      continue;
    }

    notes.sort((a, b) => a.s - b.s);
    hasNotes = true;

    const ev: TabEvent = { dur, notes };
    if (dots > 0) ev.dots = dots;
    if (tuplet) ev.tuplet = tuplet;
    const stroke = mapBeatStroke(beat);
    if (stroke) ev.stroke = stroke;

    rawEvents.push(ev);
  }

  return {
    events: fitEventsToBarTicks(rawEvents, expectedTicks),
    chord: firstChord,
    hasNotes,
  };
}

/**
 * Converts a parsed alphaTab `Score` into Tab Studio's intermediate per-track bar matrix
 * so Single/Combine track switching and bar overrides execute instantaneously.
 */
export function convertAlphaTabScore(
  score: model.Score,
  fileName?: string,
): ParsedGpScore {
  const masterBars = score.masterBars ?? [];
  const unfoldedIndices = resolveRepeatOrder(masterBars);
  const firstMb = masterBars[0];
  const initialTempo = clampTempo(score.tempo || 120);
  const initialTs = normalizeTimeSignature(
    firstMb?.timeSignatureNumerator ?? 4,
    firstMb?.timeSignatureDenominator ?? 4,
  );

  // Extract sections along unfolded timeline
  const sections: ParsedGpSection[] = [];
  for (let uIdx = 0; uIdx < unfoldedIndices.length; uIdx++) {
    const mb = masterBars[unfoldedIndices[uIdx]];
    const secText = mb?.section?.text?.trim() || mb?.section?.marker?.trim();
    if (secText) {
      if (sections.length > 0) {
        sections[sections.length - 1].endBarIndex = Math.max(
          sections[sections.length - 1].startBarIndex,
          uIdx - 1,
        );
      }
      sections.push({
        name: secText,
        startBarIndex: uIdx,
        endBarIndex: uIdx,
      });
    }
  }
  if (sections.length > 0) {
    sections[sections.length - 1].endBarIndex = Math.max(0, unfoldedIndices.length - 1);
  }

  const tracks: ParsedGpTrackSummary[] = [];
  const trackBars: TabBar[][] = [];

  for (let tIdx = 0; tIdx < score.tracks.length; tIdx++) {
    const gpTrack = score.tracks[tIdx];
    const staff = gpTrack.staves?.[0];
    const tuning = normalizeStaffTuning(staff);
    const stringCount = tuning.length;
    const capo = Math.max(0, Math.min(12, Math.round(staff?.capo ?? 0)));
    const prog = gpTrack.playbackInfo?.program ?? 0;
    const trackName = gpTrack.name?.trim() || `Track ${tIdx + 1}`;
    const tone = inferGuitarTone(prog, trackName);

    const bars: TabBar[] = [];
    const activeBarMask: boolean[] = [];
    let activeBarCount = 0;

    let prevTs: TimeSignature = [...initialTs];
    let prevTempo = initialTempo;

    for (let uIdx = 0; uIdx < unfoldedIndices.length; uIdx++) {
      const mbIdx = unfoldedIndices[uIdx];
      const mb = masterBars[mbIdx];
      const ts = normalizeTimeSignature(
        mb?.timeSignatureNumerator ?? prevTs[0],
        mb?.timeSignatureDenominator ?? prevTs[1],
      );

      let barTempo = prevTempo;
      const tempoAuto = mb?.tempoAutomations?.find(
        (a) => a.type === model.AutomationType.Tempo && a.value > 0,
      );
      if (tempoAuto) {
        barTempo = clampTempo(tempoAuto.value);
      }

      const gpBar = staff?.bars?.[mbIdx];
      const expectedTicks = barDurationTicks(ts);
      const converted = convertBarEvents(gpBar, staff, stringCount, expectedTicks);

      if (converted.hasNotes) {
        activeBarCount += 1;
      }
      activeBarMask.push(converted.hasNotes);

      const tabBar: TabBar = {
        number: uIdx + 1,
        events: converted.events,
      };
      if (converted.chord) {
        tabBar.chord = converted.chord;
      }
      if (uIdx > 0 && (ts[0] !== prevTs[0] || ts[1] !== prevTs[1])) {
        tabBar.timeSignature = ts;
      }
      if (uIdx > 0 && barTempo !== prevTempo) {
        tabBar.tempo = barTempo;
      }

      prevTs = ts;
      prevTempo = barTempo;
      bars.push(tabBar);
    }

    tracks.push({
      index: tIdx,
      name: trackName,
      isPercussion: Boolean(gpTrack.isPercussion),
      isGuitarLikely: isLikelyGuitarTrack(gpTrack, stringCount),
      stringCount,
      tuning,
      capo,
      tone,
      activeBarCount,
      activeBarMask,
    });
    trackBars.push(bars);
  }

  const fallbackStem = fileName
    ? fileName.replace(/\.(gp3|gp4|gp5|gpx|gp|xml|mxl|musicxml)$/i, '')
    : 'Imported Tab';

  return {
    title: score.title?.trim() || fallbackStem,
    artist: score.artist?.trim() || 'Unknown Artist',
    tempo: initialTempo,
    timeSignature: initialTs,
    barCount: unfoldedIndices.length,
    tracks,
    sections,
    trackBars,
  };
}

/**
 * Parses a Guitar Pro (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`) or MusicXML binary file
 * locally via `@coderline/alphatab` without rendering any UI.
 */
export function parseGuitarProBytes(
  bytes: Uint8Array,
  fileName?: string,
): ParsedGpScore {
  const settings = new Settings();
  const score = importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  return convertAlphaTabScore(score, fileName);
}

function cloneBar(bar: TabBar): TabBar {
  return {
    number: bar.number,
    ...(bar.chord ? { chord: bar.chord } : {}),
    ...(bar.timeSignature ? { timeSignature: [...bar.timeSignature] as TimeSignature } : {}),
    ...(bar.tempo !== undefined ? { tempo: bar.tempo } : {}),
    ...(bar.events
      ? {
          events: bar.events.map((ev) => ({
            ...ev,
            ...(ev.notes
              ? {
                  notes: ev.notes.map((n) => ({
                    ...n,
                    ...(n.bend ? { bend: { ...n.bend } } : {}),
                  })),
                }
              : {}),
          })),
        }
      : {}),
  };
}

function sanitizeTiesAcrossBars(bars: TabBar[]): void {
  let prevNotes: TabNote[] = [];

  for (const bar of bars) {
    const events = bar.events ?? [];
    for (const ev of events) {
      if (ev.rest || !ev.notes || ev.notes.length === 0) {
        prevNotes = [];
        continue;
      }

      for (const note of ev.notes) {
        if (note.tie) {
          const hasMatch = prevNotes.some((p) => p.s === note.s && p.f === note.f);
          if (!hasMatch) {
            delete note.tie;
          }
        }
      }
      prevNotes = ev.notes;
    }
  }
}

function barHasCrossBarTieStart(bar: TabBar): boolean {
  const firstEv = bar.events?.[0];
  if (!firstEv || firstEv.rest) return false;
  if (firstEv.tie) return true;
  return Boolean(firstEv.notes?.some((n) => n.tie === true));
}

function compactRepeatedBars(bars: TabBar[]): TabBar[] {
  const seen = new Map<string, number>();
  return bars.map((bar) => {
    if (bar.timeSignature || bar.tempo !== undefined || barHasCrossBarTieStart(bar)) {
      return bar;
    }
    const sig = JSON.stringify({
      chord: bar.chord ?? null,
      events: bar.events ?? [],
    });
    const earlier = seen.get(sig);
    if (earlier !== undefined) {
      return { number: bar.number, repeatOf: earlier };
    }
    seen.set(sig, bar.number);
    return bar;
  });
}

function buildSuggestedGroups(
  sections: TabSection[],
  totalBars: number,
  barSources: ReadonlyArray<'primary' | 'fill' | 'empty'>,
  primaryName: string,
  fillName?: string,
): SuggestedGroup[] {
  if (sections.length > 0) {
    return sections.slice(0, 16).map((sec) => {
      const bars: number[] = [];
      let pCount = 0;
      let fCount = 0;
      for (let b = sec.fromBar; b <= sec.toBar; b++) {
        bars.push(b);
        const src = barSources[b - 1];
        if (src === 'primary') pCount += 1;
        else if (src === 'fill') fCount += 1;
      }
      const noteParts: string[] = [];
      if (pCount > 0) noteParts.push(`${primaryName}: ${pCount} bars`);
      if (fillName && fCount > 0) noteParts.push(`${fillName}: ${fCount} bars`);
      return {
        name: `${sec.name} (${sec.fromBar}-${sec.toBar})`,
        bars,
        ...(noteParts.length > 0 ? { note: noteParts.join(' | ') } : {}),
      };
    });
  }

  const groups: SuggestedGroup[] = [];
  const chunkSize = 8;
  for (let start = 1; start <= totalBars && groups.length < 12; start += chunkSize) {
    const end = Math.min(totalBars, start + chunkSize - 1);
    const bars: number[] = [];
    for (let b = start; b <= end; b++) bars.push(b);
    groups.push({ name: `Bars ${start}-${end}`, bars });
  }
  return groups;
}

/**
 * Combines 1 or 2 parsed Guitar Pro tracks into a validated `TabProject`
 * (using Lead as primary and Rhythm as fill where Primary rests, plus per-bar overrides).
 */
export function buildCombinedArrangement(
  parsed: ParsedGpScore,
  options: GpCombineOptions,
): GpCombineResult {
  const primaryIdx = Math.max(0, Math.min(parsed.tracks.length - 1, options.primaryTrackIndex));
  const primaryTrack = parsed.tracks[primaryIdx];
  const primaryBars = parsed.trackBars[primaryIdx] ?? [];

  const canFill =
    options.mode === 'combine' &&
    options.fillTrackIndex !== undefined &&
    options.fillTrackIndex !== null &&
    options.fillTrackIndex !== primaryIdx &&
    parsed.tracks[options.fillTrackIndex] !== undefined;

  const fillIdx = canFill ? options.fillTrackIndex! : null;
  const fillTrack = fillIdx !== null ? parsed.tracks[fillIdx] : null;
  const fillBars = fillIdx !== null ? parsed.trackBars[fillIdx] ?? [] : [];

  const mergedBars: TabBar[] = [];
  const barSources: Array<'primary' | 'fill' | 'empty'> = [];

  for (let i = 0; i < parsed.barCount; i++) {
    const pActive = primaryTrack?.activeBarMask[i] ?? false;
    const fActive = fillTrack?.activeBarMask[i] ?? false;
    const override = options.barOverrides?.[i];

    let chosenSource: 'primary' | 'fill' | 'empty';
    let sourceBar: TabBar | undefined;

    if (canFill && override === 'fill') {
      chosenSource = fActive ? 'fill' : 'empty';
      sourceBar = fillBars[i];
    } else if (canFill && override === 'primary') {
      chosenSource = pActive ? 'primary' : 'empty';
      sourceBar = primaryBars[i];
    } else if (pActive) {
      chosenSource = 'primary';
      sourceBar = primaryBars[i];
    } else if (canFill && fActive) {
      chosenSource = 'fill';
      sourceBar = fillBars[i];
    } else {
      chosenSource = 'empty';
      sourceBar = primaryBars[i];
    }

    barSources.push(chosenSource);
    const cloned: TabBar = sourceBar
      ? cloneBar(sourceBar)
      : { number: i + 1, events: [{ dur: 1, rest: true }] };
    cloned.number = i + 1;
    mergedBars.push(cloned);
  }

  sanitizeTiesAcrossBars(mergedBars);
  const compactedBars = compactRepeatedBars(mergedBars);

  const title = options.title?.trim() || parsed.title;
  const artist = options.artist?.trim() || parsed.artist;
  const id = slugifyTabId(`${artist}-${title}`);

  const resolvedTrackName =
    options.trackName?.trim() ||
    (fillTrack
      ? `Combined (${primaryTrack.name} + ${fillTrack.name})`
      : primaryTrack?.name || 'Guitar');

  const sections: TabSection[] = parsed.sections.map((sec) => ({
    name: sec.name,
    fromBar: sec.startBarIndex + 1,
    toBar: sec.endBarIndex + 1,
  }));

  const suggestedGroups = buildSuggestedGroups(
    sections,
    compactedBars.length,
    barSources,
    primaryTrack?.name || 'Primary',
    fillTrack?.name,
  );

  const project: TabProject = {
    schemaVersion: 1,
    id,
    title,
    artist,
    track: {
      name: resolvedTrackName,
      tone: options.tone ?? primaryTrack?.tone ?? 'crunch',
    },
    tuning: primaryTrack?.tuning ?? [...STANDARD_TUNING],
    capo: primaryTrack?.capo ?? 0,
    tempo: parsed.tempo,
    timeSignature: [...parsed.timeSignature],
    bars: compactedBars,
    ...(sections.length > 0 ? { sections } : {}),
    ...(suggestedGroups.length > 0 ? { suggestedGroups } : {}),
    source: {
      kind: 'gp-import',
      createdAt: new Date().toISOString().slice(0, 10),
    },
  };

  const validation = validateTabProject(project, { expectedId: project.id });
  return {
    project,
    validation,
    formattedJson: JSON.stringify(project, null, 2),
    barSources,
  };
}
