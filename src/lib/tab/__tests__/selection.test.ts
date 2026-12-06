import { describe, expect, it } from 'vitest';
import type { TabFileSummary } from '../../../types/tab';
import {
  createDefaultStudioState,
  filterTabSummaries,
  formatBarSelectionSummary,
  selectBarRange,
  toggleBarInSelection,
} from '../selection';

describe('tab bar selection helpers', () => {
  const available = [53, 54, 55, 56, 57, 58, 59];

  it('toggles bars in canonical order and prevents an empty selection', () => {
    expect(toggleBarInSelection([53, 55], 54, available)).toEqual([53, 54, 55]);
    expect(toggleBarInSelection([53, 54], 53, available)).toEqual([54]);
    // Keeps at least 1 bar selected
    expect(toggleBarInSelection([54], 54, available)).toEqual([54]);
    // Ignores unknown bar numbers
    expect(toggleBarInSelection([53], 99, available)).toEqual([53]);
  });

  it('selects inclusive ranges in forward or reverse direction', () => {
    expect(selectBarRange(54, 57, available)).toEqual([54, 55, 56, 57]);
    expect(selectBarRange(58, 55, available)).toEqual([55, 56, 57, 58]);
    expect(selectBarRange(1, 10, available)).toEqual([53]);
  });

  it('formats contiguous and non-contiguous bar selection summaries cleanly', () => {
    expect(formatBarSelectionSummary(available, available)).toBe('All (53-59)');
    expect(formatBarSelectionSummary([54, 55, 56], available)).toBe('54-56');
    expect(formatBarSelectionSummary([53, 54, 57, 59], available)).toBe('53-54, 57, 59');
    expect(formatBarSelectionSummary([], available)).toBe('None');
  });
});

describe('filterTabSummaries and createDefaultStudioState', () => {
  const items: TabFileSummary[] = [
    {
      id: 'the-cure-1015-saturday-night',
      fileName: 'the-cure-1015-saturday-night.tab.json',
      filePath: 'C:/tabs/the-cure-1015-saturday-night.tab.json',
      title: '10:15 Saturday Night',
      artist: 'The Cure',
      trackName: 'Full Guitar',
      barCount: 81,
      tempo: 88,
      hasStudioState: false,
      modifiedMs: 100,
    },
    {
      id: 'joy-division-disorder',
      fileName: 'joy-division-disorder.tab.json',
      filePath: 'C:/tabs/joy-division-disorder.tab.json',
      title: 'Disorder',
      artist: 'Joy Division',
      trackName: 'Lead',
      barCount: 64,
      tempo: 162,
      hasStudioState: true,
      modifiedMs: 200,
    },
  ];

  it('filters summaries by title, artist, track name, or filename', () => {
    expect(filterTabSummaries(items, '')).toHaveLength(2);
    expect(filterTabSummaries(items, 'cure')).toHaveLength(1);
    expect(filterTabSummaries(items, 'disorder.tab')).toHaveLength(1);
    expect(filterTabSummaries(items, 'full guitar')).toHaveLength(1);
    expect(filterTabSummaries(items, 'metallica')).toHaveLength(0);
  });

  it('creates a clean default StudioState', () => {
    expect(createDefaultStudioState('demo-song')).toEqual({
      schemaVersion: 1,
      tabId: 'demo-song',
      syncPoints: [],
      customGroups: [],
    });
  });
});
