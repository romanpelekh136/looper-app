import type {
  NormalizedTabBar,
  NormalizedTabEvent,
  StudioSyncPoint,
} from '../../types/tab';
import { TICKS_PER_QUARTER, resolveNoteFrequency } from './ticks';

export const MIN_PLAYBACK_SPEED = 0.4;
export const MAX_PLAYBACK_SPEED = 1.0;
export const SPEED_PRESETS = [0.5, 0.65, 0.75, 0.85, 1.0] as const;

export interface BarTrackSpan {
  barNumber: number;
  trackStartSec: number;
  trackEndSec: number;
  trackDurationSec: number;
  effectiveBpm: number;
}

export interface ScheduledCycleEvent {
  barNumber: number;
  cycleBarIndex: number;
  event: NormalizedTabEvent;
  cycleStartRealSec: number;
  durationRealSec: number;
  sustainRealSec: number;
}

export interface ScheduledCycleBar {
  bar: NormalizedTabBar;
  cycleIndex: number;
  cycleStartRealSec: number;
  cycleDurationRealSec: number;
  trackStartSec: number;
  trackEndSec: number;
  events: ScheduledCycleEvent[];
}

export interface TrackAudioRun {
  cycleStartRealSec: number;
  realDurationSec: number;
  trackStartSec: number;
  trackEndSec: number;
  barNumbers: number[];
}

export interface CycleTimeline {
  speed: number;
  totalRealSec: number;
  bars: ScheduledCycleBar[];
  allEvents: ScheduledCycleEvent[];
  trackRuns: TrackAudioRun[];
  renderRegion: { startSec: number; endSec: number } | null;
}

export interface CyclePlayheadPosition {
  barNumber: number;
  cycleBarIndex: number;
  eventIndex: number;
  beatIndex: number;
  barProgress: number;
  trackTimeSec: number;
  cycleElapsedSec: number;
}

export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1.0;
  const clamped = Math.min(MAX_PLAYBACK_SPEED, Math.max(MIN_PLAYBACK_SPEED, speed));
  return Math.round(clamped * 100) / 100;
}

function nominalBarDurSec(bar: NormalizedTabBar, bpmOverride?: number): number {
  const bpm =
    bpmOverride !== undefined && Number.isFinite(bpmOverride) && bpmOverride > 0
      ? bpmOverride
      : bar.tempo;
  return (bar.durationTicks / TICKS_PER_QUARTER) * (60 / bpm);
}

/**
 * Maps every bar in `bars` to its original track timestamp span [trackStartSec, trackEndSec].
 * - 0 sync points: starts at 0.0s using nominal bar tempos (or `bpmOverride`).
 * - 1 sync point: anchors that bar at its `timeSec` and extends forward & backward using nominal BPM.
 * - >=2 sync points: linearly distributes bar start times between anchor pairs proportional to bar ticks.
 */
