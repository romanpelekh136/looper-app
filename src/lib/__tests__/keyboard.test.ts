import { describe, expect, it } from 'vitest';
import {
  resolvePlaybackShortcut,
  SEEK_STEP_COARSE_SEC,
  SEEK_STEP_DEFAULT_SEC,
  SEEK_STEP_FINE_SEC,
} from '../keyboard';

const base = {
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
};

describe('resolvePlaybackShortcut', () => {
  it('maps Space without modifiers to togglePlay', () => {
    expect(resolvePlaybackShortcut({ ...base, code: 'Space' })).toEqual({
      type: 'togglePlay',
    });
    expect(
      resolvePlaybackShortcut({ ...base, code: 'Space', shiftKey: true }),
    ).toBeNull();
    expect(
      resolvePlaybackShortcut({ ...base, code: 'Space', ctrlKey: true }),
    ).toBeNull();
  });

  it('maps ArrowLeft and ArrowRight to 1s seek by default', () => {
    expect(resolvePlaybackShortcut({ ...base, code: 'ArrowLeft' })).toEqual({
      type: 'seek',
      deltaSec: -SEEK_STEP_DEFAULT_SEC,
    });
    expect(resolvePlaybackShortcut({ ...base, code: 'ArrowRight' })).toEqual({
      type: 'seek',
      deltaSec: SEEK_STEP_DEFAULT_SEC,
    });
  });

  it('maps Shift+Arrow to 5s coarse seek and Ctrl+Arrow to 0.1s fine seek', () => {
    expect(
      resolvePlaybackShortcut({ ...base, code: 'ArrowLeft', shiftKey: true }),
    ).toEqual({
      type: 'seek',
      deltaSec: -SEEK_STEP_COARSE_SEC,
    });
    expect(
      resolvePlaybackShortcut({ ...base, code: 'ArrowRight', shiftKey: true }),
    ).toEqual({
      type: 'seek',
      deltaSec: SEEK_STEP_COARSE_SEC,
    });
    expect(
      resolvePlaybackShortcut({ ...base, code: 'ArrowLeft', ctrlKey: true }),
    ).toEqual({
      type: 'seek',
      deltaSec: -SEEK_STEP_FINE_SEC,
    });
    expect(
      resolvePlaybackShortcut({ ...base, code: 'ArrowRight', ctrlKey: true }),
    ).toEqual({
      type: 'seek',
      deltaSec: SEEK_STEP_FINE_SEC,
    });
  });

  it('ignores unsupported keys and Alt/Meta/Ctrl+Shift combinations', () => {
    expect(resolvePlaybackShortcut({ ...base, code: 'KeyA' })).toBeNull();
    expect(
      resolvePlaybackShortcut({ ...base, code: 'ArrowLeft', altKey: true }),
    ).toBeNull();
    expect(
      resolvePlaybackShortcut({ ...base, code: 'ArrowRight', metaKey: true }),
    ).toBeNull();
    expect(
      resolvePlaybackShortcut({
        ...base,
        code: 'ArrowRight',
        ctrlKey: true,
        shiftKey: true,
      }),
    ).toBeNull();
  });
});
