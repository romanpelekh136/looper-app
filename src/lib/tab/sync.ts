import type {
  ChordShape,
  NormalizedTabBar,
  StrokeDirection,
  StudioSyncPoint,
} from '../../types/tab';
import { createFullViewport, type TimelineViewport } from '../timelineZoom';
import { STANDARD_TUNING, TICKS_PER_QUARTER } from './ticks';
import type { BarTrackSpan } from './timeline';

export interface VisibleSyncHit {
  barNumber: number;
  eventIndex: number;
  beatLabel: string;
  startSec: number;
  endSec: number;
  sustainEndSec: number;
  label: string;
  stroke?: StrokeDirection;
  strength: number;
  isChord: boolean;
  hasBend: boolean;
  hasHarmonic: boolean;
  hasVibrato: boolean;
}

const MIN_SYNC_WINDOW_SEC = 1.5;
const MAX_SYNC_ZOOM = 240;

function roundMs(sec: number): number {
  return Math.round(sec * 1000) / 1000;
}

/**
 * Inserts or updates a bar sync point, keeping points sorted by bar number ascending.
 */
export function upsertSyncPoint(
  points: readonly StudioSyncPoint[],
  bar: number,
  timeSec: number,
): StudioSyncPoint[] {
  const safeSec = Math.max(0, roundMs(Number.isFinite(timeSec) ? timeSec : 0));
  const filtered = points.filter((p) => p.bar !== bar);
  filtered.push({ bar, timeSec: safeSec });
  return filtered.sort((a, b) => a.bar - b.bar);
}

/**
 * Removes any pinned sync point on the given bar number.
 */
export function removeSyncPoint(
  points: readonly StudioSyncPoint[],
  bar: number,
): StudioSyncPoint[] {
  return points.filter((p) => p.bar !== bar);
}

/**
 * Uniformly shifts all sync points by `deltaSec` without collapsing spacing at 0s.
 * If no sync points exist yet, anchors `fallbackBar` at its current nominal span + deltaSec.
 */
export function shiftSyncPoints(
  points: readonly StudioSyncPoint[],
  fallbackBar: number,
  barSpans: readonly BarTrackSpan[],
  deltaSec: number,
): StudioSyncPoint[] {
  const safeDelta = Number.isFinite(deltaSec) ? deltaSec : 0;

  if (points.length === 0) {
    const targetSpan =
      barSpans.find((s) => s.barNumber === fallbackBar) ?? barSpans[0];
    const baseTime = targetSpan ? targetSpan.trackStartSec : 0;
    return [
      {
        bar: targetSpan ? targetSpan.barNumber : fallbackBar,
        timeSec: Math.max(0, roundMs(baseTime + safeDelta)),
      },
    ];
  }

  const minTime = Math.min(...points.map((p) => p.timeSec));
  const effectiveDelta = Math.max(-minTime, safeDelta);

  return points
    .map((p) => ({
      bar: p.bar,
      timeSec: Math.max(0, roundMs(p.timeSec + effectiveDelta)),
    }))
    .sort((a, b) => a.bar - b.bar);
}

/**
 * Solves exact BPM between two bar timestamps using exact tick totals across the span.
 * Returns null if the bars are identical, missing, or have zero/negative time span.
 */
export function computeTwoPointBpm(
  bars: readonly NormalizedTabBar[],
  barA: number,
  timeA: number,
  barB: number,
  timeB: number,
): number | null {
  if (
    !Number.isFinite(timeA) ||
    !Number.isFinite(timeB) ||
    barA === barB ||
    bars.length === 0
  ) {
    return null;
  }

  const idxA = bars.findIndex((b) => b.number === barA);
  const idxB = bars.findIndex((b) => b.number === barB);
  if (idxA < 0 || idxB < 0) return null;

  const lowIdx = Math.min(idxA, idxB);
  const highIdx = Math.max(idxA, idxB);
  const lowTime = idxA < idxB ? timeA : timeB;
  const highTime = idxA < idxB ? timeB : timeA;

  const deltaSec = highTime - lowTime;
  if (!Number.isFinite(deltaSec) || deltaSec <= 0.05) {
    return null;
  }

  let totalTicks = 0;
  for (let i = lowIdx; i < highIdx; i++) {
    totalTicks += bars[i].durationTicks;
  }
  if (totalTicks <= 0) return null;

  const totalBeats = totalTicks / TICKS_PER_QUARTER;
  const bpm = (totalBeats * 60) / deltaSec;
  if (!Number.isFinite(bpm) || bpm < 20 || bpm > 300) {
    return null;
  }

  return Math.round(bpm * 100) / 100;
}

