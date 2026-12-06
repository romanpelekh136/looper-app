import type {
  ChordShape,
  NoteBend,
  NoteDuration,
  NoteSlide,
  TabNote,
  TimeSignature,
  TimeSignatureDenominator,
  TupletKind,
  ValidationIssue,
  ValidationResult,
} from '../../types/tab';
import {
  VALID_DURATIONS,
  VALID_TIME_SIG_DENOMS,
  VALID_TUPLETS,
  barDurationTicks,
  eventDurationTicks,
  formatBeats,
  parseNoteToMidi,
} from './ticks';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VALID_SLIDES: readonly NoteSlide[] = [
  'up',
  'down',
  'into-up',
  'into-down',
  'out-up',
  'out-down',
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function addError(
  errors: ValidationIssue[],
  path: string,
  message: string,
  extra?: { bar?: number; event?: number },
): void {
  errors.push({
    path,
    message,
    severity: 'error',
    ...(extra?.bar !== undefined ? { bar: extra.bar } : {}),
    ...(extra?.event !== undefined ? { event: extra.event } : {}),
  });
}

function validateTimeSignature(
  value: unknown,
  path: string,
  errors: ValidationIssue[],
  bar?: number,
): TimeSignature | null {
  if (!Array.isArray(value) || value.length !== 2) {
    addError(errors, path, 'timeSignature must be a [numerator, denominator] tuple', { bar });
    return null;
  }
  const [num, den] = value;
  if (!Number.isInteger(num) || (num as number) < 1 || (num as number) > 16) {
    addError(errors, `${path}[0]`, 'timeSignature numerator must be an integer 1..16', { bar });
    return null;
  }
  if (!VALID_TIME_SIG_DENOMS.includes(den as TimeSignatureDenominator)) {
    addError(
      errors,
      `${path}[1]`,
      `timeSignature denominator must be one of ${VALID_TIME_SIG_DENOMS.join(', ')}`,
      { bar },
    );
    return null;
  }
  return [num as number, den as TimeSignatureDenominator];
}

function validateBend(
  value: unknown,
  path: string,
  errors: ValidationIssue[],
  bar?: number,
  event?: number,
): NoteBend | null {
  if (!isPlainObject(value)) {
    addError(errors, path, 'bend must be an object', { bar, event });
    return null;
  }
  const semi = value.semitones;
  if (typeof semi !== 'number' || !Number.isFinite(semi) || semi <= 0 || semi > 4) {
    addError(errors, `${path}.semitones`, 'bend.semitones must be a number in (0, 4]', {
      bar,
      event,
    });
    return null;
  }
  if (value.release !== undefined && typeof value.release !== 'boolean') {
    addError(errors, `${path}.release`, 'bend.release must be a boolean', { bar, event });
    return null;
  }
  return {
    semitones: semi,
    ...(value.release !== undefined ? { release: value.release as boolean } : {}),
  };
}

function validateShapeNoteList(
  value: unknown,
  path: string,
  stringCount: number,
  errors: ValidationIssue[],
): Array<{ s: number; f: number }> | null {
  if (!Array.isArray(value) || value.length === 0) {
    addError(errors, path, 'shape notes must be a non-empty array');
    return null;
  }
  const seenStrings = new Set<number>();
  const out: Array<{ s: number; f: number }> = [];
  let valid = true;

  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    const itemPath = `${path}[${i}]`;
    if (!isPlainObject(item)) {
      addError(errors, itemPath, 'shape note must be an object');
      valid = false;
      continue;
    }
    const { s, f } = item;
    if (!Number.isInteger(s) || (s as number) < 1 || (s as number) > stringCount) {
      addError(errors, `${itemPath}.s`, `string must be an integer 1..${stringCount}`);
      valid = false;
    } else if (seenStrings.has(s as number)) {
      addError(errors, `${itemPath}.s`, `duplicate string ${s} in shape`);
      valid = false;
    } else {
      seenStrings.add(s as number);
    }

    if (!Number.isInteger(f) || (f as number) < 0 || (f as number) > 24) {
      addError(errors, `${itemPath}.f`, 'fret must be an integer 0..24');
      valid = false;
    }

    if (Number.isInteger(s) && Number.isInteger(f)) {
      out.push({ s: s as number, f: f as number });
    }
  }

  return valid ? out : null;
}