export function computeBarTrackSpans(
  bars: readonly NormalizedTabBar[],
  syncPoints: readonly StudioSyncPoint[],
  bpmOverride?: number,
): BarTrackSpan[] {
  if (bars.length === 0) return [];

  const barIndexByNumber = new Map<number, number>();
  for (let i = 0; i < bars.length; i++) {
    barIndexByNumber.set(bars[i].number, i);
  }

  const anchors = syncPoints
    .filter(
      (sp) =>
        barIndexByNumber.has(sp.bar) &&
        Number.isFinite(sp.timeSec) &&
        sp.timeSec >= 0,
    )
    .map((sp) => ({
      idx: barIndexByNumber.get(sp.bar)!,
      bar: sp.bar,
      timeSec: sp.timeSec,
    }))
    .sort((a, b) => a.idx - b.idx);

  // Deduplicate anchors targeting the same bar (keep latest by sort order)
  const uniqueAnchors: Array<{ idx: number; bar: number; timeSec: number }> = [];
  for (const a of anchors) {
    const prev = uniqueAnchors[uniqueAnchors.length - 1];
    if (prev && prev.idx === a.idx) {
      uniqueAnchors[uniqueAnchors.length - 1] = a;
    } else {
      uniqueAnchors.push(a);
    }
  }

  const n = bars.length;
  const startTimes = new Array<number>(n).fill(0);
  const barDurs = bars.map((b) => nominalBarDurSec(b, bpmOverride));

  if (uniqueAnchors.length === 0) {
    let cursor = 0;
    for (let i = 0; i < n; i++) {
      startTimes[i] = cursor;
      cursor += barDurs[i];
    }
    return bars.map((bar, i) => ({
      barNumber: bar.number,
      trackStartSec: startTimes[i],
      trackEndSec: startTimes[i] + barDurs[i],
      trackDurationSec: barDurs[i],
      effectiveBpm:
        bpmOverride !== undefined && Number.isFinite(bpmOverride) && bpmOverride > 0
          ? bpmOverride
          : bar.tempo,
    }));
  }

  if (uniqueAnchors.length === 1) {
    const anchor = uniqueAnchors[0];
    startTimes[anchor.idx] = anchor.timeSec;
    for (let i = anchor.idx - 1; i >= 0; i--) {
      startTimes[i] = startTimes[i + 1] - barDurs[i];
    }
    for (let i = anchor.idx + 1; i < n; i++) {
      startTimes[i] = startTimes[i - 1] + barDurs[i - 1];
    }
  } else {
    // Interpolate strictly between consecutive anchor pairs
    for (let a = 0; a + 1 < uniqueAnchors.length; a++) {
      const left = uniqueAnchors[a];
      const right = uniqueAnchors[a + 1];
      let totalSegmentTicks = 0;
      for (let i = left.idx; i < right.idx; i++) {
        totalSegmentTicks += bars[i].durationTicks;
      }
      const spanSec = Math.max(0.05, right.timeSec - left.timeSec);
      let accTicks = 0;
      for (let i = left.idx; i < right.idx; i++) {
        startTimes[i] = left.timeSec + (accTicks / totalSegmentTicks) * spanSec;
        accTicks += bars[i].durationTicks;
      }
    }
    const lastAnchor = uniqueAnchors[uniqueAnchors.length - 1];
    startTimes[lastAnchor.idx] = lastAnchor.timeSec;

    // Extrapolate before first anchor using first segment's scale (if positive) or nominal
    const firstAnchor = uniqueAnchors[0];
    const secondAnchor = uniqueAnchors[1];
    let firstSegNominal = 0;
    for (let i = firstAnchor.idx; i < secondAnchor.idx; i++) {
      firstSegNominal += barDurs[i];
    }
    const firstScale =
      firstSegNominal > 0 && secondAnchor.timeSec > firstAnchor.timeSec
        ? (secondAnchor.timeSec - firstAnchor.timeSec) / firstSegNominal
        : 1;
    for (let i = firstAnchor.idx - 1; i >= 0; i--) {
      startTimes[i] = startTimes[i + 1] - barDurs[i] * firstScale;
    }

    // Extrapolate after last anchor using last segment's scale
    const prevLast = uniqueAnchors[uniqueAnchors.length - 2];
    let lastSegNominal = 0;
    for (let i = prevLast.idx; i < lastAnchor.idx; i++) {
      lastSegNominal += barDurs[i];
    }
    const lastScale =
      lastSegNominal > 0 && lastAnchor.timeSec > prevLast.timeSec
        ? (lastAnchor.timeSec - prevLast.timeSec) / lastSegNominal
        : 1;
    for (let i = lastAnchor.idx + 1; i < n; i++) {
      startTimes[i] = startTimes[i - 1] + barDurs[i - 1] * lastScale;
    }
  }

  return bars.map((bar, i) => {
    const rawStart = startTimes[i];
    let rawEnd: number;
    if (i + 1 < n) {
      rawEnd = Math.max(rawStart + 0.05, startTimes[i + 1]);
    } else {
      const prevDur = i > 0 ? Math.max(0.05, rawStart - startTimes[i - 1]) : barDurs[i];
      const durScale = i > 0 && barDurs[i - 1] > 0 ? prevDur / barDurs[i - 1] : 1;
      rawEnd = rawStart + barDurs[i] * durScale;
    }
    const trackDurationSec = rawEnd - rawStart;
    const effectiveBpm =
      trackDurationSec > 0
        ? (bar.durationTicks / TICKS_PER_QUARTER) * (60 / trackDurationSec)
        : bar.tempo;

    return {
      barNumber: bar.number,
      trackStartSec: rawStart,
      trackEndSec: rawEnd,
      trackDurationSec,
      effectiveBpm,
    };
  });
}

