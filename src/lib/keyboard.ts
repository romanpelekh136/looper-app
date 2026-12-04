export const SEEK_STEP_DEFAULT_SEC = 1;
export const SEEK_STEP_COARSE_SEC = 5;
export const SEEK_STEP_FINE_SEC = 0.1;

export interface ShortcutKeyInput {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export type PlaybackShortcutAction =
  | { type: 'togglePlay' }
  | { type: 'seek'; deltaSec: number };

/**
 * Resolves local window playback shortcuts:
 * - Space: Play / Pause
 * - ArrowLeft / ArrowRight: Seek -1s / +1s
 * - Shift + ArrowLeft / ArrowRight: Seek -5s / +5s
 * - Ctrl + ArrowLeft / ArrowRight: Seek -0.1s / +0.1s
 */
export function resolvePlaybackShortcut(
  e: ShortcutKeyInput,
): PlaybackShortcutAction | null {
  if (e.altKey || e.metaKey) return null;

  if (e.code === 'Space') {
    if (e.ctrlKey || e.shiftKey) return null;
    return { type: 'togglePlay' };
  }

  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
    if (e.ctrlKey && e.shiftKey) return null;
    const dir = e.code === 'ArrowRight' ? 1 : -1;
    if (e.shiftKey) {
      return { type: 'seek', deltaSec: dir * SEEK_STEP_COARSE_SEC };
    }
    if (e.ctrlKey) {
      return { type: 'seek', deltaSec: dir * SEEK_STEP_FINE_SEC };
    }
    return { type: 'seek', deltaSec: dir * SEEK_STEP_DEFAULT_SEC };
  }

  return null;
}
