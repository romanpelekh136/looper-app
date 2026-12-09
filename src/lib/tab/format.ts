import type {
  ChordShape,
  HitCard,
  HitCardNote,
  HitCardSingleNote,
  NormalizedTabBar,
  NormalizedTabEvent,
  NormalizedTabProject,
  NoteSlide,
  StrokeDirection,
  TabBar,
  TabEvent,
  TabNote,
  TabProject,
  TimeSignature,
} from '../../types/tab';
import {
  STANDARD_TUNING,
  barDurationTicks,
  eventDurationTicks,
  formatBeatPosition,
} from './ticks';

function cloneNote(note: TabNote): TabNote {
  return {
    ...note,
    ...(note.bend ? { bend: { ...note.bend } } : {}),
  };
}

/**
 * Resolves concrete fret/string notes from a named chord shape and optional string filter.
 */
export function resolveShapeNotes(
  shapes: Record<string, ChordShape> | undefined,
  shapeName: string,
  strings?: readonly number[],
  altIndex = 0,
): TabNote[] {
  if (!shapes) return [];
  const shape = shapes[shapeName];
  if (!shape) return [];

  const alt =
    altIndex > 0 && shape.alternatives && shape.alternatives[altIndex - 1]
      ? shape.alternatives[altIndex - 1]
      : shape.notes;

  const filtered =
    strings && strings.length > 0
      ? alt.filter((n) => strings.includes(n.s))
      : alt;

  return filtered.map((n) => ({ s: n.s, f: n.f }));
}

function resolveEventNotes(
  ev: TabEvent,
  shapes: Record<string, ChordShape> | undefined,
  shapeAlternatives?: Record<string, number>,
): TabNote[] {
  if (ev.rest) return [];

  let baseNotes: TabNote[];
  if (ev.notes) {
    baseNotes = ev.notes.map(cloneNote);
  } else if (ev.shape) {
    const altIdx = shapeAlternatives?.[ev.shape] ?? 0;
    baseNotes = resolveShapeNotes(shapes, ev.shape, ev.strings, altIdx);
  } else {
    baseNotes = [];
  }

  return baseNotes.map((note) => {
    const merged: TabNote = { ...note };
    if (merged.tie === undefined && ev.tie !== undefined) merged.tie = ev.tie;
    if (merged.vibrato === undefined && ev.vibrato !== undefined) {
      merged.vibrato = ev.vibrato;
    }
    if (merged.bend === undefined && ev.bend !== undefined) {
      merged.bend = { ...ev.bend };
    }
    if (merged.palmMute === undefined && ev.palmMute !== undefined) {
      merged.palmMute = ev.palmMute;
    }
    if (merged.letRing === undefined && ev.letRing !== undefined) {
      merged.letRing = ev.letRing;
    }
    if (merged.accent === undefined && ev.accent !== undefined) {
      merged.accent = ev.accent;
    }
    if (merged.slide === undefined && ev.slide !== undefined) {
      merged.slide = ev.slide;
    }
    return merged;
  });
}

function resolveSourceBar(
  bar: TabBar,
  barsByNumber: ReadonlyMap<number, TabBar>,
): TabBar {
  const visited = new Set<number>([bar.number]);
  let current = bar;
  while (current.repeatOf !== undefined) {
    if (visited.has(current.repeatOf)) break;
    const target = barsByNumber.get(current.repeatOf);
    if (!target) break;
    visited.add(target.number);
    current = target;
  }
  return current;
}

function notesTieForward(prevNotes: readonly TabNote[], nextNotes: readonly TabNote[]): boolean {
  return nextNotes.some(
    (nextNote) =>
      nextNote.tie === true &&
      prevNotes.some((prev) => prev.s === nextNote.s && prev.f === nextNote.f),
  );
}

/**
 * Expands `repeatOf`, `shape` references, event shorthands, tick positions, and sustain durations
 * without mutating the input TabProject.
 */