/**
 * Builds a complete playback timeline for the selected bars at the requested speed,
 * including real-time guitar event schedules and contiguous track audio runs.
 */
export function buildCycleTimeline(
  bars: readonly NormalizedTabBar[],
  selectedBars: readonly number[],
  speed: number,
  syncPoints: readonly StudioSyncPoint[],
  bpmOverride?: number,
): CycleTimeline {
  const clampedSpeed = clampSpeed(speed);
  const selectedSet = new Set(selectedBars);
  const spans = computeBarTrackSpans(bars, syncPoints, bpmOverride);
  const spanByBar = new Map<number, BarTrackSpan>();
  for (const span of spans) {
    spanByBar.set(span.barNumber, span);
  }

  const orderedBars = bars.filter((b) => selectedSet.has(b.number));
  const cycleBars: ScheduledCycleBar[] = [];
  const allEvents: ScheduledCycleEvent[] = [];
  const trackRuns: TrackAudioRun[] = [];

  let cycleCursor = 0;

  for (let idx = 0; idx < orderedBars.length; idx++) {
    const bar = orderedBars[idx];
    const span = spanByBar.get(bar.number)!;
    const cycleDurationRealSec = span.trackDurationSec / clampedSpeed;
    const cycleStartRealSec = cycleCursor;

    const scheduledEvents: ScheduledCycleEvent[] = bar.events.map((ev) => {
      const evStartReal =
        cycleStartRealSec + (ev.startTick / bar.durationTicks) * cycleDurationRealSec;
      const evDurReal =
        (ev.durationTicks / bar.durationTicks) * cycleDurationRealSec;
      const sustainReal =
        (ev.sustainTicks / bar.durationTicks) * cycleDurationRealSec;

      const scheduled: ScheduledCycleEvent = {
        barNumber: bar.number,
        cycleBarIndex: idx,
        event: ev,
        cycleStartRealSec: evStartReal,
        durationRealSec: evDurReal,
        sustainRealSec: sustainReal,
      };
      allEvents.push(scheduled);
      return scheduled;
    });

    cycleBars.push({
      bar,
      cycleIndex: idx,
      cycleStartRealSec,
      cycleDurationRealSec,
      trackStartSec: span.trackStartSec,
      trackEndSec: span.trackEndSec,
      events: scheduledEvents,
    });

    const lastRun = trackRuns[trackRuns.length - 1];
    if (
      lastRun &&
      bar.number === lastRun.barNumbers[lastRun.barNumbers.length - 1] + 1
    ) {
      lastRun.realDurationSec += cycleDurationRealSec;
      lastRun.trackEndSec = span.trackEndSec;
      lastRun.barNumbers.push(bar.number);
    } else {
      trackRuns.push({
        cycleStartRealSec,
        realDurationSec: cycleDurationRealSec,
        trackStartSec: span.trackStartSec,
        trackEndSec: span.trackEndSec,
        barNumbers: [bar.number],
      });
    }

    cycleCursor += cycleDurationRealSec;
  }

  let renderRegion: { startSec: number; endSec: number } | null = null;
  const positiveRuns = trackRuns.filter((r) => r.trackEndSec > 0.02);
  if (positiveRuns.length > 0) {
    const minStart = Math.max(0, Math.min(...positiveRuns.map((r) => r.trackStartSec)));
    const maxEnd = Math.max(...positiveRuns.map((r) => r.trackEndSec));
    if (maxEnd > minStart) {
      renderRegion = {
        startSec: Math.max(0, Math.floor((minStart - 0.25) * 100) / 100),
        endSec: Math.ceil((maxEnd + 0.5) * 100) / 100,
      };
    }
  }

  return {
    speed: clampedSpeed,
    totalRealSec: cycleCursor,
    bars: cycleBars,
    allEvents,
    trackRuns,
    renderRegion,
  };
}

