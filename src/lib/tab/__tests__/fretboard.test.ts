import { describe, expect, it } from 'vitest';
import type { NormalizedTabBar, TabProject } from '../../../types/tab';
import { normalizeTabProject } from '../format';
import {
  computeFretboardMaxFret,
  formatOpenStringShort,
  resolveGhostShapeNotes,
} from '../fretboard';

function makeBarWithFrets(barNum: number, frets: number[], dead = false): NormalizedTabBar {
  const project: TabProject = {
    schemaVersion: 1,
    id: 'fretboard-test',
    title: 'Test',
    artist: 'Artist',
    track: { name: 'Guitar' },
    tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
    tempo: 100,
    timeSignature: [4, 4],
    shapes: {
      Em: {
        name: '12-12-12',
        notes: [
          { s: 3, f: 12 },
          { s: 2, f: 12 },
          { s: 1, f: 12 },
        ],
      },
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
    },
    bars: [
      {
        number: barNum,
        events: [
          {
            dur: 1,
            notes: frets.map((f, idx) => ({ s: idx + 1, f, ...(dead ? { dead: true } : {}) })),
          },
        ],
      },
    ],
  };
  return normalizeTabProject(project).bars[0];
}

describe('computeFretboardMaxFret', () => {
  it('defaults to 15 frets when bars are empty or frets are <= 14', () => {
    expect(computeFretboardMaxFret([])).toBe(15);
    const barLow = makeBarWithFrets(1, [5, 6, 7]);
    expect(computeFretboardMaxFret([barLow])).toBe(15);
    const bar14 = makeBarWithFrets(2, [12, 14]);
    expect(computeFretboardMaxFret([bar14])).toBe(15);
  });

  it('expands to maxUsed + 1 when frets exceed 14 and clamps at 24', () => {
    const bar17 = makeBarWithFrets(1, [17]);
    expect(computeFretboardMaxFret([bar17])).toBe(18);

    const bar24 = makeBarWithFrets(2, [24]);
    expect(computeFretboardMaxFret([bar24])).toBe(24);
  });

  it('falls back to activeBar if bars array is empty and ignores dead notes', () => {
    const active = makeBarWithFrets(1, [19], false);
    expect(computeFretboardMaxFret([], active)).toBe(20);

    const deadHigh = makeBarWithFrets(1, [22], true);
    expect(computeFretboardMaxFret([deadHigh])).toBe(15);
  });
});

describe('resolveGhostShapeNotes', () => {
  it('returns remaining shape anchor notes for partial hits and respects alternatives', () => {
    const project: TabProject = {
      schemaVersion: 1,
      id: 'ghost-test',
      title: 'Ghost',
      artist: 'Artist',
      track: { name: 'Guitar' },
      tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
      tempo: 88,
      timeSignature: [4, 4],
      shapes: {
        F: {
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
      },
      bars: [
        {
          number: 53,
          events: [
            { dur: 4, shape: 'F', strings: [1], stroke: 'up' },
            { dur: 4, shape: 'F', stroke: 'down' },
            { dur: 4, notes: [{ s: 2, f: 12 }], stroke: 'down' },
            { dur: 4, rest: true },
          ],
        },
      ],
    };

    const norm = normalizeTabProject(project);
    const evPartial = norm.bars[0].events[0];
    const evFull = norm.bars[0].events[1];
    const evNoShape = norm.bars[0].events[2];
    const evRest = norm.bars[0].events[3];

    expect(resolveGhostShapeNotes(evPartial, norm.shapes)).toEqual([
      { s: 3, f: 10 },
      { s: 2, f: 10 },
    ]);
    expect(resolveGhostShapeNotes(evPartial, norm.shapes, { F: 1 })).toEqual([
      { s: 3, f: 14 },
      { s: 2, f: 13 },
    ]);
    expect(resolveGhostShapeNotes(evFull, norm.shapes)).toEqual([]);
    expect(resolveGhostShapeNotes(evNoShape, norm.shapes)).toEqual([]);
    expect(resolveGhostShapeNotes(evRest, norm.shapes)).toEqual([]);
  });
});

describe('formatOpenStringShort', () => {
  it('formats standard and drop-D tunings compactly', () => {
    const std = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'];
    expect(formatOpenStringShort(1, std)).toBe('1 e');
    expect(formatOpenStringShort(2, std)).toBe('2 B');
    expect(formatOpenStringShort(3, std)).toBe('3 G');
    expect(formatOpenStringShort(6, std)).toBe('6 E');

    const dropD = ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'];
    expect(formatOpenStringShort(6, dropD)).toBe('6 D');
    expect(formatOpenStringShort(1, dropD)).toBe('1 e');
  });
});