const NOTE_BOOL_FIELDS = [
  'tie',
  'hammer',
  'pull',
  'vibrato',
  'palmMute',
  'ghost',
  'dead',
  'letRing',
  'accent',
  'harmonic',
] as const;

function validateEventNoteList(
  value: unknown,
  path: string,
  stringCount: number,
  barNum: number,
  evIdx: number,
  errors: ValidationIssue[],
): TabNote[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    addError(errors, path, 'notes must be a non-empty array', { bar: barNum, event: evIdx });
    return null;
  }

  const seenStrings = new Set<number>();
  const out: TabNote[] = [];

  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    const itemPath = `${path}[${i}]`;
    if (!isPlainObject(item)) {
      addError(errors, itemPath, 'note must be an object', { bar: barNum, event: evIdx });
      continue;
    }

    const { s, f } = item;
    if (!Number.isInteger(s) || (s as number) < 1 || (s as number) > stringCount) {
      addError(
        errors,
        `${itemPath}.s`,
        `string must be an integer 1..${stringCount}`,
        { bar: barNum, event: evIdx },
      );
    } else if (seenStrings.has(s as number)) {
      addError(errors, `${itemPath}.s`, `duplicate string ${s} in event`, {
        bar: barNum,
        event: evIdx,
      });
    } else {
      seenStrings.add(s as number);
    }

    if (!Number.isInteger(f) || (f as number) < 0 || (f as number) > 24) {
      addError(errors, `${itemPath}.f`, 'fret must be an integer 0..24', {
        bar: barNum,
        event: evIdx,
      });
    }

    if (item.bend !== undefined) {
      validateBend(item.bend, `${itemPath}.bend`, errors, barNum, evIdx);
    }

    if (item.slide !== undefined && !VALID_SLIDES.includes(item.slide as NoteSlide)) {
      addError(
        errors,
        `${itemPath}.slide`,
        `slide must be one of ${VALID_SLIDES.join(', ')}`,
        { bar: barNum, event: evIdx },
      );
    }

    for (const field of NOTE_BOOL_FIELDS) {
      if (item[field] !== undefined && typeof item[field] !== 'boolean') {
        addError(errors, `${itemPath}.${field}`, `${field} must be a boolean`, {
          bar: barNum,
          event: evIdx,
        });
      }
    }

    if (Number.isInteger(s) && Number.isInteger(f)) {
      const note: TabNote = { s: s as number, f: f as number };
      if (typeof item.tie === 'boolean') note.tie = item.tie;
      if (isPlainObject(item.bend) && typeof item.bend.semitones === 'number') {
        note.bend = {
          semitones: item.bend.semitones,
          ...(typeof item.bend.release === 'boolean' ? { release: item.bend.release } : {}),
        };
      }
      out.push(note);
    }
  }

  return out;
}

function validateBarNumberArray(
  value: unknown,
  path: string,
  seenBars: ReadonlySet<number>,
  errors: ValidationIssue[],
  requireNonEmpty: boolean,
): void {
  if (!Array.isArray(value)) {
    addError(errors, path, 'must be an array of bar numbers');
    return;
  }
  if (requireNonEmpty && value.length === 0) {
    addError(errors, path, 'must be a non-empty array of bar numbers');
    return;
  }
  for (let i = 0; i < value.length; i++) {
    const b = value[i];
    if (!Number.isInteger(b) || !seenBars.has(b as number)) {
      addError(errors, `${path}[${i}]`, `references missing bar ${String(b)}`);
    }
  }
}

/**
 * Validates an arbitrary parsed JSON value against the TabProject v1 schema,
 * including exact tick sums, cross-references, and intra/cross-bar ties.
 */