export function normalizeTabProject(
  project: TabProject,
  shapeAlternatives?: Record<string, number>,
): NormalizedTabProject {
  const shapes = project.shapes ?? {};
  const barsByNumber = new Map<number, TabBar>();
  for (const bar of project.bars) {
    barsByNumber.set(bar.number, bar);
  }

  let currentTs: TimeSignature = [...project.timeSignature];
  let currentTempo = project.tempo;

  const normalizedBars: NormalizedTabBar[] = project.bars.map((bar) => {
    if (bar.timeSignature) {
      currentTs = [...bar.timeSignature];
    }
    if (bar.tempo !== undefined) {
      currentTempo = bar.tempo;
    }

    const sourceBar = resolveSourceBar(bar, barsByNumber);
    const rawEvents = sourceBar.events ?? [];
    const chord = bar.chord ?? sourceBar.chord;
    const ts: TimeSignature = [...currentTs];

    let cursorTick = 0;
    const events: NormalizedTabEvent[] = rawEvents.map((ev, index) => {
      const dots = ev.dots ?? 0;
      const durationTicks = eventDurationTicks(ev.dur, dots, ev.tuplet);
      const startTick = cursorTick;
      cursorTick += durationTicks;

      const isRest = Boolean(ev.rest);
      const notes = resolveEventNotes(ev, shapes, shapeAlternatives);
      const isPureTieContinuation =
        !isRest && notes.length > 0 && notes.every((n) => n.tie === true);
      const tiedFromPrev = !isRest && notes.some((n) => n.tie === true);
      const beatPos = formatBeatPosition(startTick, ts, ev.tuplet);

      return {
        index,
        startTick,
        durationTicks,
        sustainTicks: durationTicks,
        dur: ev.dur,
        dots,
        tuplet: ev.tuplet,
        beatIndex: beatPos.beatIndex,
        beatLabel: beatPos.label,
        isRest,
        isPureTieContinuation,
        tiedFromPrev,
        tiedToNext: false,
        stroke: ev.stroke,
        notes,
        shape: ev.shape,
        label: ev.label,
      };
    });

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev.isPureTieContinuation && !ev.isRest) {
        let sustain = ev.durationTicks;
        for (let j = i + 1; j < events.length; j++) {
          if (!events[j].isPureTieContinuation) break;
          sustain += events[j].durationTicks;
        }
        ev.sustainTicks = sustain;
      }
      if (!ev.isRest && i + 1 < events.length && !events[i + 1].isRest) {
        if (notesTieForward(ev.notes, events[i + 1].notes)) {
          ev.tiedToNext = true;
        }
      }
    }

    return {
      number: bar.number,
      chord,
      timeSignature: ts,
      tempo: currentTempo,
      durationTicks: barDurationTicks(ts),
      repeatOf: bar.repeatOf,
      events,
    };
  });

  // Mark cross-bar tiedToNext on contiguous bars
  for (let b = 0; b + 1 < normalizedBars.length; b++) {
    const bar = normalizedBars[b];
    const nextBar = normalizedBars[b + 1];
    if (
      nextBar.number === bar.number + 1 &&
      bar.events.length > 0 &&
      nextBar.events.length > 0
    ) {
      const lastEv = bar.events[bar.events.length - 1];
      const firstNextEv = nextBar.events[0];
      if (
        !lastEv.isRest &&
        !firstNextEv.isRest &&
        notesTieForward(lastEv.notes, firstNextEv.notes)
      ) {
        lastEv.tiedToNext = true;
      }
    }
  }

  return {
    id: project.id,
    title: project.title,
    artist: project.artist,
    track: {
      name: project.track.name,
      tone: project.track.tone ?? 'crunch',
    },
    audio: project.audio ? { ...project.audio } : undefined,
    tuning: [...project.tuning],
    capo: project.capo ?? 0,
    tempo: project.tempo,
    timeSignature: [...project.timeSignature],
    shapes,
    bars: normalizedBars,
    sections: project.sections ? project.sections.map((s) => ({ ...s })) : [],
    suggestedGroups: project.suggestedGroups
      ? project.suggestedGroups.map((g) => ({ ...g, bars: [...g.bars] }))
      : [],
    annotations: project.annotations
      ? project.annotations.map((a) => ({ ...a, bars: [...a.bars] }))
      : [],
    review: {
      uncertain: project.review?.uncertain
        ? project.review.uncertain.map((u) => ({ ...u }))
        : [],
      verifiedBars: project.review?.verifiedBars
        ? [...project.review.verifiedBars]
        : [],
    },
    source: project.source ? { ...project.source } : undefined,
  };
}

function defaultCardLabel(
  isRest: boolean,
  strings: readonly number[],
  stroke?: StrokeDirection,
): string {
  if (isRest) return 'Rest';
  if (strings.length === 0) return stroke === 'up' ? 'Up' : 'Hit';
  if (strings.length === 1) return `s${strings[0]}`;
  return [...strings].sort((a, b) => a - b).join('+');
}

function cleanShapeDisplayName(
  shapeKey: string | undefined,
  shapes?: Record<string, ChordShape>,
): string | undefined {
  if (!shapeKey) return undefined;
  const match = /^([A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|add\d?|\d)*)(?:_.*)?$/.exec(
    shapeKey,
  );
  if (match && match[1]) {
    return match[1];
  }
  const shapeObj = shapes?.[shapeKey];
  if (shapeObj?.name) return shapeObj.name;
  return shapeKey.replace(/_/g, ' ');
}

function formatFretSummary(notes: readonly TabNote[]): string {
  if (notes.length === 0) return '';
  return [...notes]
    .sort((a, b) => a.s - b.s)
    .map((n) => (n.dead ? 'x' : n.harmonic ? `◇${n.f}` : `${n.f}`))
    .join('-');
}

function stringPitchLabel(stringNum: number, tuning: readonly string[]): string {
  if (stringNum === 1 && tuning.length >= 6) return 'e';
  const raw = tuning[tuning.length - stringNum] ?? '';
  const stripped = raw.replace(/-?\d+$/, '');
  return stripped || `s${stringNum}`;
}

function formatNoteFretText(n: TabNote): string {
  const base = n.dead ? 'x' : n.harmonic ? `◇${n.f}` : `${n.f}`;
  return n.ghost ? `(${base})` : base;
}

