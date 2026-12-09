import { describe, expect, it } from 'vitest';
import type { TabProject } from '../../../types/tab';
import { buildHitCards, normalizeTabProject, resolveShapeNotes } from '../format';

function makeSampleProject(): TabProject {
  return {
    schemaVersion: 1,
    id: 'test-song',
    title: 'Test Song',
    artist: 'Test Artist',
    track: { name: 'Rhythm Guitar' },
    tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
    tempo: 88,
    timeSignature: [4, 4],
    shapes: {
      F: {
        name: '13-10-10',
        notes: [
          { s: 3, f: 10 },
          { s: 2, f: 10 },
          { s: 1, f: 13 },
        ],
        alternatives: [
          [
            { s: 3, f: 14 },
            { s: 2, f: 13 },
            { s: 1, f: 13 },
          ],
        ],
      },
      Em: {
        name: '12-12-12',
        notes: [
          { s: 3, f: 12 },
          { s: 2, f: 12 },
          { s: 1, f: 12 },
        ],
      },
    },
    bars: [
      {
        number: 53,
        chord: 'F',
        events: [
          { dur: 8, shape: 'F', strings: [3], stroke: 'down', label: '3rd' },
          { dur: 4, dots: 1, shape: 'F', strings: [1, 2], stroke: 'up', label: '1+2' },
          { dur: 4, tuplet: 3, shape: 'F', strings: [1, 2], tie: true },
          { dur: 8, tuplet: 3, shape: 'F', strings: [3, 2], stroke: 'down' },
          { dur: 4, shape: 'F', strings: [1, 2], stroke: 'up' },
        ],
      },
      {
        number: 54,
        repeatOf: 53,
      },
      {
        number: 55,
        chord: 'Em',
        timeSignature: [3, 4],
        tempo: 92,
        events: [
          {
            dur: 2,
            shape: 'Em',
            vibrato: true,
            bend: { semitones: 0.5 },
            accent: true,
            slide: 'out-down',
            stroke: 'down',
          },
          { dur: 4, rest: true },
        ],
      },
    ],
  };
}

describe('resolveShapeNotes', () => {
  it('resolves primary and alternative shapes and filters by strings', () => {
    const project = makeSampleProject();
    expect(resolveShapeNotes(project.shapes, 'F', [1, 2], 0)).toEqual([
      { s: 2, f: 10 },
      { s: 1, f: 13 },
    ]);
    expect(resolveShapeNotes(project.shapes, 'F', [3, 2], 1)).toEqual([
      { s: 3, f: 14 },
      { s: 2, f: 13 },
    ]);
    // Out-of-range alternative falls back to primary
    expect(resolveShapeNotes(project.shapes, 'F', [3], 9)).toEqual([{ s: 3, f: 10 }]);
    expect(resolveShapeNotes(project.shapes, 'Missing')).toEqual([]);
  });
});

describe('normalizeTabProject', () => {
  it('expands repeatOf, shapes, alternatives, shorthands, and sustainTicks without mutating input', () => {
    const project = makeSampleProject();
    const snapshot = JSON.stringify(project);

    const norm = normalizeTabProject(project, { F: 1 });
    expect(JSON.stringify(project)).toBe(snapshot);
    expect(norm.track.tone).toBe('crunch');
    expect(norm.capo).toBe(0);

    const bar53 = norm.bars[0];
    expect(bar53.events).toHaveLength(5);
    expect(bar53.events[0].notes).toEqual([{ s: 3, f: 14 }]);
    expect(bar53.events[1].sustainTicks).toBe(1440 + 640);
    expect(bar53.events[1].tiedToNext).toBe(true);
    expect(bar53.events[2].isPureTieContinuation).toBe(true);
    expect(bar53.events[2].tiedFromPrev).toBe(true);

    // Bar 54 repeats Bar 53 including inherited chord
    const bar54 = norm.bars[1];
    expect(bar54.chord).toBe('F');
    expect(bar54.repeatOf).toBe(53);
    expect(bar54.events).toHaveLength(5);

    // Bar 55 overrides timeSignature and tempo and propagates vibrato/bend to notes
    const bar55 = norm.bars[2];
    expect(bar55.timeSignature).toEqual([3, 4]);
    expect(bar55.tempo).toBe(92);
    expect(bar55.durationTicks).toBe(2880);
    expect(bar55.events[0].notes.every((n) => n.vibrato === true)).toBe(true);
    expect(bar55.events[0].notes.every((n) => n.accent === true)).toBe(true);
    expect(bar55.events[0].notes.every((n) => n.slide === 'out-down')).toBe(true);
    expect(bar55.events[0].notes[0].bend).toEqual({ semitones: 0.5 });
    expect(bar55.events[1].isRest).toBe(true);
  });
});