/**
 * Converts sequential downbeat tap timestamps into ordered bar sync points,
 * compensating for audio output/reaction latency (`latencyCompSec`).
 */
export function tapTimesToSyncPoints(
  startBar: number,
  availableBars: readonly number[],
  tapTimesSec: readonly number[],
  latencyCompSec = 0.04,
): StudioSyncPoint[] {
  if (tapTimesSec.length === 0 || availableBars.length === 0) return [];
  const startIdx = availableBars.indexOf(startBar);
  if (startIdx < 0) return [];

  const result: StudioSyncPoint[] = [];
  let lastTime = -1;

  for (let i = 0; i < tapTimesSec.length; i++) {
    const targetBar = availableBars[startIdx + result.length];
    if (targetBar === undefined) break;

    const raw = tapTimesSec[i];
    if (!Number.isFinite(raw)) continue;

    const compensated = Math.max(0, roundMs(raw - latencyCompSec));
    if (lastTime >= 0 && compensated <= lastTime + 0.05) {
      continue;
    }
    lastTime = compensated;
    result.push({ bar: targetBar, timeSec: compensated });
  }

  return result;
}

/**
 * Computes deep zoom cap (down to 1.5s window even on full-length tracks).
 */
export function getSyncMaxZoom(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= MIN_SYNC_WINDOW_SEC) {
    return 1;
  }
  return Math.max(1, Math.min(MAX_SYNC_ZOOM, durationSec / MIN_SYNC_WINDOW_SEC));
}

/**
 * Zooms a waveform viewport around cursorRatio in [0..1], allowing deep zoom for transient inspection.
 */
export function zoomSyncViewport(
  view: TimelineViewport,
  durationSec: number,
  cursorRatio: number,
  factor: number,
): TimelineViewport {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return createFullViewport(0);
  }

  const maxZoom = getSyncMaxZoom(durationSec);
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const curZoom = Number.isFinite(view.zoom) && view.zoom >= 1 ? view.zoom : 1;
  const nextZoom = Math.min(maxZoom, Math.max(1, curZoom * safeFactor));

  if (nextZoom <= 1.001) {
    return createFullViewport(durationSec);
  }

  const clampedRatio = Number.isFinite(cursorRatio)
    ? Math.min(1, Math.max(0, cursorRatio))
    : 0.5;
  const curSpan = Math.max(0.001, view.viewEndSec - view.viewStartSec);
  const anchorSec = view.viewStartSec + clampedRatio * curSpan;

  const nextSpan = Math.min(durationSec, durationSec / nextZoom);
  let nextStart = anchorSec - clampedRatio * nextSpan;
  nextStart = Math.min(Math.max(0, nextStart), Math.max(0, durationSec - nextSpan));
  const nextEnd = Math.min(durationSec, nextStart + nextSpan);

  return {
    zoom: durationSec / Math.max(0.001, nextEnd - nextStart),
    viewStartSec: nextStart,
    viewEndSec: nextEnd,
  };
}

/**
 * Fits viewport around [rangeStartSec, rangeEndSec] with configurable padding.
 */
export function fitViewportToRange(
  durationSec: number,
  rangeStartSec: number,
  rangeEndSec: number,
  padRatio = 0.18,
): TimelineViewport {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return createFullViewport(0);
  }

  const rawStart = Math.max(0, Math.min(rangeStartSec, rangeEndSec));
  const rawEnd = Math.min(durationSec, Math.max(rangeStartSec, rangeEndSec));
  const rawSpan = Math.max(MIN_SYNC_WINDOW_SEC, rawEnd - rawStart);
  const pad = rawSpan * Math.max(0, padRatio);

  let nextStart = Math.max(0, rawStart - pad);
  let nextEnd = Math.min(durationSec, nextStart + rawSpan + pad * 2);
  if (nextEnd - nextStart < MIN_SYNC_WINDOW_SEC) {
    nextStart = Math.max(0, nextEnd - MIN_SYNC_WINDOW_SEC);
    nextEnd = Math.min(durationSec, nextStart + MIN_SYNC_WINDOW_SEC);
  }

  const span = Math.max(0.001, nextEnd - nextStart);
  const zoom = durationSec / span;
  if (zoom <= 1.001) {
    return createFullViewport(durationSec);
  }

  return {
    zoom: Math.min(getSyncMaxZoom(durationSec), zoom),
    viewStartSec: nextStart,
    viewEndSec: nextEnd,
  };
}

