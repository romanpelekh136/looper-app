import type { StudioState, TabFileSummary } from '../../types/tab';

/**
 * Toggles a bar number inside `selected` while preserving the canonical order
 * of `availableBars` and guaranteeing at least one bar remains selected.
 */
export function toggleBarInSelection(
  selected: readonly number[],
  barNumber: number,
  availableBars: readonly number[],
): number[] {
  if (!availableBars.includes(barNumber)) {
    return availableBars.filter((b) => selected.includes(b));
  }

  const next = new Set(selected.filter((b) => availableBars.includes(b)));
  if (next.has(barNumber)) {
    if (next.size <= 1) {
      return availableBars.filter((b) => next.has(b));
    }
    next.delete(barNumber);
  } else {
    next.add(barNumber);
  }

  return availableBars.filter((b) => next.has(b));
}

/**
 * Selects an inclusive range of bars between `fromBar` and `toBar` in either direction.
 */
export function selectBarRange(
  fromBar: number,
  toBar: number,
  availableBars: readonly number[],
): number[] {
  const lo = Math.min(fromBar, toBar);
  const hi = Math.max(fromBar, toBar);
  const ranged = availableBars.filter((b) => b >= lo && b <= hi);
  if (ranged.length > 0) return ranged;
  return availableBars.length > 0 ? [availableBars[0]] : [];
}

/**
 * Formats a compact human-readable summary of selected bars (e.g. "All (1-81)", "53-59", "53-54, 57").
 */
export function formatBarSelectionSummary(
  selected: readonly number[],
  availableBars: readonly number[],
): string {
  const ordered = availableBars.filter((b) => selected.includes(b));
  if (ordered.length === 0) return 'None';

  if (ordered.length === availableBars.length && availableBars.length > 1) {
    return `All (${ordered[0]}-${ordered[ordered.length - 1]})`;
  }

  const parts: string[] = [];
  let rangeStart = ordered[0];
  let rangeEnd = ordered[0];

  for (let i = 1; i < ordered.length; i++) {
    const b = ordered[i];
    if (b === rangeEnd + 1) {
      rangeEnd = b;
    } else {
      parts.push(rangeStart === rangeEnd ? `${rangeStart}` : `${rangeStart}-${rangeEnd}`);
      rangeStart = b;
      rangeEnd = b;
    }
  }
  parts.push(rangeStart === rangeEnd ? `${rangeStart}` : `${rangeStart}-${rangeEnd}`);

  return parts.join(', ');
}

/**
 * Filters tab file summaries by title, artist, track name, or filename.
 */
export function filterTabSummaries(
  items: readonly TabFileSummary[],
  query: string,
): TabFileSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];

  return items.filter((item) => {
    const haystack = [
      item.title ?? '',
      item.artist ?? '',
      item.trackName ?? '',
      item.fileName,
      item.id,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

/**
 * Creates a clean default sidecar StudioState for a tab ID.
 */
export function createDefaultStudioState(tabId: string): StudioState {
  return {
    schemaVersion: 1,
    tabId,
    syncPoints: [],
    customGroups: [],
  };
}