export function validateTabProject(
  input: unknown,
  options?: { expectedId?: string },
): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  if (!isPlainObject(input)) {
    addError(errors, '$', 'tab project root must be a JSON object');
    return { valid: false, errors, warnings };
  }

  if (input.schemaVersion !== 1) {
    addError(errors, 'schemaVersion', 'schemaVersion must be 1');
  }

  if (!isNonEmptyString(input.id) || !SLUG_RE.test(input.id)) {
    addError(errors, 'id', 'id must be a lowercase kebab-case slug (a-z, 0-9, hyphens)');
  } else if (options?.expectedId && input.id !== options.expectedId) {
    addError(
      errors,
      'id',
      `id "${input.id}" must match filename "${options.expectedId}.tab.json"`,
    );
  }

  if (!isNonEmptyString(input.title)) {
    addError(errors, 'title', 'title must be a non-empty string');
  }
  if (!isNonEmptyString(input.artist)) {
    addError(errors, 'artist', 'artist must be a non-empty string');
  }

  if (!isPlainObject(input.track)) {
    addError(errors, 'track', 'track must be an object');
  } else {
    if (!isNonEmptyString(input.track.name)) {
      addError(errors, 'track.name', 'track.name must be a non-empty string');
    }
    if (
      input.track.tone !== undefined &&
      input.track.tone !== 'clean' &&
      input.track.tone !== 'crunch' &&
      input.track.tone !== 'distortion'
    ) {
      addError(errors, 'track.tone', 'track.tone must be "clean", "crunch", or "distortion"');
    }
  }

  if (input.audio !== undefined) {
    if (!isPlainObject(input.audio)) {
      addError(errors, 'audio', 'audio must be an object');
    } else {
      if (
        input.audio.youtubeId !== undefined &&
        (typeof input.audio.youtubeId !== 'string' ||
          !YOUTUBE_ID_RE.test(input.audio.youtubeId))
      ) {
        addError(
          errors,
          'audio.youtubeId',
          'audio.youtubeId must be an 11-character YouTube video ID',
        );
      }
      if (
        input.audio.localFile !== undefined &&
        !isNonEmptyString(input.audio.localFile)
      ) {
        addError(errors, 'audio.localFile', 'audio.localFile must be a non-empty string');
      }
    }
  }

  let stringCount = 6;
  if (!Array.isArray(input.tuning) || input.tuning.length < 4 || input.tuning.length > 8) {
    addError(errors, 'tuning', 'tuning must be an array of 4 to 8 pitch names');
  } else {
    stringCount = input.tuning.length;
    for (let i = 0; i < input.tuning.length; i++) {
      const pitch = input.tuning[i];
      if (typeof pitch !== 'string' || parseNoteToMidi(pitch) === null) {
        addError(
          errors,
          `tuning[${i}]`,
          `invalid tuning pitch "${String(pitch)}" (expected e.g. "E2", "B3")`,
        );
      }
    }
  }

  if (
    input.capo !== undefined &&
    (!Number.isInteger(input.capo) || (input.capo as number) < 0 || (input.capo as number) > 12)
  ) {
    addError(errors, 'capo', 'capo must be an integer 0..12');
  }

  if (
    typeof input.tempo !== 'number' ||
    !Number.isFinite(input.tempo) ||
    input.tempo < 20 ||
    input.tempo > 300
  ) {
    addError(errors, 'tempo', 'tempo must be a finite number 20..300');
  }

  const rootTs = validateTimeSignature(input.timeSignature, 'timeSignature', errors) ?? [4, 4];

  const validShapes = new Map<string, ChordShape>();
  if (input.shapes !== undefined) {
    if (!isPlainObject(input.shapes)) {
      addError(errors, 'shapes', 'shapes must be an object map');
    } else {
      for (const [shapeName, shapeVal] of Object.entries(input.shapes)) {
        const shapePath = `shapes.${shapeName}`;
        if (!isPlainObject(shapeVal)) {
          addError(errors, shapePath, 'shape entry must be an object');
          continue;
        }
        const notes = validateShapeNoteList(
          shapeVal.notes,
          `${shapePath}.notes`,
          stringCount,
          errors,
        );
        let alternatives: Array<Array<{ s: number; f: number }>> | undefined;
        if (shapeVal.alternatives !== undefined) {
          if (!Array.isArray(shapeVal.alternatives)) {
            addError(errors, `${shapePath}.alternatives`, 'alternatives must be an array');
          } else {
            alternatives = [];
            for (let a = 0; a < shapeVal.alternatives.length; a++) {
              const altNotes = validateShapeNoteList(
                shapeVal.alternatives[a],
                `${shapePath}.alternatives[${a}]`,
                stringCount,
                errors,
              );
              if (altNotes) alternatives.push(altNotes);
            }
          }
        }
        if (notes) {
          validShapes.set(shapeName, {
            notes,
            ...(alternatives ? { alternatives } : {}),
          });
        }
      }
    }
  }

  if (!Array.isArray(input.bars) || input.bars.length === 0) {
    addError(errors, 'bars', 'bars must be a non-empty array');
    return { valid: errors.length === 0, errors, warnings };
  }

  const seenBars = new Set<number>();
  let prevBarNumber = -Infinity;
  let effectiveTs: TimeSignature = [...rootTs];

  interface ResolvedBarForTie {
    number: number;
    events: Array<{ isRest: boolean; notes: TabNote[] }>;
  }

  const resolvedBarsByNum = new Map<number, ResolvedBarForTie>();
  const resolvedBarOrder: ResolvedBarForTie[] = [];

  for (let bIdx = 0; bIdx < input.bars.length; bIdx++) {
    const rawBar = input.bars[bIdx];
    const barPath = `bars[${bIdx}]`;
    if (!isPlainObject(rawBar)) {
      addError(errors, barPath, 'bar must be an object');
      continue;
    }

    const barNum = rawBar.number;
    if (!Number.isInteger(barNum) || (barNum as number) < 1) {
      addError(errors, `${barPath}.number`, 'bar number must be a positive integer');
      continue;
    }
    const validBarNum = barNum as number;

    if (seenBars.has(validBarNum)) {
      addError(errors, `${barPath}.number`, `duplicate bar number ${validBarNum}`, {
        bar: validBarNum,
      });
    } else if (validBarNum <= prevBarNumber) {
      addError(
        errors,
        `${barPath}.number`,
        `bar ${validBarNum} must be strictly greater than previous bar ${prevBarNumber}`,
        { bar: validBarNum },
      );
    }
    seenBars.add(validBarNum);
    prevBarNumber = Math.max(prevBarNumber, validBarNum);

    if (rawBar.timeSignature !== undefined) {
      const barTs = validateTimeSignature(
        rawBar.timeSignature,
        `${barPath}.timeSignature`,
        errors,
        validBarNum,
      );
      if (barTs) effectiveTs = barTs;
    }

    if (
      rawBar.tempo !== undefined &&
      (typeof rawBar.tempo !== 'number' ||
        !Number.isFinite(rawBar.tempo) ||
        rawBar.tempo < 20 ||
        rawBar.tempo > 300)
    ) {
      addError(errors, `${barPath}.tempo`, 'bar tempo must be a finite number 20..300', {
        bar: validBarNum,
      });
    }

    const hasRepeat = rawBar.repeatOf !== undefined;
    const hasEvents = rawBar.events !== undefined;
    if (hasRepeat && hasEvents) {
      addError(
        errors,
        barPath,
        `bar ${validBarNum} cannot specify both repeatOf and events`,
        { bar: validBarNum },
      );
      continue;
    }
    if (!hasRepeat && !hasEvents) {
      addError(
        errors,
        barPath,
        `bar ${validBarNum} must specify either repeatOf or events`,
        { bar: validBarNum },
      );
      continue;
    }

    if (hasRepeat) {
      const targetNum = rawBar.repeatOf;
      if (!Number.isInteger(targetNum) || !resolvedBarsByNum.has(targetNum as number)) {
        addError(
          errors,
          `${barPath}.repeatOf`,
          `bar ${validBarNum}: repeatOf target ${String(targetNum)} must refer to an earlier bar`,
          { bar: validBarNum },
        );
      } else {
        const target = resolvedBarsByNum.get(targetNum as number)!;
        const cloned: ResolvedBarForTie = {
          number: validBarNum,
          events: target.events.map((e) => ({
            isRest: e.isRest,
            notes: e.notes.map((n) => ({ ...n })),
          })),
        };
        resolvedBarsByNum.set(validBarNum, cloned);
        resolvedBarOrder.push(cloned);
      }
      continue;
    }

    if (!Array.isArray(rawBar.events) || rawBar.events.length === 0) {
      addError(errors, `${barPath}.events`, `bar ${validBarNum} events must be a non-empty array`, {
        bar: validBarNum,
      });
      continue;
    }

    let sumTicks = 0;
    let allDurationsValid = true;
    const resolvedEvents: Array<{ isRest: boolean; notes: TabNote[] }> = [];

    for (let eIdx = 0; eIdx < rawBar.events.length; eIdx++) {
      const rawEv = rawBar.events[eIdx];
      const evPath = `${barPath}.events[${eIdx}]`;
      if (!isPlainObject(rawEv)) {
        addError(errors, evPath, 'event must be an object', { bar: validBarNum, event: eIdx });
        allDurationsValid = false;
        continue;
      }

      const durValid = VALID_DURATIONS.includes(rawEv.dur as NoteDuration);
      if (!durValid) {
        addError(
          errors,
          `${evPath}.dur`,
          `dur must be one of ${VALID_DURATIONS.join(', ')}`,
          { bar: validBarNum, event: eIdx },
        );
        allDurationsValid = false;
      }

      const dots = rawEv.dots ?? 0;
      const dotsValid = dots === 0 || dots === 1 || dots === 2;
      if (!dotsValid) {
        addError(errors, `${evPath}.dots`, 'dots must be 0, 1, or 2', {
          bar: validBarNum,
          event: eIdx,
        });
        allDurationsValid = false;
      }

      const tupletValid =
        rawEv.tuplet === undefined || VALID_TUPLETS.includes(rawEv.tuplet as TupletKind);
      if (!tupletValid) {
        addError(
          errors,
          `${evPath}.tuplet`,
          `tuplet must be one of ${VALID_TUPLETS.join(', ')}`,
          { bar: validBarNum, event: eIdx },
        );
        allDurationsValid = false;
      }

      if (durValid && dotsValid && tupletValid) {
        sumTicks += eventDurationTicks(
          rawEv.dur as NoteDuration,
          dots as 0 | 1 | 2,
          rawEv.tuplet as TupletKind | undefined,
        );
      }

      if (
        rawEv.stroke !== undefined &&
        rawEv.stroke !== 'down' &&
        rawEv.stroke !== 'up'
      ) {
        addError(errors, `${evPath}.stroke`, 'stroke must be "down" or "up"', {
          bar: validBarNum,
          event: eIdx,
        });
      }

      if (rawEv.rest !== undefined && typeof rawEv.rest !== 'boolean') {
        addError(errors, `${evPath}.rest`, 'rest must be a boolean', {
          bar: validBarNum,
          event: eIdx,
        });
      }

      for (const flag of ['tie', 'vibrato', 'palmMute', 'letRing', 'accent'] as const) {
        if (rawEv[flag] !== undefined && typeof rawEv[flag] !== 'boolean') {
          addError(errors, `${evPath}.${flag}`, `${flag} must be a boolean`, {
            bar: validBarNum,
            event: eIdx,
          });
        }
      }

      if (rawEv.slide !== undefined && !VALID_SLIDES.includes(rawEv.slide as NoteSlide)) {
        addError(
          errors,
          `${evPath}.slide`,
          `slide must be one of ${VALID_SLIDES.join(', ')}`,
          { bar: validBarNum, event: eIdx },
        );
      }

      if (rawEv.bend !== undefined) {
        validateBend(rawEv.bend, `${evPath}.bend`, errors, validBarNum, eIdx);
      }

      const isRest = rawEv.rest === true;
      const hasNotes = rawEv.notes !== undefined;
      const hasShape = rawEv.shape !== undefined;
      const hasStrings = rawEv.strings !== undefined;

      let evNotes: TabNote[] = [];

      if (isRest) {
        if (hasNotes || hasShape || hasStrings) {
          addError(
            errors,
            evPath,
            'rest event cannot define notes, shape, or strings',
            { bar: validBarNum, event: eIdx },
          );
        }
      } else {
        if (hasNotes && hasShape) {
          addError(errors, evPath, 'event cannot define both notes and shape', {
            bar: validBarNum,
            event: eIdx,
          });
        } else if (!hasNotes && !hasShape) {
          addError(errors, evPath, 'non-rest event must define notes or shape', {
            bar: validBarNum,
            event: eIdx,
          });
        } else if (hasNotes) {
          evNotes =
            validateEventNoteList(
              rawEv.notes,
              `${evPath}.notes`,
              stringCount,
              validBarNum,
              eIdx,
              errors,
            ) ?? [];
        } else if (hasShape) {
          if (typeof rawEv.shape !== 'string' || !validShapes.has(rawEv.shape)) {
            addError(
              errors,
              `${evPath}.shape`,
              `unknown chord shape "${String(rawEv.shape)}"`,
              { bar: validBarNum, event: eIdx },
            );
          } else {
            const shape = validShapes.get(rawEv.shape)!;
            let filterStrings: number[] | null = null;
            if (hasStrings) {
              if (!Array.isArray(rawEv.strings) || rawEv.strings.length === 0) {
                addError(
                  errors,
                  `${evPath}.strings`,
                  'strings must be a non-empty array',
                  { bar: validBarNum, event: eIdx },
                );
              } else {
                filterStrings = [];
                const seenStr = new Set<number>();
                for (let si = 0; si < rawEv.strings.length; si++) {
                  const sn = rawEv.strings[si];
                  if (!Number.isInteger(sn) || (sn as number) < 1 || (sn as number) > stringCount) {
                    addError(
                      errors,
                      `${evPath}.strings[${si}]`,
                      `string must be an integer 1..${stringCount}`,
                      { bar: validBarNum, event: eIdx },
                    );
                  } else if (seenStr.has(sn as number)) {
                    addError(
                      errors,
                      `${evPath}.strings[${si}]`,
                      `duplicate string ${sn} in strings`,
                      { bar: validBarNum, event: eIdx },
                    );
                  } else {
                    seenStr.add(sn as number);
                    if (!shape.notes.some((n) => n.s === sn)) {
                      addError(
                        errors,
                        `${evPath}.strings[${si}]`,
                        `string ${sn} is not defined in shape "${rawEv.shape}"`,
                        { bar: validBarNum, event: eIdx },
                      );
                    } else {
                      filterStrings.push(sn as number);
                    }
                  }
                }
              }
            }
            const picked = filterStrings
              ? shape.notes.filter((n) => filterStrings!.includes(n.s))
              : shape.notes;
            evNotes = picked.map((n) => ({ s: n.s, f: n.f }));
          }
        }
      }

      if (rawEv.tie === true) {
        evNotes = evNotes.map((n) => ({
          ...n,
          tie: n.tie === undefined ? true : n.tie,
        }));
      }

      resolvedEvents.push({ isRest, notes: evNotes });
    }

    if (allDurationsValid) {
      const expectedTicks = barDurationTicks(effectiveTs);
      if (sumTicks !== expectedTicks) {
        addError(
          errors,
          `${barPath}.events`,
          `bar ${validBarNum}: duration sum ${formatBeats(sumTicks, effectiveTs[1])} beats (${sumTicks} ticks), expected ${effectiveTs[0]} beats (${expectedTicks} ticks)`,
          { bar: validBarNum },
        );
      }
    }

    const barResolved: ResolvedBarForTie = {
      number: validBarNum,
      events: resolvedEvents,
    };
    resolvedBarsByNum.set(validBarNum, barResolved);
    resolvedBarOrder.push(barResolved);
  }

  // Tie validation across events within each bar and contiguous bars
  let prevBarNum: number | null = null;
  let prevEventWasRest = true;
  let prevNotes: TabNote[] = [];

  for (const bar of resolvedBarOrder) {
    if (prevBarNum !== null && bar.number !== prevBarNum + 1) {
      prevEventWasRest = true;
      prevNotes = [];
    }
    for (let evIdx = 0; evIdx < bar.events.length; evIdx++) {
      const ev = bar.events[evIdx];
      if (!ev.isRest) {
        for (const note of ev.notes) {
          if (note.tie === true) {
            const hasMatch =
              !prevEventWasRest &&
              prevNotes.some((pn) => pn.s === note.s && pn.f === note.f);
            if (!hasMatch) {
              addError(
                errors,
                `bars[number=${bar.number}].events[${evIdx}]`,
                `bar ${bar.number} event ${evIdx}: tie on string ${note.s} fret ${note.f} has no matching preceding note`,
                { bar: bar.number, event: evIdx },
              );
            }
          }
        }
        prevNotes = ev.notes;
        prevEventWasRest = false;
      } else {
        prevNotes = [];
        prevEventWasRest = true;
      }
    }
    prevBarNum = bar.number;
  }

  if (input.sections !== undefined) {
    if (!Array.isArray(input.sections)) {
      addError(errors, 'sections', 'sections must be an array');
    } else {
      for (let i = 0; i < input.sections.length; i++) {
        const sec = input.sections[i];
        const secPath = `sections[${i}]`;
        if (!isPlainObject(sec)) {
          addError(errors, secPath, 'section must be an object');
          continue;
        }
        if (!isNonEmptyString(sec.name)) {
          addError(errors, `${secPath}.name`, 'section name must be non-empty');
        }
        if (!Number.isInteger(sec.fromBar) || !seenBars.has(sec.fromBar as number)) {
          addError(
            errors,
            `${secPath}.fromBar`,
            `section fromBar ${String(sec.fromBar)} does not exist in bars`,
          );
        }
        if (!Number.isInteger(sec.toBar) || !seenBars.has(sec.toBar as number)) {
          addError(
            errors,
            `${secPath}.toBar`,
            `section toBar ${String(sec.toBar)} does not exist in bars`,
          );
        }
        if (
          Number.isInteger(sec.fromBar) &&
          Number.isInteger(sec.toBar) &&
          (sec.fromBar as number) > (sec.toBar as number)
        ) {
          addError(
            errors,
            secPath,
            `section fromBar (${sec.fromBar}) must be <= toBar (${sec.toBar})`,
          );
        }
      }
    }
  }

  if (input.suggestedGroups !== undefined) {
    if (!Array.isArray(input.suggestedGroups)) {
      addError(errors, 'suggestedGroups', 'suggestedGroups must be an array');
    } else {
      for (let i = 0; i < input.suggestedGroups.length; i++) {
        const grp = input.suggestedGroups[i];
        const grpPath = `suggestedGroups[${i}]`;
        if (!isPlainObject(grp)) {
          addError(errors, grpPath, 'suggestedGroup must be an object');
          continue;
        }
        if (!isNonEmptyString(grp.name)) {
          addError(errors, `${grpPath}.name`, 'suggestedGroup name must be non-empty');
        }
        validateBarNumberArray(grp.bars, `${grpPath}.bars`, seenBars, errors, true);
      }
    }
  }

  if (input.annotations !== undefined) {
    if (!Array.isArray(input.annotations)) {
      addError(errors, 'annotations', 'annotations must be an array');
    } else {
      for (let i = 0; i < input.annotations.length; i++) {
        const ann = input.annotations[i];
        const annPath = `annotations[${i}]`;
        if (!isPlainObject(ann)) {
          addError(errors, annPath, 'annotation must be an object');
          continue;
        }
        if (!isNonEmptyString(ann.text)) {
          addError(errors, `${annPath}.text`, 'annotation text must be non-empty');
        }
        if (ann.source !== undefined && ann.source !== 'ai' && ann.source !== 'user') {
          addError(errors, `${annPath}.source`, 'annotation source must be "ai" or "user"');
        }
        validateBarNumberArray(ann.bars, `${annPath}.bars`, seenBars, errors, true);
      }
    }
  }

  if (input.review !== undefined) {
    if (!isPlainObject(input.review)) {
      addError(errors, 'review', 'review must be an object');
    } else {
      if (input.review.uncertain !== undefined) {
        if (!Array.isArray(input.review.uncertain)) {
          addError(errors, 'review.uncertain', 'review.uncertain must be an array');
        } else {
          for (let i = 0; i < input.review.uncertain.length; i++) {
            const item = input.review.uncertain[i];
            const itemPath = `review.uncertain[${i}]`;
            if (!isPlainObject(item)) {
              addError(errors, itemPath, 'uncertain item must be an object');
              continue;
            }
            if (!isNonEmptyString(item.text)) {
              addError(errors, `${itemPath}.text`, 'uncertain text must be non-empty');
            }
            if (!Number.isInteger(item.bar) || !seenBars.has(item.bar as number)) {
              addError(
                errors,
                `${itemPath}.bar`,
                `uncertain bar ${String(item.bar)} does not exist in bars`,
              );
            } else if (item.event !== undefined) {
              const barData = resolvedBarsByNum.get(item.bar as number);
              const evCount = barData ? barData.events.length : 0;
              if (
                !Number.isInteger(item.event) ||
                (item.event as number) < 0 ||
                (item.event as number) >= evCount
              ) {
                addError(
                  errors,
                  `${itemPath}.event`,
                  `uncertain event ${String(item.event)} is out of range for bar ${item.bar} (0..${Math.max(0, evCount - 1)})`,
                );
              }
            }
          }
        }
      }

      if (input.review.verifiedBars !== undefined) {
        validateBarNumberArray(
          input.review.verifiedBars,
          'review.verifiedBars',
          seenBars,
          errors,
          false,
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
