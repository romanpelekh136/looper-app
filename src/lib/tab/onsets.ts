export interface DetectOnsetsOptions {
  minPeak?: number;
  ratioThreshold?: number;
  minGapSec?: number;
}

export interface SnapOnsetResult {
  timeSec: number;
  snapped: boolean;
  onsetSec: number | null;
}

/**
 * Detects transient audio onset timestamps from normalized waveform peaks [0..1]
 * over `[startSec, endSec]` using positive spectral/amplitude flux against a local mean.
 */
export function detectWaveformOnsets(
  peaks: readonly number[],
  startSec: number,
  endSec: number,
  options?: DetectOnsetsOptions,
): number[] {
  if (
    peaks.length < 3 ||
    !Number.isFinite(startSec) ||
    !Number.isFinite(endSec) ||
    endSec <= startSec
  ) {
    return [];
  }

  const minPeak = options?.minPeak ?? 0.14;
  const ratioThreshold = options?.ratioThreshold ?? 2.2;
  const minGapSec = options?.minGapSec ?? 0.09;

  const n = peaks.length;
  const flux = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const diff = peaks[i] - peaks[i - 1];
    flux[i] = diff > 0 ? diff : 0;
  }

  const windowRadius = 6;
  const binDurSec = (endSec - startSec) / n;
  const candidates: Array<{ timeSec: number; score: number }> = [];

  for (let i = 1; i < n - 1; i++) {
    if (peaks[i] < minPeak && peaks[i + 1] < minPeak) continue;
    const f = flux[i];
    if (f <= 0) continue;
    if (f < flux[i - 1] || f < flux[i + 1]) continue;

    let sum = 0;
    let count = 0;
    const lo = Math.max(0, i - windowRadius);
    const hi = Math.min(n - 1, i + windowRadius);
    for (let j = lo; j <= hi; j++) {
      sum += flux[j];
      count++;
    }
    const localMean = count > 0 ? sum / count : 0;
    const threshold = Math.max(minPeak * 0.45, localMean * ratioThreshold);

    if (f >= threshold) {
      const timeSec = Math.round((startSec + i * binDurSec) * 1000) / 1000;
      candidates.push({ timeSec, score: f });
    }
  }

  // Greedy peak-picking enforcing minimum gap (preferring stronger transient if close)
  const accepted: Array<{ timeSec: number; score: number }> = [];
  for (const cand of candidates) {
    const prev = accepted[accepted.length - 1];
    if (prev && cand.timeSec - prev.timeSec < minGapSec) {
      if (cand.score > prev.score) {
        accepted[accepted.length - 1] = cand;
      }
    } else {
      accepted.push(cand);
    }
  }

  return accepted.map((c) => c.timeSec);
}

/**
 * Snaps `timeSec` to the nearest detected onset within `maxDeltaSec` (default ±60ms).
 */
export function snapTimeToOnset(
  timeSec: number,
  onsets: readonly number[],
  maxDeltaSec = 0.06,
): SnapOnsetResult {
  if (!Number.isFinite(timeSec) || onsets.length === 0 || maxDeltaSec <= 0) {
    return { timeSec, snapped: false, onsetSec: null };
  }

  let bestOnset: number | null = null;
  let bestDist = maxDeltaSec + 1e-9;

  for (const onset of onsets) {
    const dist = Math.abs(onset - timeSec);
    if (dist <= bestDist) {
      bestDist = dist;
      bestOnset = onset;
    }
  }

  if (bestOnset === null) {
    return { timeSec, snapped: false, onsetSec: null };
  }

  return {
    timeSec: Math.round(bestOnset * 1000) / 1000,
    snapped: true,
    onsetSec: bestOnset,
  };
}
