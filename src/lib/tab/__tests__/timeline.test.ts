import { describe, expect, it } from 'vitest';
import type { TabProject } from '../../../types/tab';
import { normalizeTabProject } from '../format';
import { STANDARD_TUNING, resolveNoteFrequency } from '../ticks';
import {
  buildCycleTimeline,
  clampSpeed,
  computeBarTrackSpans,
  findEventCycleOffsetSec,
  locateCyclePosition,
  resolveRootBassFreq,
} from '../timeline';

function makeTimelineFixture(): TabProject {
  return {
    schemaVersion: 1,
    id: 'timeline-demo',
    title: 'Timeline Demo',
    artist: 'Demo',
    track: { name: 'Guitar', tone: 'crunch' },
    tuning: [...STANDARD_TUNING],
    capo: 0,
    tempo: 120, // 0.5s per beat, 2.0s per 4/4 bar
    timeSignature: [4, 4],
    bars: [
      {
        number: 52,
        events: [{ dur: 1, notes: [{ s: 3, f: 7 }] }],
      },
      {
        number: 53,
        events: [
          { dur: 2, notes: [{ s: 3, f: 10 }] },
          { dur: 4, tuplet: 3, notes: [{ s: 2, f: 10 }] },
          { dur: 4, tuplet: 3, notes: [{ s: 1, f: 13 }] },
          { dur: 4, tuplet: 3, notes: [{ s: 1, f: 13, tie: true }] },
        ],
      },
      {
        number: 54,
        events: [{ dur: 1, notes: [{ s: 3, f: 12 }] }],
      },
      {
        number: 55,
        events: [{ dur: 1, rest: true }],
      },
      {
        number: 56,
        events: [{ dur: 1, notes: [{ s: 2, f: 12 }] }],
      },
    ],
  };
}

describe('resolveNoteFrequency with natural harmonics', () => {
  it('computes open-string harmonics at frets 12, 7, and 5', () => {
    const openD = resolveNoteFrequency(STANDARD_TUNING, 4, 0, 0, false)!;
    expect(resolveNoteFrequency(STANDARD_TUNING, 4, 12, 0, true)).toBeCloseTo(
      openD * 2,
      4,
    );
    expect(resolveNoteFrequency(STANDARD_TUNING, 4, 7, 0, true)).toBeCloseTo(
      openD * 3,
      4,
    );
    expect(resolveNoteFrequency(STANDARD_TUNING, 4, 5, 0, true)).toBeCloseTo(
      openD * 4,
      4,
    );
  });
});

describe('computeBarTrackSpans', () => {
  it('places bars sequentially from 0 when there are no sync points', () => {
    const norm = normalizeTabProject(makeTimelineFixture());
    const spans = computeBarTrackSpans(norm.bars, []);
    expect(spans).toHaveLength(5);
    expect(spans[0]).toMatchObject({ barNumber: 52, trackStartSec: 0, trackEndSec: 2 });
    expect(spans[1]).toMatchObject({ barNumber: 53, trackStartSec: 2, trackEndSec: 4 });
  });

  it('anchors a single middle sync point backward and forward', () => {
    const norm = normalizeTabProject(makeTimelineFixture());
    const spans = computeBarTrackSpans(norm.bars, [{ bar: 53, timeSec: 144.0 }]);
    expect(spans[0]).toMatchObject({
      barNumber: 52,
      trackStartSec: 142.0,
      trackEndSec: 144.0,
    });
    expect(spans[1]).toMatchObject({
      barNumber: 53,
      trackStartSec: 144.0,
      trackEndSec: 146.0,
    });
    expect(spans[2]).toMatchObject({
      barNumber: 54,
      trackStartSec: 146.0,
      trackEndSec: 148.0,
    });
  });

  it('interpolates uneven live tempo between 2 sync points', () => {
    const norm = normalizeTabProject(makeTimelineFixture());
    // Bars 53 and 54 span 4.8s total (2.4s per bar = 100 BPM instead of 120 BPM)
    const spans = computeBarTrackSpans(norm.bars, [
      { bar: 53, timeSec: 100.0 },
      { bar: 55, timeSec: 104.8 },
    ]);
    expect(spans[1].trackStartSec).toBeCloseTo(100.0, 5);
    expect(spans[2].trackStartSec).toBeCloseTo(102.4, 5);
    expect(spans[3].trackStartSec).toBeCloseTo(104.8, 5);
    expect(spans[1].effectiveBpm).toBeCloseTo(100, 2);
    // Extrapolates backward and forward at segment tempo
    expect(spans[0].trackStartSec).toBeCloseTo(97.6, 5);
    expect(spans[4].trackStartSec).toBeCloseTo(107.2, 5);
  });
});

