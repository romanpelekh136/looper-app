import type { TabProject, ValidationIssue, ValidationResult } from '../../types/tab';
import { validateTabProject } from './validate';

const VALID_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface AiPromptOptions {
  title?: string;
  artist?: string;
  trackName?: string;
  barsHint?: string;
}

export type PreparedTabJsonResult =
  | {
      ok: false;
      parseError: string;
    }
  | {
      ok: true;
      id: string;
      project: TabProject;
      validation: ValidationResult;
      formattedJson: string;
      idAutoFixed: boolean;
    };

/**
 * Removes surrounding markdown code fences (e.g. ```json ... ```) from AI-generated output.
 */
export function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json|jsonc|txt)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(trimmed);
  if (fenced) {
    return fenced[1].trim();
  }
  if (trimmed.startsWith('```') && trimmed.endsWith('```')) {
    const firstNewline = trimmed.indexOf('\n');
    const lastFence = trimmed.lastIndexOf('```');
    if (firstNewline !== -1 && lastFence > firstNewline) {
      return trimmed.slice(firstNewline + 1, lastFence).trim();
    }
  }
  return trimmed;
}

/**
 * Converts arbitrary text into a valid lowercase kebab-case Tab Studio ID.
 */
export function slugifyTabId(input: string): string {
  const normalized = input
    .toLowerCase()
    .replace(/\.tab\.json$/i, '')
    .replace(/\.json$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');

  return normalized || 'untitled-tab';
}

/**
 * Parses raw or markdown-fenced JSON, normalizes its kebab-case `id` if needed,
 * and runs full `validateTabProject` schema + rhythm checks.
 */
export function prepareTabJsonInput(
  rawInput: string,
  fallbackFileName?: string,
): PreparedTabJsonResult {
  const cleaned = stripJsonCodeFences(rawInput);
  if (!cleaned) {
    return { ok: false, parseError: 'Input is empty. Paste JSON or import a .tab.json file.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      ok: false,
      parseError: err instanceof Error ? err.message : String(err),
    };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      parseError: 'Root JSON value must be an object ({ "schemaVersion": 1, ... }).',
    };
  }

  const record = parsed as Record<string, unknown>;
  const rawId = typeof record.id === 'string' ? record.id.trim() : '';
  let resolvedId = rawId;
  let idAutoFixed = false;

  if (!VALID_SLUG_RE.test(resolvedId)) {
    const artistPart = typeof record.artist === 'string' ? record.artist.trim() : '';
    const titlePart = typeof record.title === 'string' ? record.title.trim() : '';
    const candidateSeed =
      artistPart && titlePart
        ? `${artistPart}-${titlePart}`
        : titlePart || artistPart || rawId || fallbackFileName || 'untitled-tab';
    resolvedId = slugifyTabId(candidateSeed);
    idAutoFixed = true;
  }

  const normalizedRecord: Record<string, unknown> = idAutoFixed
    ? { ...record, id: resolvedId }
    : record;

  const validation = validateTabProject(normalizedRecord, { expectedId: resolvedId });
  return {
    ok: true,
    id: resolvedId,
    project: normalizedRecord as unknown as TabProject,
    validation,
    formattedJson: JSON.stringify(normalizedRecord, null, 2),
    idAutoFixed,
  };
}

/**
 * Builds a ready-to-paste prompt for Gemini, ChatGPT, or Claude that converts
 * guitar tab screenshots into a validated `*.tab.json` file.
 */