describe('buildHitCards', () => {
  it('merges pure-tie continuation events in Bar 53 into 4 proportional hit cards', () => {
    const norm = normalizeTabProject(makeSampleProject());
    const cards = buildHitCards(norm.bars[0]);

    expect(cards).toHaveLength(4);
    expect(cards[0]).toMatchObject({
      eventIndex: 0,
      mergedEventIndices: [0],
      durationTicks: 480,
      stroke: 'down',
      label: '3rd',
    });
    expect(cards[1]).toMatchObject({
      eventIndex: 1,
      mergedEventIndices: [1, 2],
      durationTicks: 2080,
      stroke: 'up',
      label: '1+2',
    });
    expect(cards[2]).toMatchObject({
      eventIndex: 3,
      mergedEventIndices: [3],
      durationTicks: 320,
      stroke: 'down',
      isTuplet: true,
      label: '2+3',
    });
    expect(cards[3]).toMatchObject({
      eventIndex: 4,
      mergedEventIndices: [4],
      durationTicks: 960,
      stroke: 'up',
      label: '1+2',
    });

    const bar55Cards = buildHitCards(norm.bars[2]);
    expect(bar55Cards).toHaveLength(2);
    expect(bar55Cards[0].hasBend).toBe(true);
    expect(bar55Cards[0].bendSemitones).toBe(0.5);
    expect(bar55Cards[0].hasVibrato).toBe(true);
    expect(bar55Cards[0].chordName).toBe('Em');
    expect(bar55Cards[0].fretsSummary).toBe('12-12-12');
    expect(bar55Cards[1].isRest).toBe(true);
    expect(bar55Cards[1].label).toBe('Rest');

    // Enriched single-note, per-string notes, stringsSummary, and sustained fields on Bar 53 (primary shape F: 13-10-10)
    expect(cards[0].singleNote).toEqual({ stringNum: 3, stringPitch: 'G', fretText: '10' });
    expect(cards[0].notes).toEqual([{ stringNum: 3, stringPitch: 'G', fretText: '10' }]);
    expect(cards[0].stringsSummary).toBe('Str 3 (G)');
    expect(cards[0].fretsSummary).toBe('10');
    expect(cards[1].chordName).toBe('F');
    expect(cards[1].fretsSummary).toBe('13-10');
    expect(cards[1].stringsSummary).toBe('Str 1-2');
    expect(cards[1].notes).toEqual([
      { stringNum: 1, stringPitch: 'e', fretText: '13' },
      { stringNum: 2, stringPitch: 'B', fretText: '10' },
    ]);
    expect(cards[1].isSustained).toBe(true);
    expect(cards[1].beatIndex).toBe(0);

    expect(bar55Cards[0].stringsSummary).toBe('Str 1-3');
    expect(bar55Cards[0].notes).toEqual([
      { stringNum: 1, stringPitch: 'e', fretText: '12' },
      { stringNum: 2, stringPitch: 'B', fretText: '12' },
      { stringNum: 3, stringPitch: 'G', fretText: '12' },
    ]);
    expect(bar55Cards[1].notes).toEqual([]);
    expect(bar55Cards[1].stringsSummary).toBe('');

    // Non-contiguous strings summary (e.g. strings 1 and 3)
    const nonContigProject = makeSampleProject();
    nonContigProject.bars[0].events = [
      { dur: 1, shape: 'F', strings: [1, 3], stroke: 'down' },
    ];
    const nonContigNorm = normalizeTabProject(nonContigProject);
    const nonContigCards = buildHitCards(nonContigNorm.bars[0]);
    expect(nonContigCards[0].stringsSummary).toBe('Str 1,3');
    expect(nonContigCards[0].notes).toEqual([
      { stringNum: 1, stringPitch: 'e', fretText: '13' },
      { stringNum: 3, stringPitch: 'G', fretText: '10' },
    ]);
  });
});
