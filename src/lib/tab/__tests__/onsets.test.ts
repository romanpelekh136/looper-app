import { describe, expect, it } from 'vitest';
import { detectWaveformOnsets, snapTimeToOnset } from '../onsets';

describe('waveform onset detection and snapping', () => {
  it('returns empty array for silence or tiny inputs', () => {
    const silence = new Array<number>(200).fill(0.02);
    expect(detectWaveformOnsets(silence, 0, 10)).toEqual([]);
    expect(detectWaveformOnsets([0.5, 0.8], 0, 1)).toEqual([]);
  });

  it('detects sharp drum/guitar impulses and merges double spikes within minGapSec', () => {
    const peaks = new Array<number>(200).fill(0.05);
    // 200 bins over 10s = 0.05s/bin
    peaks[40] = 0.85; // ~2.00s
    peaks[41] = 0.92; // spike 50ms later, should keep stronger or dedupe
    peaks[100] = 0.78; // ~5.00s

    const onsets = detectWaveformOnsets(peaks, 0, 10);
    expect(onsets).toHaveLength(2);
    expect(Math.abs(onsets[0] - 2.0)).toBeLessThanOrEqual(0.06);
    expect(Math.abs(onsets[1] - 5.0)).toBeLessThanOrEqual(0.06);
  });

  it('snaps timestamps within ±60ms and ignores distant timestamps', () => {
    const onsets = [2.04, 5.0];
    expect(snapTimeToOnset(2.01, onsets, 0.06)).toEqual({
      timeSec: 2.04,
      snapped: true,
      onsetSec: 2.04,
    });

    expect(snapTimeToOnset(3.5, onsets, 0.06)).toEqual({
      timeSec: 3.5,
      snapped: false,
      onsetSec: null,
    });
  });
});