export function buildAiTabPrompt(opts: AiPromptOptions = {}): string {
  const title = opts.title?.trim();
  const artist = opts.artist?.trim();
  const trackName = opts.trackName?.trim();
  const barsHint = opts.barsHint?.trim();

  const metaLines: string[] = [];
  if (artist || title) {
    metaLines.push(`- Song: ${[artist, title].filter(Boolean).join(' - ')}`);
  }
  if (trackName) {
    metaLines.push(`- Track: ${trackName}`);
  }
  if (barsHint) {
    metaLines.push(`- Target bars: ${barsHint}`);
  }

  const suggestedSlug =
    artist || title
      ? slugifyTabId([artist, title].filter(Boolean).join('-'))
      : 'artist-song-name';

  const contextSection =
    metaLines.length > 0 ? `\nSong details provided by user:\n${metaLines.join('\n')}\n` : '';

  return `You are transcribing guitar tablature from the attached screenshot(s) into a valid Tab Studio JSON file (schemaVersion: 1).
${contextSection}
CRITICAL OUTPUT RULES:
1. Return ONLY raw valid JSON (no markdown commentary before or after).
2. "id" must be lowercase kebab-case matching "^[a-z0-9]+(?:-[a-z0-9]+)*$" (e.g. "${suggestedSlug}").
3. String numbers: "s" is 1..N where 1 = thinnest highest string (e.g. E4) and 6 = thickest lowest string (e.g. E2).
4. "tuning" is ordered from lowest string to highest, e.g. ["E2", "A2", "D3", "G3", "B3", "E4"].
5. Every bar's events MUST sum to the exact tick duration of its timeSignature (960 ticks per quarter note, 3840 per whole note):
   - dur: 1 (3840), 2 (1920), 4 (960), 8 (480), 16 (240), 32 (120)
   - dots: 1 multiplies by 1.5 (e.g. dur 4 + dots 1 = 1440 ticks); dots: 2 multiplies by 1.75
   - tuplet: 3 multiplies by 2/3 (e.g. triplet eighth dur 8 + tuplet 3 = 320 ticks; 3 of them = 960 ticks)
   - tuplet: 5 multiplies by 4/5; tuplet: 6 multiplies by 4/6
   - In 4/4, every bar must sum to EXACTLY 3840 ticks. In 3/4, 2880 ticks. In 6/8, 2880 ticks.
6. Use "rest": true for rests (never combine rest with notes/shape/strings).
7. For tied notes held across beats or barlines, use "tie": true on the continuation note/event (must match a held note on the same string in the previous event).
8. Use "repeatOf": <earlierBarNumber> when a bar is identical to an earlier bar.
9. Factor repeated chord grips into "shapes" and reference them with "shape" + optional "strings" subset (or write explicit "notes": [{ "s": 1, "f": 5 }]).
10. Suggest picking direction ("stroke": "down" or "up") on strummed/rhythmic hits.
11. If any fret, dot, tie, or tuplet is hard to read, record it in "review.uncertain": [{ "bar": N, "event": 0, "text": "..." }].
12. Organize the transcribed bars into practical "sections" and 2-4 bar "suggestedGroups".

JSON TEMPLATE:
{
  "schemaVersion": 1,
  "id": "${suggestedSlug}",
  "title": "${title || 'Song Title'}",
  "artist": "${artist || 'Artist Name'}",
  "track": { "name": "${trackName || 'Guitar'}", "tone": "crunch" },
  "tuning": ["E2", "A2", "D3", "G3", "B3", "E4"],
  "capo": 0,
  "tempo": 120,
  "timeSignature": [4, 4],
  "shapes": {
    "Em": {
      "name": "0-2-2",
      "notes": [{ "s": 3, "f": 0 }, { "s": 2, "f": 0 }, { "s": 1, "f": 0 }]
    }
  },
  "bars": [
    {
      "number": 1,
      "chord": "Em",
      "events": [
        { "dur": 4, "shape": "Em", "stroke": "down" },
        { "dur": 8, "notes": [{ "s": 1, "f": 3, "vibrato": true }], "stroke": "up" },
        { "dur": 8, "notes": [{ "s": 1, "f": 3, "tie": true }] },
        { "dur": 2, "rest": true }
      ]
    }
  ],
  "sections": [{ "name": "Intro", "fromBar": 1, "toBar": 1 }],
  "suggestedGroups": [{ "name": "Intro", "bars": [1], "note": "Practice slowly at 70%" }],
  "review": { "uncertain": [] },
  "source": { "kind": "songsterr-screenshot" }
}`;
}

/**
 * Generates a concise follow-up message listing validation errors so an AI chat
 * can repair rhythmic or schema mistakes in one turn.
 */
export function buildAiFixPrompt(errors: readonly ValidationIssue[]): string {
  const lines = errors.slice(0, 15).map((err) => `- [${err.path}] ${err.message}`);
  const extra = errors.length > 15 ? `\n...and ${errors.length - 15} more error(s).` : '';
  return `The JSON you generated failed Tab Studio validation with these errors:\n${lines.join('\n')}${extra}\n\nPlease fix every bar duration sum (960 ticks per quarter note; 3840 ticks per 4/4 bar) and schema issue, and return ONLY the corrected raw JSON.`;
}
