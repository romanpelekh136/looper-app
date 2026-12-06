import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { AudioWaveform } from 'lucide-react';
import { computeVisibleTabHits, fitViewportToRange } from '../../../lib/tab/sync';
import { computeBarTrackSpans } from '../../../lib/tab/timeline';
import { resampleWaveformViewport } from '../../../lib/waveform';
import type {
  AudioOverviewData,
  NormalizedTabBar,
  StudioSyncPoint,
} from '../../../types/tab';

export interface MiniWaveformStripProps {
  overview: AudioOverviewData | null;
  bars: NormalizedTabBar[];
  selectedBars: number[];
  syncPoints: StudioSyncPoint[];
  bpmOverride?: number;
  isPlaying: boolean;
  playheadTrackTimeRef: MutableRefObject<number | null>;
  onOpenSync: () => void;
}

const MINI_H = 44;

export function MiniWaveformStrip({
  overview,
  bars,
  selectedBars,
  syncPoints,
  bpmOverride,
  isPlaying,
  playheadTrackTimeRef,
  onOpenSync,
}: MiniWaveformStripProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [widthPx, setWidthPx] = useState(640);

  const spans = useMemo(
    () => computeBarTrackSpans(bars, syncPoints, bpmOverride),
    [bars, syncPoints, bpmOverride],
  );
  const selectedSet = useMemo(() => new Set(selectedBars), [selectedBars]);

  const viewport = useMemo(() => {
    if (!overview || overview.durationSec <= 0) {
      return { viewStartSec: 0, viewEndSec: 0 };
    }
    const sel = spans.filter((s) => selectedSet.has(s.barNumber));
    const minS = sel.length > 0 ? Math.min(...sel.map((s) => s.trackStartSec)) : 0;
    const maxS =
      sel.length > 0
        ? Math.max(...sel.map((s) => s.trackEndSec))
        : Math.min(overview.durationSec, 15);
    const vp = fitViewportToRange(overview.durationSec, minS, maxS, 0.08);
    return { viewStartSec: vp.viewStartSec, viewEndSec: vp.viewEndSec };
  }, [overview, spans, selectedSet]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 10) {
          setWidthPx(Math.round(entry.contentRect.width));
        }
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const drawStrip = useCallback(
    (playheadSec: number | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = Math.max(100, widthPx);
      const h = MINI_H;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      if (!overview || overview.durationSec <= 0 || viewport.viewEndSec <= viewport.viewStartSec) {
        return;
      }

      const vStart = viewport.viewStartSec;
      const vEnd = viewport.viewEndSec;
      const vSpan = vEnd - vStart;
      const colCount = Math.max(1, Math.min(1000, w));
      const { peaks, rms } = resampleWaveformViewport(
        overview.peaks,
        overview.rms,
        vStart / overview.durationSec,
        vEnd / overview.durationSec,
        colCount,
      );

      const midY = h * 0.54;
      const halfH = h * 0.4;
      const colW = w / colCount;

      ctx.fillStyle = 'rgba(36, 75, 138, 0.36)';
      for (let i = 0; i < colCount; i++) {
        const ph = Math.max(0.75, peaks[i] * halfH);
        ctx.fillRect(i * colW, midY - ph, Math.max(1, colW - 0.2), ph * 2);
      }

      ctx.fillStyle = 'rgba(10, 36, 106, 0.78)';
      for (let i = 0; i < colCount; i++) {
        const rh = Math.max(0.5, rms[i] * halfH);
        ctx.fillRect(i * colW, midY - rh, Math.max(1, colW - 0.2), rh * 2);
      }

      ctx.font = 'bold 9px Cascadia Mono, Consolas, monospace';
      let lastX = -40;
      for (const s of spans) {
        if (s.trackEndSec < vStart || s.trackStartSec > vEnd) continue;
        const x = ((s.trackStartSec - vStart) / vSpan) * w;
        if (x >= 0 && x <= w) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
          ctx.fillRect(Math.round(x), 0, 1, h);
          if (x - lastX >= 22) {
            ctx.fillStyle = '#0a246a';
            ctx.fillText(String(s.barNumber), x + 3, 10);
            lastX = x;
          }
        }
      }

      const selSpans = spans.filter((s) => selectedSet.has(s.barNumber));
      const miniBars = selSpans
        .map((s) => bars.find((b) => b.number === s.barNumber))
        .filter((b): b is NormalizedTabBar => Boolean(b));
      const hits = computeVisibleTabHits(miniBars, selSpans, vStart, vEnd);

      ctx.fillStyle = 'rgba(217, 119, 6, 0.72)';
      for (const hit of hits) {
        if (hit.startSec < vStart || hit.startSec > vEnd) continue;
        const hx = ((hit.startSec - vStart) / vSpan) * w;
        const th = hit.isChord ? 8 : 5;
        ctx.fillRect(Math.round(hx), h - th, 1.5, th);
      }

      if (playheadSec !== null && playheadSec >= vStart && playheadSec <= vEnd) {
        const px = ((playheadSec - vStart) / vSpan) * w;
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, h);
        ctx.stroke();
      }
    },
    [widthPx, overview, viewport, spans],
  );

  useEffect(() => {
    drawStrip(playheadTrackTimeRef.current);
  }, [drawStrip, playheadTrackTimeRef]);

  useEffect(() => {
    if (!isPlaying) {
      drawStrip(null);
      return;
    }
    let rafId = 0;
    const loop = () => {
      drawStrip(playheadTrackTimeRef.current);
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, drawStrip, playheadTrackTimeRef]);

  if (!overview || overview.durationSec <= 0) {
    return null;
  }

  return (
    <div className="tab-panel mini-wave-strip">
      <div ref={wrapRef} className="mini-wave-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="mini-wave-canvas"
          style={{ height: `${MINI_H}px` }}
          onClick={onOpenSync}
          title="Click to adjust alignment in Sync Track mode"
        />
      </div>
      <button
        type="button"
        className="micro-btn"
        onClick={onOpenSync}
        title="Open interactive Sync Track waveform editor"
      >
        <AudioWaveform size={11} />
        <span>Sync Audio</span>
      </button>
    </div>
  );
}
