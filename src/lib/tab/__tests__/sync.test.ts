import { describe, expect, it } from 'vitest';
import type { TabProject } from '../../../types/tab';
import { createFullViewport } from '../../timelineZoom';
import { normalizeTabProject } from '../format';
import {
  computeTwoPointBpm,
  computeVisibleTabHits,
  fitViewportToRange,
  removeSyncPoint,
  shiftSyncPoints,
  tapTimesToSyncPoints,
  upsertSyncPoint,
  zoomSyncViewport,
} from '../sync';
import { STANDARD_TUNING } from '../ticks';
import { computeBarTrackSpans } from '../timeline';

function makeMixedMeterBars(): TabProject {
  return {
    schemaVersion: 1,
    id: 'sync-test',
    title: 'Sync Test',
    artist: 'Tester',
    track: { name: 'Guitar', tone: 'crunch' },
    tuning: [...STANDARD_TUNING],
    tempo: 120,
    timeSignature: [4, 4],
    bars: [
      { number: 52, events: [{ dur: 1, rest: true }] }, // 4 beats
      { number: 53, events: [{ dur: 1, rest: true }] }, // 4 beats
      {
        number: 54,
        timeSignature: [3, 4],
        events: [
          { dur: 2, rest: true },
          { dur: 4, rest: true },
        ],
      }, // 3 beats
      { number: 55, events: [{ dur: 1, rest: true }] }, // 4 beats
    ],
  };
}

describe('sync point helpers', () => {
  it('upserts, sorts, and removes sync points cleanly', () => {
    let pts = upsertSyncPoint([], 55, 149.1234);
    pts = upsertSyncPoint(pts, 53, 144.0);
    pts = upsertSyncPoint(pts, 53, 144.25);

    expect(pts).toEqual([
      { bar: 53, timeSec: 144.25 },
      { bar: 55, timeSec: 149.123 },
    ]);

    expect(removeSyncPoint(pts, 53)).toEqual([{ bar: 55, timeSec: 149.123 }]);
  });

  it('shifts sync points uniformly and clamps at 0 without collapsing relative spacing', () => {
    const norm = normalizeTabProject(makeMixedMeterBars());
    const spans = computeBarTrackSpans(norm.bars, []);

    // When empty, creates an anchor on fallbackBar
    const fromEmpty = shiftSyncPoints([], 53, spans, 10.5);
    expect(fromEmpty).toEqual([{ bar: 53, timeSec: 12.5 }]);

    // Shifting left past 0 clamps uniform delta by minimum anchor time
    const shifted = shiftSyncPoints(
      [
        { bar: 53, timeSec: 1.0 },
        { bar: 55, timeSec: 4.5 },
      ],
      53,
      spans,
      -5.0,
    );
    expect(shifted).toEqual([
      { bar: 53, timeSec: 0 },
      { bar: 55, timeSec: 3.5 },
    ]);
  });

  it('solves 2-point BPM accurately across mixed time signatures', () => {
    const norm = normalizeTabProject(makeMixedMeterBars());
    // Bars 53 (4 beats) + 54 (3 beats) = 7 beats total; over 3.5s -> 120 BPM
    expect(computeTwoPointBpm(norm.bars, 53, 100.0, 55, 103.5)).toBe(120);
    // Reversed argument order, 7 beats over 4.2s -> 100 BPM
    expect(computeTwoPointBpm(norm.bars, 55, 104.2, 53, 100.0)).toBe(100);
    // Same bar returns null
    expect(computeTwoPointBpm(norm.bars, 53, 10, 53, 12)).toBeNull();
  });

  it('maps tap timestamps with latency compensation and filters double taps', () => {
    const taps = tapTimesToSyncPoints(53, [52, 53, 54, 55], [10.04, 10.05, 12.04, 14.04], 0.04);
    expect(taps).toEqual([
      { bar: 53, timeSec: 10 },
      { bar: 54, timeSec: 12 },
      { bar: 55, timeSec: 14 },
    ]);
  });

  it('fits range and supports deep zoom down to 1.5s', () => {
    const fitted = fitViewportToRange(220, 144, 158, 0.1);
    expect(fitted.viewStartSec).toBeLessThan(144);
    expect(fitted.viewEndSec).toBeGreaterThan(158);
    expect(fitted.zoom).toBeGreaterThan(10);

    let view = createFullViewport(220);
    for (let i = 0; i < 12; i++) {
      view = zoomSyncViewport(view, 220, 0.5, 1.8);
    }
    expect(view.viewEndSec - view.viewStartSec).toBeCloseTo(1.5, 2);
  });

  it('computes visible tab hits with sustain spans, rest exclusion, and viewport culling', () => {
    const project: TabProject = {
      schemaVersion: 1,
      id: 'hits-test',
      title: 'Hits Test',
      artist: 'Tester',
      track: { name: 'Guitar', tone: 'crunch' },
      tuning: [...STANDARD_TUNING],
      tempo: 120,
      timeSignature: [4, 4],
      shapes: {
        Dm: {
          name: '5-6-7',
          notes: [
            { s: 3, f: 7 },
            { s: 2, f: 6 },
            { s: 1, f: 5 },
          ],
        },
      },
      bars: [
        {
          number: 1,
          chord: 'Dm',
          events: [
            { dur: 4, rest: true },
            { dur: 4, shape: 'Dm', stroke: 'down', accent: true },
            { dur: 4, shape: 'Dm', tie: true },
            { dur: 4, notes: [{ s: 3, f: 7, harmonic: true }] },
          ],
        },
        {
          number: 2,
          events: [{ dur: 1, notes: [{ s: 1, f: 12 }] }],
        },
      ],
    };

    const norm = normalizeTabProject(project);
    // At 120 BPM, 1 beat = 0.5s, 1 bar = 2.0s; anchor Bar 1 at 10.0s
    const spans = computeBarTrackSpans(norm.bars, [{ bar: 1, timeSec: 10.0 }]);
    const hits = computeVisibleTabHits(norm.bars, spans, 9.8, 12.1, norm.shapes, norm.tuning);

    // Bar 1 rest & pure-tie are excluded; hit 0 starts at 10.5s with sustain until 11.5s;
    // hit 1 harmonic at 11.5s; Bar 2 starts at 12.0s (overlaps 12.1 window)
    expect(hits).toHaveLength(3);
    expect(hits[0]).toMatchObject({
      barNumber: 1,
      eventIndex: 1,
      startSec: 10.5,
      endSec: 11.0,
      sustainEndSec: 11.5,
      label: '↓Dm',
      isChord: true,
    });
    expect(hits[1]).toMatchObject({
      barNumber: 1,
      eventIndex: 3,
      startSec: 11.5,
      label: 'G:◇7',
      hasHarmonic: true,
      isChord: false,
    });
    expect(hits[2]).toMatchObject({
      barNumber: 2,
      startSec: 12.0,
      label: 'e:12',
    });

    // Viewport outside Bar 2 excludes Bar 2 hit
    const onlyBar1 = computeVisibleTabHits(norm.bars, spans, 10.0, 11.9, norm.shapes, norm.tuning);
    expect(onlyBar1).toHaveLength(2);
  });
});