function buildCardNotes(
  notes: readonly TabNote[],
  tuning: readonly string[],
): HitCardNote[] {
  if (notes.length === 0) return [];
  return [...notes]
    .sort((a, b) => a.s - b.s)
    .map((n) => ({
      stringNum: n.s,
      stringPitch: stringPitchLabel(n.s, tuning),
      fretText: formatNoteFretText(n),
    }));
}

function formatStringsSummary(notes: readonly HitCardNote[]): string {
  if (notes.length === 0) return '';
  if (notes.length === 1) {
    return `Str ${notes[0].stringNum} (${notes[0].stringPitch})`;
  }
  const nums = notes.map((n) => n.stringNum);
  const isContiguous = nums.every((num, idx) => idx === 0 || num === nums[idx - 1] + 1);
  if (isContiguous) {
    return `Str ${nums[0]}-${nums[nums.length - 1]}`;
  }
  return `Str ${nums.join(',')}`;
}

function buildSingleNoteInfo(
  notes: readonly TabNote[],
  tuning: readonly string[],
): HitCardSingleNote | undefined {
  if (notes.length !== 1) return undefined;
  const n = notes[0];
  return {
    stringNum: n.s,
    stringPitch: stringPitchLabel(n.s, tuning),
    fretText: formatNoteFretText(n),
  };
}

/**
 * Builds proportional UI hit cards for a bar, merging pure-tie continuation events
 * into the preceding card.
 */
export function buildHitCards(
  bar: NormalizedTabBar,
  shapes?: Record<string, ChordShape>,
  tuning: readonly string[] = STANDARD_TUNING,
): HitCard[] {
  const cards: HitCard[] = [];

  for (const ev of bar.events) {
    const bendNote = ev.notes.find((n) => n.bend !== undefined);
    const hasBend = Boolean(bendNote);
    const hasVibrato = ev.notes.some((n) => n.vibrato === true);
    const slideNote = ev.notes.find((n) => n.slide !== undefined);
    const hasSlide = Boolean(slideNote);
    const hasHarmonic = ev.notes.some((n) => n.harmonic === true);
    const hasPalmMute = ev.notes.some((n) => n.palmMute === true);
    const hasAccent = ev.notes.some((n) => n.accent === true);
    const hasDead = ev.notes.some((n) => n.dead === true);
    const hasLetRing = ev.notes.some((n) => n.letRing === true);

    if (ev.isPureTieContinuation && cards.length > 0) {
      const prev = cards[cards.length - 1];
      prev.durationTicks += ev.durationTicks;
      prev.mergedEventIndices.push(ev.index);
      prev.isSustained = true;
      prev.hasBend = prev.hasBend || hasBend;
      if (prev.bendSemitones === undefined && bendNote?.bend) {
        prev.bendSemitones = bendNote.bend.semitones;
      }
      prev.hasVibrato = prev.hasVibrato || hasVibrato;
      prev.hasSlide = prev.hasSlide || hasSlide;
      if (prev.slideDir === undefined && slideNote?.slide) {
        prev.slideDir = slideNote.slide;
      }
      prev.hasHarmonic = prev.hasHarmonic || hasHarmonic;
      prev.hasPalmMute = prev.hasPalmMute || hasPalmMute;
      prev.hasAccent = prev.hasAccent || hasAccent;
      prev.hasDead = prev.hasDead || hasDead;
      prev.hasLetRing = prev.hasLetRing || hasLetRing;
      continue;
    }

    const strings = ev.notes.map((n) => n.s);
    const chordName =
      !ev.isRest && ev.notes.length >= 2
        ? cleanShapeDisplayName(ev.shape, shapes) ??
          (bar.chord && !bar.chord.includes('->') ? bar.chord : undefined)
        : undefined;
    const slideDir: NoteSlide | undefined = slideNote?.slide;

    const cardNotes = ev.isRest ? [] : buildCardNotes(ev.notes, tuning);

    cards.push({
      eventIndex: ev.index,
      mergedEventIndices: [ev.index],
      startTick: ev.startTick,
      durationTicks: ev.durationTicks,
      beatIndex: ev.beatIndex,
      beatLabel: ev.beatLabel,
      stroke: ev.stroke,
      isRest: ev.isRest,
      strings,
      label: ev.label ?? defaultCardLabel(ev.isRest, strings, ev.stroke),
      chordName,
      fretsSummary: ev.isRest ? '' : formatFretSummary(ev.notes),
      stringsSummary: ev.isRest ? '' : formatStringsSummary(cardNotes),
      notes: cardNotes,
      singleNote: ev.isRest ? undefined : buildSingleNoteInfo(ev.notes, tuning),
      isSustained: ev.tiedToNext,
      hasBend,
      bendSemitones: bendNote?.bend?.semitones,
      hasVibrato,
      hasSlide,
      slideDir,
      hasHarmonic,
      hasPalmMute,
      hasAccent,
      hasDead,
      hasLetRing,
      isTuplet: ev.tuplet !== undefined,
    });
  }

  return cards;
}
