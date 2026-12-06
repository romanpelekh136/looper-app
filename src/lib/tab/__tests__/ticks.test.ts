import { describe, expect, it } from 'vitest';
import type { NoteDuration, TupletKind } from '../../../types/tab';
import {
  STANDARD_TUNING,
  TICKS_PER_QUARTER,
  TICKS_PER_WHOLE,
  VALID_DURATIONS,
  VALID_TUPLETS,
  barDurationTicks,
  beatUnitTicks,
  eventDurationTicks,
  formatBeatPosition,
  formatBeats,
  midiToFreq,
  parseNoteToMidi,
  stringNoteToFreq,
  stringNoteToMidi,
  ticksToBeats,
} from '../ticks';

describe('tab ticks and durations', () => {
  it('computes exact integer ticks for every valid duration, dot, and tuplet combination', () => {
    expect(TICKS_PER_QUARTER).toBe(960);
    expect(TICKS_PER_WHOLE).toBe(3840);

    const dotsList: Array<0 | 1 | 2> = [0, 1, 2];
    const tupletsList: Array<TupletKind | undefined> = [undefined, ...VALID_TUPLETS];

    for (const dur of VALID_DURATIONS) {
      for (const dots of dotsList) {
        for (const tuplet of tupletsList) {
          const ticks = eventDurationTicks(dur as NoteDuration, dots, tuplet);
          expect(Number.isInteger(ticks)).toBe(true);
          expect(ticks).toBeGreaterThan(0);
        }
      }
    }

    expect(eventDurationTicks(4, 0)).toBe(960);
    expect(eventDurationTicks(4, 1)).toBe(1440);
    expect(eventDurationTicks(4, 2)).toBe(1680);
    expect(eventDurationTicks(8, 0, 3)).toBe(320);
    expect(eventDurationTicks(4, 0, 3)).toBe(640);
    expect(eventDurationTicks(16, 0, 6)).toBe(160);
    expect(eventDurationTicks(16, 0, 5)).toBe(192);
  });

  it('computes bar duration ticks and beat units for common and odd time signatures', () => {
    expect(beatUnitTicks([4, 4])).toBe(960);
    expect(barDurationTicks([4, 4])).toBe(3840);
    expect(barDurationTicks([3, 4])).toBe(2880);
    expect(beatUnitTicks([6, 8])).toBe(480);
    expect(barDurationTicks([6, 8])).toBe(2880);
    expect(barDurationTicks([7, 8])).toBe(3360);
    expect(barDurationTicks([2, 2])).toBe(3840);
  });

  it('formats beats and beat positions accurately', () => {
    expect(ticksToBeats(3840, 4)).toBe(4);
    expect(formatBeats(3840, 4)).toBe('4');
    expect(formatBeats(3360, 4)).toBe('3.5');
    expect(formatBeats(4160, 4)).toBe('4.33');

    expect(formatBeatPosition(0, [4, 4])).toEqual({
      beatIndex: 0,
      beatNumber: 1,
      label: '1',
    });
    expect(formatBeatPosition(480, [4, 4])).toEqual({
      beatIndex: 0,
      beatNumber: 1,
      label: '1&',
    });
    expect(formatBeatPosition(240, [4, 4])).toEqual({
      beatIndex: 0,
      beatNumber: 1,
      label: '1e',
    });
    expect(formatBeatPosition(720, [4, 4])).toEqual({
      beatIndex: 0,
      beatNumber: 1,
      label: '1a',
    });
    expect(formatBeatPosition(1920, [4, 4], 3)).toEqual({
      beatIndex: 2,
      beatNumber: 3,
      label: '3 (trip)',
    });
    expect(formatBeatPosition(1920 + 640, [4, 4], 3)).toEqual({
      beatIndex: 2,
      beatNumber: 3,
      label: 'trip',
    });
  });
});

describe('tuning, MIDI, and pitch frequencies', () => {
  it('parses scientific pitch names with sharps and flats and rejects invalid strings', () => {
    expect(parseNoteToMidi('C4')).toBe(60);
    expect(parseNoteToMidi('A4')).toBe(69);
    expect(parseNoteToMidi('E2')).toBe(40);
    expect(parseNoteToMidi('E4')).toBe(64);
    expect(parseNoteToMidi('F#3')).toBe(54);
    expect(parseNoteToMidi('Bb3')).toBe(58);
    expect(parseNoteToMidi('b3')).toBe(59);

    expect(parseNoteToMidi('')).toBeNull();
    expect(parseNoteToMidi('H2')).toBeNull();
    expect(parseNoteToMidi('C9')).toBeNull();
    expect(parseNoteToMidi('E-1')).toBeNull();
    expect(parseNoteToMidi('E##2')).toBeNull();
  });

  it('computes MIDI and frequencies matching F (13-10-10) and capo offsets', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 5);
    expect(stringNoteToMidi(STANDARD_TUNING, 6, 0)).toBe(40);
    expect(stringNoteToMidi(STANDARD_TUNING, 1, 0)).toBe(64);
    expect(stringNoteToMidi(STANDARD_TUNING, 0, 0)).toBeNull();
    expect(stringNoteToMidi(STANDARD_TUNING, 7, 0)).toBeNull();

    // F shape 13-10-10: string 1 fret 13 (F5), string 2 fret 10 (A4), string 3 fret 10 (F4)
    expect(stringNoteToFreq(STANDARD_TUNING, 1, 13)).toBeCloseTo(698.46, 2);
    expect(stringNoteToFreq(STANDARD_TUNING, 2, 10)).toBeCloseTo(440.0, 2);
    expect(stringNoteToFreq(STANDARD_TUNING, 3, 10)).toBeCloseTo(349.23, 2);

    // Em 12-12-12
    expect(stringNoteToFreq(STANDARD_TUNING, 1, 12)).toBeCloseTo(659.26, 2);
    expect(stringNoteToFreq(STANDARD_TUNING, 2, 12)).toBeCloseTo(493.88, 2);
    expect(stringNoteToFreq(STANDARD_TUNING, 3, 12)).toBeCloseTo(392.0, 2);

    // Capo 2 shifts up by 2 semitones
    expect(stringNoteToMidi(STANDARD_TUNING, 3, 8, 2)).toBe(
      stringNoteToMidi(STANDARD_TUNING, 3, 10, 0),
    );
  });
});