/**
 * Locates the active bar, event index, beat index, and bar progress for `elapsedRealSec`
 * inside `timeline`, wrapping cleanly across cycle boundaries.
 */
export function locateCyclePosition(
  timeline: CycleTimeline,
  elapsedRealSec: number,
): CyclePlayheadPosition | null {
  if (timeline.bars.length === 0 || timeline.totalRealSec <= 0) return null;

  const wrapped =
    ((elapsedRealSec % timeline.totalRealSec) + timeline.totalRealSec) %
    timeline.totalRealSec;

  let targetBar = timeline.bars[timeline.bars.length - 1];
  for (let i = 0; i < timeline.bars.length; i++) {
    const b = timeline.bars[i];
    if (wrapped >= b.cycleStartRealSec && wrapped < b.cycleStartRealSec + b.cycleDurationRealSec) {
      targetBar = b;
      break;
    }
  }

  const barElapsed = Math.max(0, wrapped - targetBar.cycleStartRealSec);
  const barProgress = Math.min(
    1,
    Math.max(0, barElapsed / Math.max(0.001, targetBar.cycleDurationRealSec)),
  );
  const beatsCount = Math.max(1, targetBar.bar.timeSignature[0]);
  const beatIndex = Math.min(beatsCount - 1, Math.floor(barProgress * beatsCount));

  let eventIndex = 0;
  for (let i = 0; i < targetBar.events.length; i++) {
    if (wrapped >= targetBar.events[i].cycleStartRealSec - 1e-6) {
      eventIndex = i;
    }
  }

  const trackTimeSec =
    targetBar.trackStartSec +
    barProgress * (targetBar.trackEndSec - targetBar.trackStartSec);

  return {
    barNumber: targetBar.bar.number,
    cycleBarIndex: targetBar.cycleIndex,
    eventIndex,
    beatIndex,
    barProgress,
    trackTimeSec,
    cycleElapsedSec: wrapped,
  };
}

/**
 * Finds the cycle offset in real playback seconds for the given bar number and event index.
 */
export function findEventCycleOffsetSec(
  timeline: CycleTimeline,
  barNumber: number,
  eventIndex = 0,
): number | null {
  const sBar = timeline.bars.find((b) => b.bar.number === barNumber);
  if (!sBar) return null;
  if (sBar.events.length === 0) return sBar.cycleStartRealSec;
  const idx = Math.max(0, Math.min(sBar.events.length - 1, eventIndex));
  return sBar.events[idx].cycleStartRealSec;
}

/**
 * Extracts a root bass frequency (55..130 Hz) from the lowest sounding note in a bar
 * for optional synthetic bass backing.
 */
export function resolveRootBassFreq(
  bar: NormalizedTabBar,
  tuning: readonly string[],
  capo: number,
): number {
  let lowestFreq: number | null = null;
  for (const ev of bar.events) {
    if (ev.isRest) continue;
    for (const n of ev.notes) {
      if (n.dead) continue;
      const freq = resolveNoteFrequency(tuning, n.s, n.f, capo, Boolean(n.harmonic));
      if (freq !== null && (lowestFreq === null || freq < lowestFreq)) {
        lowestFreq = freq;
      }
    }
  }

  if (lowestFreq === null) return 82.41;

  let bass = lowestFreq;
  while (bass > 135) bass /= 2;
  while (bass < 50) bass *= 2;
  return bass;
}
