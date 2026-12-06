import type {
  ChordShape,
  HitCard,
  NormalizedTabBar,
  NormalizedTabEvent,
  NormalizedTabProject,
  StrokeDirection,
  TabBar,
  TabEvent,
  TabNote,
  TabProject,
  TimeSignature,
} from '../../types/tab';
import {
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

/**
 * Builds proportional UI hit cards for a bar, merging pure-tie continuation events
 * into the preceding card.
 */
export function buildHitCards(bar: NormalizedTabBar): HitCard[] {
  const cards: HitCard[] = [];

  for (const ev of bar.events) {
    const hasBend = ev.notes.some((n) => n.bend !== undefined);
    const hasVibrato = ev.notes.some((n) => n.vibrato === true);
    const hasSlide = ev.notes.some((n) => n.slide !== undefined);

    if (ev.isPureTieContinuation && cards.length > 0) {
      const prev = cards[cards.length - 1];
      prev.durationTicks += ev.durationTicks;
      prev.mergedEventIndices.push(ev.index);
      prev.hasBend = prev.hasBend || hasBend;
      prev.hasVibrato = prev.hasVibrato || hasVibrato;
      prev.hasSlide = prev.hasSlide || hasSlide;
      continue;
    }

    const strings = ev.notes.map((n) => n.s);
    cards.push({
      eventIndex: ev.index,
      mergedEventIndices: [ev.index],
      startTick: ev.startTick,
      durationTicks: ev.durationTicks,
      beatLabel: ev.beatLabel,
      stroke: ev.stroke,
      isRest: ev.isRest,
      strings,
      label: ev.label ?? defaultCardLabel(ev.isRest, strings, ev.stroke),
      hasBend,
      hasVibrato,
      hasSlide,
      isTuplet: ev.tuplet !== undefined,
    });
  }

  return cards;
}