function cleanHitShapeName(
  shapeKey: string | undefined,
  shapes?: Record<string, ChordShape>,
): string | undefined {
  if (!shapeKey) return undefined;
  const match = /^([A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|add\d?|\d)*)(?:_.*)?$/.exec(
    shapeKey,
  );
  if (match && match[1]) return match[1];
  return shapes?.[shapeKey]?.name ?? shapeKey.replace(/_/g, ' ');
}

/**
 * Computes exact track timestamps for visible non-rest guitar attacks inside [viewStartSec, viewEndSec]
 * so the Sync canvas can align synthesized hits directly against original audio transients.
 */
export function computeVisibleTabHits(
  bars: readonly NormalizedTabBar[],
  spans: readonly BarTrackSpan[],
  viewStartSec: number,
  viewEndSec: number,
  shapes?: Record<string, ChordShape>,
  tuning: readonly string[] = STANDARD_TUNING,
): VisibleSyncHit[] {
  if (
    bars.length === 0 ||
    spans.length === 0 ||
    !Number.isFinite(viewStartSec) ||
    !Number.isFinite(viewEndSec) ||
    viewEndSec <= viewStartSec
  ) {
    return [];
  }

  const barMap = new Map<number, NormalizedTabBar>();
  for (const b of bars) {
    barMap.set(b.number, b);
  }

  const hits: VisibleSyncHit[] = [];

  for (const span of spans) {
    if (span.trackEndSec < viewStartSec || span.trackStartSec > viewEndSec) {
      continue;
    }
    const bar = barMap.get(span.barNumber);
    if (!bar || bar.durationTicks <= 0 || span.trackDurationSec <= 0) continue;

    for (const ev of bar.events) {
      if (ev.isRest || ev.isPureTieContinuation || ev.notes.length === 0) continue;

      const startSec =
        span.trackStartSec + (ev.startTick / bar.durationTicks) * span.trackDurationSec;
      const endSec =
        span.trackStartSec +
        ((ev.startTick + ev.durationTicks) / bar.durationTicks) * span.trackDurationSec;
      const sustainEndSec =
        span.trackStartSec +
        ((ev.startTick + ev.sustainTicks) / bar.durationTicks) * span.trackDurationSec;

      if (sustainEndSec < viewStartSec || startSec > viewEndSec) continue;

      const isChord = ev.notes.length >= 2;
      const hasBend = ev.notes.some((n) => n.bend !== undefined);
      const hasHarmonic = ev.notes.some((n) => n.harmonic === true);
      const hasVibrato = ev.notes.some((n) => n.vibrato === true);
      const hasAccent = ev.notes.some((n) => n.accent === true);

      let label: string;
      if (isChord) {
        const prefix = ev.stroke === 'down' ? '↓' : ev.stroke === 'up' ? '↑' : '';
        const name =
          cleanHitShapeName(ev.shape, shapes) ??
          (bar.chord && !bar.chord.includes('->') ? bar.chord : undefined) ??
          [...ev.notes]
            .sort((a, b) => a.s - b.s)
            .map((n) => (n.dead ? 'x' : String(n.f)))
            .join('-');
        label = `${prefix}${name}`;
      } else {
        const n = ev.notes[0];
        const rawPitch =
          n.s === 1 && tuning.length >= 6
            ? 'e'
            : (tuning[tuning.length - n.s] ?? '').replace(/-?\d+$/, '') || `s${n.s}`;
        const fretStr = n.dead ? 'x' : n.harmonic ? `◇${n.f}` : String(n.f);
        label = `${rawPitch}:${fretStr}`;
      }

      const baseStrength = isChord
        ? Math.min(1, 0.72 + ev.notes.length * 0.06)
        : 0.6;
      const strength = Math.min(1, baseStrength + (hasAccent ? 0.14 : 0));

      hits.push({
        barNumber: bar.number,
        eventIndex: ev.index,
        beatLabel: ev.beatLabel,
        startSec,
        endSec,
        sustainEndSec,
        label,
        stroke: ev.stroke,
        strength,
        isChord,
        hasBend,
        hasHarmonic,
        hasVibrato,
      });
    }
  }

  return hits;
}
