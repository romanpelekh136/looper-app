import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { snapTimeToOnset } from '../../../lib/tab/onsets';
import {
  fitViewportToRange,
  removeSyncPoint,
  shiftSyncPoints,
  upsertSyncPoint,
  zoomSyncViewport,
} from '../../../lib/tab/sync';
import { computeBarTrackSpans, type BarTrackSpan } from '../../../lib/tab/timeline';
import {
  createFullViewport,
  panViewport,
  type TimelineViewport,
} from '../../../lib/timelineZoom';
import { resampleWaveformViewport } from '../../../lib/waveform';
import type {
  AudioOverviewData,
  NormalizedTabBar,
  StudioSyncPoint,
  WaveformWindowData,
} from '../../../types/tab';

export interface SyncWaveformProps {
  overview: AudioOverviewData | null;
  windowData: WaveformWindowData | null;
  isLoadingOverview: boolean;
  isLoadingWindow: boolean;
  bars: NormalizedTabBar[];
  selectedBars: number[];
  activeBarNumber: number | null;
  syncPoints: StudioSyncPoint[];
  bpmOverride?: number;
  snapEnabled: boolean;
  onsets: number[];
  playheadTrackTimeRef: MutableRefObject<number | null>;
  previewCursorSec: number;
  isPlayingAny: boolean;
  viewport: TimelineViewport;
  onViewportChange: (next: TimelineViewport) => void;
  onChangeSyncPoints: (next: StudioSyncPoint[]) => void;
  onSelectPreviewCursor: (sec: number) => void;
  onSelectBar: (barNumber: number) => void;
}

interface BarFlagHitbox {
  barNumber: number;
  x: number;
  w: number;
  isPinned: boolean;
}

type DragState =
  | {
      kind: 'flag';
      pointerId: number;
      barNumber: number;
      startClientX: number;
      moved: boolean;
      widthPx: number;
      viewSnapshot: TimelineViewport;
    }
  | {
      kind: 'grid';
      pointerId: number;
      startClientX: number;
      moved: boolean;
      widthPx: number;
      viewSnapshot: TimelineViewport;
      pointsSnapshot: StudioSyncPoint[];
      spansSnapshot: BarTrackSpan[];
      fallbackBar: number;
      anchorBaseTime: number;
    }
  | {
      kind: 'pan';
      pointerId: number;
      startClientX: number;
      widthPx: number;
      viewSnapshot: TimelineViewport;
    }
  | {
      kind: 'minimap';
      pointerId: number;
    };

const TOP_LANE_H = 24;
const BOTTOM_RULER_H = 20;
const MAIN_HEIGHT_PX = 200;
const MINIMAP_HEIGHT_PX = 34;

function formatRulerTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

