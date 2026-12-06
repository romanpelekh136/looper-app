import type {
  NoteDuration,
  TimeSignature,
  TimeSignatureDenominator,
  TupletKind,
} from '../../types/tab';

export const TICKS_PER_QUARTER = 960;
export const TICKS_PER_WHOLE = 3840;

export const VALID_DURATIONS: readonly NoteDuration[] = [1, 2, 4, 8, 16, 32];
export const VALID_TUPLETS: readonly TupletKind[] = [3, 5, 6];
export const VALID_TIME_SIG_DENOMS: readonly TimeSignatureDenominator[] = [2, 4, 8, 16];
export const STANDARD_TUNING = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] as const;

const NOTE_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

/**
 * Returns total ticks in one bar for the given time signature.
 */
export function barDurationTicks(ts: TimeSignature): number {
  return ts[0] * (TICKS_PER_WHOLE / ts[1]);
}

/**
 * Returns ticks in one beat unit (denominator of the time signature).
 */
export function beatUnitTicks(ts: TimeSignature): number {
  return TICKS_PER_WHOLE / ts[1];
}

/**
 * Computes exact integer duration in ticks for a rhythmic value, optional dots, and optional tuplet.
 */
export function eventDurationTicks(
  dur: NoteDuration,
  dots: 0 | 1 | 2 = 0,
  tuplet?: TupletKind,
): number {
  const base = TICKS_PER_WHOLE / dur;
  const dotted =
    dots === 1 ? (base * 3) / 2 : dots === 2 ? (base * 7) / 4 : base;

  if (tuplet === 3) return (dotted * 2) / 3;
  if (tuplet === 5) return (dotted * 4) / 5;
  if (tuplet === 6) return (dotted * 4) / 6;
  return dotted;
}

/**
 * Converts ticks to beat units for the given time-signature denominator.
 */
export function ticksToBeats(
  ticks: number,
  denominator: TimeSignatureDenominator = 4,
): number {
  const unit = TICKS_PER_WHOLE / denominator;
  return ticks / unit;
}

/**
 * Formats tick count as beat units with up to 2 decimals and no trailing zeros.
 */
export function formatBeats(
  ticks: number,
  denominator: TimeSignatureDenominator = 4,
): string {
  const beats = ticksToBeats(ticks, denominator);
  if (Number.isInteger(beats)) return String(beats);
  return Number(beats.toFixed(2)).toString();
}

/**
 * Derives 0-based beat index, 1-based beat number, and a compact beat position label.
 */
export function formatBeatPosition(
  tickInBar: number,
  ts: TimeSignature,
  tuplet?: TupletKind,
): { beatIndex: number; beatNumber: number; label: string } {
  const unit = beatUnitTicks(ts);
  const safeTick = Math.max(0, tickInBar);
  const beatIndex = Math.floor(safeTick / unit);
  const beatNumber = beatIndex + 1;
  const rem = safeTick % unit;

  if (rem === 0) {
    return {
      beatIndex,
      beatNumber,
      label: tuplet === 3 ? `${beatNumber} (trip)` : `${beatNumber}`,
    };
  }
  if (rem * 2 === unit) {
    return { beatIndex, beatNumber, label: `${beatNumber}&` };
  }
  if (rem * 4 === unit) {
    return { beatIndex, beatNumber, label: `${beatNumber}e` };
  }
  if (rem * 4 === unit * 3) {
    return { beatIndex, beatNumber, label: `${beatNumber}a` };
  }
  if (tuplet === 3 || tuplet === 6) {
    return { beatIndex, beatNumber, label: 'trip' };
  }
  return { beatIndex, beatNumber, label: `${beatNumber}+` };
}

/**
 * Parses a scientific pitch name (e.g. "E2", "F#3", "Bb4") into a MIDI note number (0..127).
 */
export function parseNoteToMidi(noteName: string): number | null {
  const match = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(noteName.trim());
  if (!match) return null;

  const letter = match[1].toUpperCase();
  const accidental = match[2];
  const octave = Number(match[3]);
  if (!Number.isInteger(octave) || octave < 0 || octave > 8) return null;

  const baseSemitone = NOTE_SEMITONES[letter];
  if (baseSemitone === undefined) return null;

  const accOffset = accidental === '#' ? 1 : accidental === 'b' ? -1 : 0;
  const midi = (octave + 1) * 12 + baseSemitone + accOffset;
  if (midi < 0 || midi > 127) return null;
  return midi;
}

/**
 * Converts a MIDI note number to frequency in Hz (A4 = 440 Hz).
 */
export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Computes MIDI note number for a 1-based string number (1 = highest string, N = lowest string).
 */
export function stringNoteToMidi(
  tuning: readonly string[],
  stringNumber: number,
  fret: number,
  capo = 0,
): number | null {
  if (
    !Number.isInteger(stringNumber) ||
    stringNumber < 1 ||
    stringNumber > tuning.length ||
    !Number.isInteger(fret) ||
    fret < 0 ||
    !Number.isInteger(capo) ||
    capo < 0
  ) {
    return null;
  }

  const tuningIdx = tuning.length - stringNumber;
  const openMidi = parseNoteToMidi(tuning[tuningIdx]);
  if (openMidi === null) return null;

  const midi = openMidi + capo + fret;
  if (midi < 0 || midi > 127) return null;
  return midi;
}

/**
 * Computes frequency in Hz for a string/fret/capo combination.
 */
export function stringNoteToFreq(
  tuning: readonly string[],
  stringNumber: number,
  fret: number,
  capo = 0,
): number | null {
  const midi = stringNoteToMidi(tuning, stringNumber, fret, capo);
  if (midi === null) return null;
  return midiToFreq(midi);
}

/**
 * Resolves frequency in Hz taking natural harmonics into account:
 * fret 12 = 2x open, fret 7 or 19 = 3x open, fret 5 or 24 = 4x open.
 */
export function resolveNoteFrequency(
  tuning: readonly string[],
  stringNumber: number,
  fret: number,
  capo = 0,
  harmonic = false,
): number | null {
  if (harmonic) {
    const openFreq = stringNoteToFreq(tuning, stringNumber, 0, capo);
    if (openFreq === null) return null;
    if (fret === 12) return openFreq * 2;
    if (fret === 7 || fret === 19) return openFreq * 3;
    if (fret === 5 || fret === 24) return openFreq * 4;
  }
  return stringNoteToFreq(tuning, stringNumber, fret, capo);
}
