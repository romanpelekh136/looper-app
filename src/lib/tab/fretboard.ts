import type {
  ChordShape,
  ChordShapeNote,
  NormalizedTabBar,
  NormalizedTabEvent,
} from '../../types/tab';
import { resolveShapeNotes } from './format';

export const SINGLE_INLAY_FRETS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
export const DOUBLE_INLAY_FRETS = new Set([12, 24]);

/**
 * Computes a stable highest fret count across all project bars so the fretboard
 * grid does not shift horizontally when moving between bars during playback.
 */
export function computeFretboardMaxFret(
  bars: readonly NormalizedTabBar[],
  activeBar?: NormalizedTabBar,
  minFrets = 15,
): number {
  let maxUsed = 0;
  const sourceBars = bars.length > 0 ? bars : activeBar ? [activeBar] : [];

  for (const bar of sourceBars) {
    for (const ev of bar.events) {
      if (ev.isRest) continue;
      for (const note of ev.notes) {
        if (!note.dead && note.f > maxUsed) {
          maxUsed = note.f;
        }
      }
    }
  }

  return Math.min(24, Math.max(minFrets, maxUsed + 1));
}

/**
 * Returns the un-struck anchor notes of an event's chord shape so the fretboard
 * can render subtle hollow ghost markers for the full chord grip being held.
 */
export function resolveGhostShapeNotes(
  ev: NormalizedTabEvent | undefined,
  shapes: Record<string, ChordShape>,
  shapeAlternatives?: Record<string, number>,
): ChordShapeNote[] {
  if (!ev || ev.isRest || !ev.shape) return [];

  const altIdx = shapeAlternatives?.[ev.shape] ?? 0;
  const fullShapeNotes = resolveShapeNotes(shapes, ev.shape, undefined, altIdx);
  if (fullShapeNotes.length === 0) return [];

  const struckStrings = new Set(ev.notes.map((n) => n.s));
  return fullShapeNotes.filter((n) => !struckStrings.has(n.s));
}

/**
 * Formats a compact string label (e.g. "1 e", "2 B", "6 E") from the project's tuning.
 */
export function formatOpenStringShort(
  stringNum: number,
  tuning: readonly string[],
): string {
  if (stringNum === 1 && tuning.length >= 6) {
    const rawHigh = tuning[tuning.length - 1] ?? 'E4';
    if (rawHigh.toUpperCase().startsWith('E')) {
      return '1 e';
    }
  }
  const raw = tuning[tuning.length - stringNum] ?? '';
  const stripped = raw.replace(/-?\d+$/, '');
  return stripped ? `${stringNum} ${stripped}` : `${stringNum}`;
}