export function SyncWaveform({
  overview,
  windowData,
  isLoadingOverview,
  isLoadingWindow,
  bars,
  selectedBars,
  activeBarNumber,
  syncPoints,
  bpmOverride,
  snapEnabled,
  onsets,
  playheadTrackTimeRef,
  previewCursorSec,
  isPlayingAny,
  viewport,
  onViewportChange,
  onChangeSyncPoints,
  onSelectPreviewCursor,
  onSelectBar,
}: SyncWaveformProps) {
  const mainWrapRef = useRef<HTMLDivElement>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement>(null);
  const miniCanvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const flagHitboxesRef = useRef<BarFlagHitbox[]>([]);

  const [widthPx, setWidthPx] = useState(680);
  const [dragTooltip, setDragTooltip] = useState<string | null>(null);

  const durationSec = overview?.durationSec ?? 0;
  const spans = useMemo(
    () => computeBarTrackSpans(bars, syncPoints, bpmOverride),
    [bars, syncPoints, bpmOverride],
  );
  const pinnedMap = useMemo(() => {
    const m = new Map<number, number>();
    for (const sp of syncPoints) m.set(sp.bar, sp.timeSec);
    return m;
  }, [syncPoints]);
  const selectedSet = useMemo(() => new Set(selectedBars), [selectedBars]);

  // Observe container width for crisp canvas rendering
  useEffect(() => {
    const el = mainWrapRef.current;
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

  const drawMinimap = useCallback(() => {
    const canvas = miniCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = Math.max(100, widthPx);
    const h = MINIMAP_HEIGHT_PX;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    if (!overview || durationSec <= 0) {
      ctx.fillStyle = '#707070';
      ctx.font = '11px Tahoma, sans-serif';
      ctx.fillText(
        isLoadingOverview ? 'Analyzing audio overview...' : 'No audio waveform loaded',
        8,
        21,
      );
      return;
    }

    // Selected cycle range highlight
    const selectedSpans = spans.filter((s) => selectedSet.has(s.barNumber));
    if (selectedSpans.length > 0) {
      const sMin = Math.min(...selectedSpans.map((s) => s.trackStartSec));
      const sMax = Math.max(...selectedSpans.map((s) => s.trackEndSec));
      const x0 = Math.max(0, (sMin / durationSec) * w);
      const x1 = Math.min(w, (sMax / durationSec) * w);
      ctx.fillStyle = 'rgba(217, 119, 6, 0.18)';
      ctx.fillRect(x0, 0, Math.max(2, x1 - x0), h);
    }

    // Waveform peaks
    const colCount = Math.max(1, Math.min(800, w));
    const { peaks } = resampleWaveformViewport(
      overview.peaks,
      overview.rms,
      0,
      1,
      colCount,
    );
    const midY = h * 0.5;
    const colW = w / colCount;
    ctx.fillStyle = 'rgba(65, 92, 130, 0.72)';
    for (let i = 0; i < colCount; i++) {
      const ph = Math.max(0.75, peaks[i] * (h * 0.42));
      ctx.fillRect(i * colW, midY - ph, Math.max(1, colW - 0.2), ph * 2);
    }

    // Sync point markers
    ctx.fillStyle = '#b45309';
    for (const sp of syncPoints) {
      const sx = (sp.timeSec / durationSec) * w;
      ctx.fillRect(sx - 1, 0, 2, h);
    }

    // Viewport lens box
    const vx0 = Math.max(0, (viewport.viewStartSec / durationSec) * w);
    const vx1 = Math.min(w, (viewport.viewEndSec / durationSec) * w);
    ctx.fillStyle = 'rgba(10, 36, 106, 0.14)';
    ctx.fillRect(vx0, 0, Math.max(4, vx1 - vx0), h);
    ctx.strokeStyle = '#0a246a';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx0 + 0.5, 0.5, Math.max(4, vx1 - vx0 - 1), h - 1);
  }, [overview, durationSec, widthPx, isLoadingOverview, spans, selectedSet, syncPoints, viewport]);

  const drawMainCanvas = useCallback(
    (livePlayheadSec: number | null) => {
      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = Math.max(120, widthPx);
      const h = MAIN_HEIGHT_PX;
      const waveTop = TOP_LANE_H;
      const waveBottom = h - BOTTOM_RULER_H;
      const waveH = waveBottom - waveTop;
      const midY = waveTop + waveH * 0.5;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Background zones
      ctx.fillStyle = '#eceae4';
      ctx.fillRect(0, 0, w, TOP_LANE_H);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, waveTop, w, waveH);
      ctx.fillStyle = '#e8e6df';
      ctx.fillRect(0, waveBottom, w, BOTTOM_RULER_H);

      const vStart = viewport.viewStartSec;
      const vEnd = viewport.viewEndSec;
      const vSpan = vEnd - vStart;

      if (!overview || durationSec <= 0 || vSpan <= 0) {
        ctx.fillStyle = '#555555';
        ctx.font = '12px Tahoma, sans-serif';
        ctx.fillText(
          isLoadingOverview
            ? 'Extracting audio waveform via ffmpeg...'
            : 'Select a cached Library song or Local MP3/WAV/FLAC file above to visualize peaks.',
          14,
          midY + 4,
        );
        flagHitboxesRef.current = [];
        return;
      }

      const secToX = (sec: number) => ((sec - vStart) / vSpan) * w;

      // Highlight selected cycle bars inside waveform body
      for (const s of spans) {
        if (!selectedSet.has(s.barNumber)) continue;
        if (s.trackEndSec < vStart || s.trackStartSec > vEnd) continue;
        const x0 = Math.max(0, secToX(s.trackStartSec));
        const x1 = Math.min(w, secToX(s.trackEndSec));
        ctx.fillStyle =
          s.barNumber === activeBarNumber
            ? 'rgba(10, 36, 106, 0.12)'
            : 'rgba(59, 130, 246, 0.08)';
        ctx.fillRect(x0, waveTop, Math.max(1, x1 - x0), waveH);
      }

      // Centerline
      ctx.fillStyle = '#d4d0c8';
      ctx.fillRect(0, Math.round(midY), w, 1);

      // Draw waveform peaks (prefer hi-res windowData if it covers viewport)
      const colCount = Math.max(1, Math.min(1600, w));
      let sampled: { peaks: number[]; rms: number[] };

      const hasHiResWindow =
        windowData &&
        windowData.peaks.length > 0 &&
        windowData.endSec > windowData.startSec &&
        vStart >= windowData.startSec - 0.15 &&
        vEnd <= windowData.endSec + 0.15;

      if (hasHiResWindow && windowData) {
        const wSpan = windowData.endSec - windowData.startSec;
        const sr = Math.max(0, Math.min(1, (vStart - windowData.startSec) / wSpan));
        const er = Math.max(0, Math.min(1, (vEnd - windowData.startSec) / wSpan));
        sampled = resampleWaveformViewport(
          windowData.peaks,
          windowData.rms,
          sr,
          er,
          colCount,
        );
      } else {
        sampled = resampleWaveformViewport(
          overview.peaks,
          overview.rms,
          vStart / durationSec,
          vEnd / durationSec,
          colCount,
        );
      }

      const colW = w / colCount;
      const barW = colW > 1.8 ? colW - 0.3 : Math.max(1, colW);
      const halfH = waveH * 0.44;

      ctx.fillStyle = 'rgba(36, 75, 138, 0.44)';
      for (let i = 0; i < colCount; i++) {
        const ph = Math.max(0.75, sampled.peaks[i] * halfH);
        ctx.fillRect(i * colW, midY - ph, barW, ph * 2);
      }

      ctx.fillStyle = 'rgba(10, 36, 106, 0.85)';
      for (let i = 0; i < colCount; i++) {
        const rh = Math.max(0.5, sampled.rms[i] * halfH);
        ctx.fillRect(i * colW, midY - rh, barW, rh * 2);
      }

      // Draw detected onset ticks along bottom of waveform body
      if (snapEnabled && onsets.length > 0) {
        ctx.fillStyle = 'rgba(217, 119, 6, 0.72)';
        for (const t of onsets) {
          if (t < vStart || t > vEnd) continue;
          const ox = secToX(t);
          ctx.fillRect(Math.round(ox), waveBottom - 7, 1.5, 7);
        }
      }

      // Draw bar vertical dividers & top flag hitboxes
      const nextHitboxes: BarFlagHitbox[] = [];
      let lastLabelX = -100;
      ctx.font = 'bold 10px Cascadia Mono, Consolas, monospace';

      for (const s of spans) {
        if (s.trackEndSec < vStart || s.trackStartSec > vEnd) continue;
        const x = secToX(s.trackStartSec);
        const barPxW = Math.max(1, secToX(s.trackEndSec) - x);
        const isPinned = pinnedMap.has(s.barNumber);
        const isActive = s.barNumber === activeBarNumber;

        // Beat grid lines if bar is wide enough
        if (barPxW >= 68) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          for (let b = 1; b < 4; b++) {
            const bx = x + (barPxW * b) / 4;
            if (bx >= 0 && bx <= w) {
              ctx.beginPath();
              ctx.moveTo(Math.round(bx) + 0.5, waveTop);
              ctx.lineTo(Math.round(bx) + 0.5, waveBottom);
              ctx.stroke();
            }
          }
          ctx.setLineDash([]);
        }

        if (x >= -2 && x <= w + 2) {
          ctx.strokeStyle = isPinned
            ? '#b45309'
            : isActive
              ? '#0a246a'
              : 'rgba(15, 23, 42, 0.32)';
          ctx.lineWidth = isPinned ? 1.75 : 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(x) + 0.5, TOP_LANE_H);
          ctx.lineTo(Math.round(x) + 0.5, waveBottom);
          ctx.stroke();

          if (isPinned || x - lastLabelX >= 24) {
            const label = isPinned ? `${s.barNumber}*` : String(s.barNumber);
            const flagW = Math.max(22, label.length * 7 + 8);
            const flagX = Math.max(0, Math.min(w - flagW, x - 2));

            ctx.fillStyle = isPinned
              ? '#b45309'
              : isActive
                ? '#0a246a'
                : '#d4d0c8';
            ctx.fillRect(flagX, 3, flagW, TOP_LANE_H - 6);
            ctx.strokeStyle = isPinned || isActive ? '#041133' : '#808080';
            ctx.lineWidth = 1;
            ctx.strokeRect(flagX + 0.5, 3.5, flagW - 1, TOP_LANE_H - 7);

            ctx.fillStyle = isPinned || isActive ? '#ffffff' : '#000000';
            ctx.fillText(label, flagX + 4, 15);

            nextHitboxes.push({
              barNumber: s.barNumber,
              x: flagX,
              w: flagW,
              isPinned,
            });
            lastLabelX = flagX + flagW;
          }
        }
      }
      flagHitboxesRef.current = nextHitboxes;

      // Lane borders
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, TOP_LANE_H - 1, w, 1);
      ctx.fillRect(0, waveBottom, w, 1);

      // Bottom time ruler ticks
      const tickTarget = Math.max(3, Math.floor(w / 95));
      const rawStep = vSpan / tickTarget;
      const niceSteps = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];
      const stepSec =
        niceSteps.find((st) => st >= rawStep) ?? Math.ceil(rawStep / 30) * 30;
      const firstTick = Math.ceil(vStart / stepSec) * stepSec;
      ctx.font = '10px Cascadia Mono, Consolas, monospace';
      ctx.fillStyle = '#303030';

      for (let t = firstTick; t <= vEnd + 1e-6; t += stepSec) {
        const tx = secToX(t);
        ctx.fillStyle = '#808080';
        ctx.fillRect(Math.round(tx), waveBottom, 1, 5);
        ctx.fillStyle = '#303030';
        if (tx < w - 34) {
          ctx.fillText(formatRulerTime(t), tx + 3, h - 5);
        }
      }

      // Preview cursor (static reference line for Play Raw Track / Mark Bar)
      if (previewCursorSec >= vStart && previewCursorSec <= vEnd) {
        const cx = secToX(previewCursorSec);
        ctx.strokeStyle = '#0f766e';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, TOP_LANE_H);
        ctx.lineTo(cx, waveBottom);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Live playback cursor
      if (
        livePlayheadSec !== null &&
        livePlayheadSec >= vStart &&
        livePlayheadSec <= vEnd
      ) {
        const px = secToX(livePlayheadSec);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, waveBottom);
        ctx.stroke();
      }
    },
    [
      widthPx,
      viewport,
      overview,
      windowData,
      durationSec,
      isLoadingOverview,
      spans,
      selectedSet,
      activeBarNumber,
      pinnedMap,
      snapEnabled,
      onsets,
      previewCursorSec,
    ],
  );

  // Redraw minimap and static canvas on prop updates
  useEffect(() => {
    drawMinimap();
  }, [drawMinimap]);

  useEffect(() => {
    drawMainCanvas(playheadTrackTimeRef.current);
  }, [drawMainCanvas, playheadTrackTimeRef]);

  // Animate 60 FPS playhead while playing raw preview or tab overlay
  useEffect(() => {
    if (!isPlayingAny) {
      drawMainCanvas(null);
      return;
    }
    let rafId = 0;
    const loop = () => {
      drawMainCanvas(playheadTrackTimeRef.current);
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlayingAny, drawMainCanvas, playheadTrackTimeRef]);

  const handleWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    if (!overview || durationSec <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
      onViewportChange(zoomSyncViewport(viewport, durationSec, ratio, factor));
      return;
    }

    if (viewport.zoom > 1.001) {
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const panSec = ((delta / Math.max(1, rect.width)) * (viewport.viewEndSec - viewport.viewStartSec)) * 0.8;
      onViewportChange(panViewport(viewport, durationSec, panSec));
    }
  };

  const handleMainPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!overview || durationSec <= 0) return;
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const w = Math.max(1, rect.width);

    // Right-click on flag removes pin
    if (e.button === 2) {
      if (y <= TOP_LANE_H) {
        const hit = flagHitboxesRef.current.find((hb) => x >= hb.x && x <= hb.x + hb.w);
        if (hit && hit.isPinned) {
          onChangeSyncPoints(removeSyncPoint(syncPoints, hit.barNumber));
        }
      }
      return;
    }

    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      dragRef.current = {
        kind: 'pan',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        widthPx: w,
        viewSnapshot: viewport,
      };
      return;
    }

    if (e.button !== 0) return;

    // 1) Top lane: drag individual bar warp flag
    if (y <= TOP_LANE_H) {
      const hit = flagHitboxesRef.current.find((hb) => x >= hb.x && x <= hb.x + hb.w);
      if (hit) {
        onSelectBar(hit.barNumber);
        canvas.setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: 'flag',
          pointerId: e.pointerId,
          barNumber: hit.barNumber,
          startClientX: e.clientX,
          moved: false,
          widthPx: w,
          viewSnapshot: viewport,
        };
        return;
      }
    }

    // 2) Bottom ruler: set preview cursor
    if (y >= MAIN_HEIGHT_PX - BOTTOM_RULER_H) {
      const clickSec =
        viewport.viewStartSec + (x / w) * (viewport.viewEndSec - viewport.viewStartSec);
      onSelectPreviewCursor(Math.max(0, Math.min(durationSec, Math.round(clickSec * 100) / 100)));
      return;
    }

    // 3) Waveform body: drag whole bar grid horizontally
    const fallbackBar =
      syncPoints[0]?.bar ?? activeBarNumber ?? selectedBars[0] ?? bars[0]?.number ?? 1;
    const fallbackSpan = spans.find((s) => s.barNumber === fallbackBar) ?? spans[0];
    canvas.setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: 'grid',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      moved: false,
      widthPx: w,
      viewSnapshot: viewport,
      pointsSnapshot: syncPoints,
      spansSnapshot: spans,
      fallbackBar,
      anchorBaseTime:
        syncPoints.find((p) => p.bar === fallbackBar)?.timeSec ??
        fallbackSpan?.trackStartSec ??
        0,
    };
  };

  const handleMainPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.kind === 'minimap' || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startClientX;
    const spanSec = drag.viewSnapshot.viewEndSec - drag.viewSnapshot.viewStartSec;
    const deltaSec = (dx / Math.max(1, drag.widthPx)) * spanSec;

    if (drag.kind === 'pan') {
      onViewportChange(panViewport(drag.viewSnapshot, durationSec, -deltaSec));
      return;
    }

    if (Math.abs(dx) > 2) {
      drag.moved = true;
    }

    if (drag.kind === 'flag') {
      const rect = e.currentTarget.getBoundingClientRect();
      const xRatio = Math.max(
        0,
        Math.min(1, (e.clientX - rect.left) / Math.max(1, drag.widthPx)),
      );
      const rawSec = drag.viewSnapshot.viewStartSec + xRatio * spanSec;
      const shouldSnap = snapEnabled && !e.altKey;
      const snapped = shouldSnap ? snapTimeToOnset(rawSec, onsets, 0.06) : null;
      const finalSec = Math.max(0, Math.min(durationSec, snapped ? snapped.timeSec : rawSec));
      onChangeSyncPoints(upsertSyncPoint(syncPoints, drag.barNumber, finalSec));
      setDragTooltip(
        `Pin Bar ${drag.barNumber}: ${formatRulerTime(finalSec)}${snapped?.snapped ? ' [SNAP]' : ''}`,
      );
      return;
    }

    if (drag.kind === 'grid' && drag.moved) {
      const shouldSnap = snapEnabled && !e.altKey;
      let effectiveDelta = deltaSec;
      let didSnap = false;
      if (shouldSnap && onsets.length > 0) {
        const candidateAnchor = Math.max(0, drag.anchorBaseTime + deltaSec);
        const snapRes = snapTimeToOnset(candidateAnchor, onsets, 0.06);
        if (snapRes.snapped) {
          effectiveDelta = snapRes.timeSec - drag.anchorBaseTime;
          didSnap = true;
        }
      }

      const nextPoints = shiftSyncPoints(
        drag.pointsSnapshot,
        drag.fallbackBar,
        drag.spansSnapshot,
        effectiveDelta,
      );
      onChangeSyncPoints(nextPoints);
      const shownAnchor = nextPoints.find((p) => p.bar === drag.fallbackBar)?.timeSec ?? nextPoints[0]?.timeSec ?? 0;
      setDragTooltip(
        `Grid Anchor Bar ${drag.fallbackBar}: ${formatRulerTime(shownAnchor)}${didSnap ? ' [SNAP]' : ''}`,
      );
    }
  };

  const handleMainPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.kind === 'minimap' || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag.kind === 'grid' && !drag.moved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const clickSec = viewport.viewStartSec + ratio * (viewport.viewEndSec - viewport.viewStartSec);
      onSelectPreviewCursor(Math.max(0, Math.min(durationSec, Math.round(clickSec * 100) / 100)));
    }
    dragRef.current = null;
    setDragTooltip(null);
  };

  const panMinimapToClientX = (clientX: number, rect: DOMRect) => {
    if (durationSec <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const targetSec = ratio * durationSec;
    const curSpan = Math.max(1.5, viewport.viewEndSec - viewport.viewStartSec);
    const nextStart = Math.max(0, Math.min(durationSec - curSpan, targetSec - curSpan * 0.5));
    onViewportChange({
      zoom: durationSec / Math.max(0.001, curSpan),
      viewStartSec: nextStart,
      viewEndSec: Math.min(durationSec, nextStart + curSpan),
    });
  };

  const fitSelectedCycle = () => {
    if (durationSec <= 0) return;
    const selectedSpans = spans.filter((s) => selectedSet.has(s.barNumber));
    const minS =
      selectedSpans.length > 0
        ? Math.min(...selectedSpans.map((s) => s.trackStartSec))
        : 0;
    const maxS =
      selectedSpans.length > 0
        ? Math.max(...selectedSpans.map((s) => s.trackEndSec))
        : Math.min(durationSec, 15);
    onViewportChange(fitViewportToRange(durationSec, minS, maxS, 0.18));
  };

  const windowSpanSec = Math.max(0, viewport.viewEndSec - viewport.viewStartSec);

  return (
    <div className="sync-waveform-shell">
      <div className="sync-zoom-toolbar">
        <div className="tab-transport-group">
          <button
            type="button"
            className="micro-btn"
            disabled={durationSec <= 0}
            onClick={() =>
              onViewportChange(zoomSyncViewport(viewport, durationSec, 0.5, 1 / 1.6))
            }
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut size={12} />
          </button>
          <button
            type="button"
            className="micro-btn"
            disabled={durationSec <= 0}
            onClick={() =>
              onViewportChange(zoomSyncViewport(viewport, durationSec, 0.5, 1.6))
            }
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn size={12} />
          </button>
          <button
            type="button"
            className="micro-btn"
            disabled={durationSec <= 0}
            onClick={fitSelectedCycle}
            title="Zoom to fit active cycle bars"
          >
            Fit Cycle
          </button>
          <button
            type="button"
            className="micro-btn"
            disabled={durationSec <= 0}
            onClick={() => onViewportChange(createFullViewport(durationSec))}
            title="Show entire song"
          >
            Fit Song
          </button>
          <span className="sync-zoom-readout mono-num">
            {durationSec > 0 ? `${windowSpanSec.toFixed(1)}s view` : '--'}
            {isLoadingWindow ? ' (hi-res...)' : ''}
          </span>
        </div>

        <div className="sync-zoom-hint">
          {dragTooltip ? (
            <span className="sync-drag-badge mono-num">{dragTooltip}</span>
          ) : (
            <span>
              Drag wave: shift grid | Drag bar flag: pin bar | Right-click flag: unpin | Ctrl+Wheel: zoom
            </span>
          )}
        </div>
      </div>

      {/* Overview Minimap */}
      <canvas
        ref={miniCanvasRef}
        className="sync-minimap-canvas"
        style={{ height: `${MINIMAP_HEIGHT_PX}px` }}
        onPointerDown={(e) => {
          if (e.button !== 0 || durationSec <= 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { kind: 'minimap', pointerId: e.pointerId };
          panMinimapToClientX(e.clientX, e.currentTarget.getBoundingClientRect());
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          if (!drag || drag.kind !== 'minimap' || drag.pointerId !== e.pointerId) return;
          panMinimapToClientX(e.clientX, e.currentTarget.getBoundingClientRect());
        }}
        onPointerUp={(e) => {
          const drag = dragRef.current;
          if (!drag || drag.kind !== 'minimap' || drag.pointerId !== e.pointerId) return;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          dragRef.current = null;
        }}
        aria-label="Full song overview minimap"
      />

      {/* Main Zoomable Waveform + Bar Grid */}
      <div ref={mainWrapRef} className="sync-main-canvas-wrap">
        <canvas
          ref={mainCanvasRef}
          className="sync-main-canvas"
          style={{ height: `${MAIN_HEIGHT_PX}px` }}
          onWheel={handleWheel}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={handleMainPointerDown}
          onPointerMove={handleMainPointerMove}
          onPointerUp={handleMainPointerUp}
        />
      </div>
    </div>
  );
}