describe('buildCycleTimeline and locateCyclePosition', () => {
  it('scales durations by speed, groups non-contiguous trackRuns, and locates playhead', () => {
    const norm = normalizeTabProject(makeTimelineFixture());
    expect(clampSpeed(0.1)).toBe(0.4);
    expect(clampSpeed(1.5)).toBe(1.0);

    // Select [53, 54, 56] at 0.5x speed -> each 2s bar becomes 4s real time (12s total)
    const timeline = buildCycleTimeline(
      norm.bars,
      [53, 54, 56],
      0.5,
      [{ bar: 53, timeSec: 144.0 }],
    );

    expect(timeline.speed).toBe(0.5);
    expect(timeline.totalRealSec).toBeCloseTo(12.0, 5);
    expect(timeline.bars).toHaveLength(3);

    // Two contiguous track runs: [53, 54] and [56]
    expect(timeline.trackRuns).toHaveLength(2);
    expect(timeline.trackRuns[0]).toMatchObject({
      barNumbers: [53, 54],
      cycleStartRealSec: 0,
      realDurationSec: 8,
      trackStartSec: 144,
      trackEndSec: 148,
    });
    expect(timeline.trackRuns[1]).toMatchObject({
      barNumbers: [56],
      cycleStartRealSec: 8,
      realDurationSec: 4,
      trackStartSec: 150,
      trackEndSec: 152,
    });

    // Triplet sustain in bar 53: event 2 (1/4 triplet) + tied event 3 (1/4 triplet) = 2/3 of 2s at 0.5x = 1.3333s
    const bar53Events = timeline.bars[0].events;
    expect(bar53Events[1].cycleStartRealSec).toBeCloseTo(2.0, 5);
    expect(bar53Events[2].sustainRealSec).toBeCloseTo(4 / 3, 5);

    expect(timeline.renderRegion).toEqual({ startSec: 143.75, endSec: 152.5 });

    // Locate playhead inside bar 54 and wrapped across cycle end
    expect(locateCyclePosition(timeline, 5.5)).toMatchObject({
      barNumber: 54,
      cycleBarIndex: 1,
      eventIndex: 0,
      beatIndex: 1,
      cycleElapsedSec: 5.5,
    });
    expect(locateCyclePosition(timeline, 5.5)?.trackTimeSec).toBeCloseTo(146.75, 4);
    expect(locateCyclePosition(timeline, 12.5)).toMatchObject({
      barNumber: 53,
      cycleBarIndex: 0,
      eventIndex: 0,
      cycleElapsedSec: 0.5,
    });
    expect(locateCyclePosition(timeline, 12.5)?.trackTimeSec).toBeCloseTo(144.25, 4);

    // Seeking offset lookup for bars & events in cycle
    expect(findEventCycleOffsetSec(timeline, 53, 1)).toBeCloseTo(2.0, 5);
    expect(findEventCycleOffsetSec(timeline, 54, 99)).toBeCloseTo(4.0, 5);
    expect(findEventCycleOffsetSec(timeline, 55, 0)).toBeNull();

    // Root bass frequency falls in bass register [50, 135] Hz
    const bass = resolveRootBassFreq(norm.bars[1], STANDARD_TUNING, 0);
    expect(bass).toBeGreaterThanOrEqual(50);
    expect(bass).toBeLessThanOrEqual(135);
    // Rest bar falls back to 82.41 Hz
    expect(resolveRootBassFreq(norm.bars[3], STANDARD_TUNING, 0)).toBeCloseTo(
      82.41,
      2,
    );
  });

  it('preserves bar musical durations when a late single sync point extrapolates early bars before 0s', () => {
    const project: TabProject = {
      schemaVersion: 1,
      id: 'late-sync-intro',
      title: 'Late Sync Intro',
      artist: 'Tester',
      track: { name: 'Rhythm', tone: 'crunch' },
      tuning: [...STANDARD_TUNING],
      tempo: 88,
      timeSignature: [4, 4],
      bars: Array.from({ length: 55 }, (_, i) => ({
        number: i + 1,
        events: [{ dur: 1, notes: [{ s: 3, f: 2 }] }],
      })),
    };
    const norm = normalizeTabProject(project);
    const nominalBarSec = (60 / 88) * 4; // ~2.72727s
    const lateAnchor = [{ bar: 50, timeSec: 102.912 }];

    const spans = computeBarTrackSpans(norm.bars, lateAnchor);
    for (let i = 0; i < 12; i++) {
      expect(spans[i].trackDurationSec).toBeCloseTo(nominalBarSec, 4);
      expect(spans[i].effectiveBpm).toBeCloseTo(88, 2);
    }

    // Intro (bars 1..12) should play at full ~32.73s duration, not compressed to 12 * 0.05s
    const introSelection = Array.from({ length: 12 }, (_, i) => i + 1);
    const introTl = buildCycleTimeline(norm.bars, introSelection, 1.0, lateAnchor);
    expect(introTl.totalRealSec).toBeCloseTo(12 * nominalBarSec, 3);
    // All of bars 1..10 lie entirely before 0s -> renderRegion is null
    const earlySelection = Array.from({ length: 10 }, (_, i) => i + 1);
    const earlyTl = buildCycleTimeline(norm.bars, earlySelection, 1.0, lateAnchor);
    expect(earlyTl.renderRegion).toBeNull();

    // Bars 11..13 cross 0.0s -> renderRegion starts at 0 and ends past bar 13
    const crossTl = buildCycleTimeline(norm.bars, [11, 12, 13], 1.0, lateAnchor);
    expect(crossTl.renderRegion).not.toBeNull();
    expect(crossTl.renderRegion?.startSec).toBe(0);
    expect(crossTl.renderRegion?.endSec).toBeGreaterThan(spans[12].trackEndSec);
  });
});
