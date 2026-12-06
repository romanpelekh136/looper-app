import { describe, expect, it } from 'vitest';
import type { TabProject } from '../../../types/tab';
import { createFullViewport } from '../../timelineZoom';
import { normalizeTabProject } from '../format';
import {
  computeTwoPointBpm,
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
});
