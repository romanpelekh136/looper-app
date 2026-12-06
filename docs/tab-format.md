# Tab Studio Project Format (`*.tab.json`)

Tab Studio stores each song's musical content in `tabs/<slug>.tab.json`.
App-managed state (audio sync points, custom practice groups, mixer levels, selected fingering alternatives) lives separately in `tabs/<slug>.studio.json` so agents/users and the desktop app never overwrite each other.

Validate any file with:

```powershell
npm.cmd run tab:validate -- tabs/<slug>.tab.json
```

Or validate every `tabs/*.tab.json` file at once:

```powershell
npm.cmd run tab:validate
```

---

## Top-Level Fields

| Field | Required | Description |
|---|---|---|
| `schemaVersion` | Yes | Must be `1`. |
| `id` | Yes | Lowercase kebab-case slug matching the filename (`<id>.tab.json`). |
| `title` | Yes | Song title. |
| `artist` | Yes | Artist / band name. |
| `track` | Yes | `{ "name": "Rhythm Guitar", "tone": "crunch" \| "clean" }`. |
| `audio` | No | `{ "youtubeId"?: "<11-char ID>", "localFile"?: "<filename>" }`. |
| `tuning` | Yes | Array of 4 to 8 pitch names from lowest string to highest, e.g. `["E2", "A2", "D3", "G3", "B3", "E4"]` (index `length - 1` is string `1`, high `e`). |
| `capo` | No | Integer `0..12` (defaults to `0`). |
| `tempo` | Yes | Nominal BPM (`20..300`). |
| `timeSignature` | Yes | `[numerator, denominator]`, e.g. `[4, 4]`, `[3, 4]`, `[6, 8]`, `[7, 8]`. Denominator must be `2`, `4`, `8`, or `16`. |
| `shapes` | No | Named chord shapes (`Record<string, ChordShape>`). |
| `bars` | Yes | Non-empty array of bars with strictly increasing positive `number`. Partial excerpts (e.g. bars `53..59`) are valid. |
| `sections` | No | Named ranges `{ "name": string, "fromBar": number, "toBar": number }`. |
| `suggestedGroups` | No | Practice chunks `{ "name": string, "bars": number[], "note"?: string }`. |
| `annotations` | No | Practice notes `{ "bars": number[], "text": string, "source"?: "ai" \| "user" }`. |
| `review` | No | `{ "uncertain"?: [{ "bar": number, "event"?: number, "text": string }], "verifiedBars"?: number[] }`. |
| `source` | No | `{ "kind": "songsterr-screenshot" \| "songsterr-url" \| "manual" \| "gp-import" \| "prototype", "url"?: string, "createdAt"?: string, "updatedAt"?: string }`. |

---

## Exact Tick Math (`TICKS_PER_QUARTER = 960`)

Every rhythmic event resolves to an exact integer tick count (`TICKS_PER_WHOLE = 3840`):

| `dur` | Meaning | Base ticks | `dots: 1` | `dots: 2` | `tuplet: 3` | `tuplet: 5` | `tuplet: 6` |
|---|---|---|---|---|---|---|---|
| `1` | Whole | 3840 | 5760 | 6720 | 2560 | 3072 | 2560 |
| `2` | Half | 1920 | 2880 | 3360 | 1280 | 1536 | 1280 |
| `4` | Quarter | 960 | 1440 | 1680 | 640 | 768 | 640 |
| `8` | Eighth | 480 | 720 | 840 | 320 | 384 | 320 |
| `16` | 16th | 240 | 360 | 420 | 160 | 192 | 160 |
| `32` | 32nd | 120 | 180 | 210 | 80 | 96 | 80 |

The sum of event ticks in every bar must exactly equal `numerator * (3840 / denominator)` (for `4/4`, `3840` ticks = `4` beats).

---

## Bars, Events, Shapes, and Ties

### Bars (`bars[]`)
Each bar has a unique, strictly increasing `number` (`>= 1`), optional `chord`, optional `timeSignature` / `tempo` override (carries forward to subsequent bars), and **either**:
- `events`: non-empty array of rhythmic events, **or**
- `repeatOf`: bar number of an earlier bar in the file whose events (and default `chord`) are reused.

### Events (`events[]`)
- `dur`: `1 | 2 | 4 | 8 | 16 | 32`
- `dots`: `0 | 1 | 2` (default `0`)
- `tuplet`: `3 | 5 | 6` (triplet, quintuplet, sextuplet)
- `rest`: `true` for rests (cannot specify `notes`, `shape`, or `strings`)
- `stroke`: `"down" | "up"`
- `notes` OR `shape` (+ optional `strings` subset):
  - `notes`: `[{ "s": 1..6, "f": 0..24, "tie"?: true, "bend"?: { "semitones": 1, "release"?: false }, "slide"?: "up"|"down"|"into-up"|"into-down"|"out-up"|"out-down", "hammer"?: true, "pull"?: true, "vibrato"?: true, "palmMute"?: true, "ghost"?: true, "dead"?: true, "letRing"?: true, "accent"?: true, "harmonic"?: true }]` (`"harmonic": true` represents natural harmonics such as `◇7` / `◇5`).
  - `shape`: key from `shapes`, optionally filtered by `strings` (e.g. `"shape": "F", "strings": [1, 2]`).
- Event-level shorthands (`tie`, `vibrato`, `bend`, `palmMute`, `letRing`, `accent`, `slide`) propagate to all notes in that event unless overridden on an individual note.

### Ties and Irregular Holds
When a note holds across a rhythmic boundary (including across contiguous bars `N -> N + 1`), split it into standard rhythmic values and set `"tie": true` on the continuation event (or on the tied note inside `notes[]`):

```json
[
  { "dur": 8, "shape": "F", "strings": [3], "stroke": "down" },
  { "dur": 4, "dots": 1, "shape": "F", "strings": [1, 2], "stroke": "up" },
  { "dur": 4, "tuplet": 3, "shape": "F", "strings": [1, 2], "tie": true },
  { "dur": 8, "tuplet": 3, "shape": "F", "strings": [3, 2], "stroke": "down" },
  { "dur": 4, "shape": "F", "strings": [1, 2], "stroke": "up" }
]
```

Here `1440 + 640 = 2080` ticks (`2.17` beats) plays as one sustained chord without re-picking, while keeping every bar exact to the tick.

---

## Complete Example

```json
{
  "schemaVersion": 1,
  "id": "example-riff",
  "title": "Example Riff",
  "artist": "Demo Band",
  "track": { "name": "Lead Guitar", "tone": "clean" },
  "tuning": ["E2", "A2", "D3", "G3", "B3", "E4"],
  "capo": 0,
  "tempo": 100,
  "timeSignature": [4, 4],
  "shapes": {
    "Em": {
      "name": "0-0-0",
      "notes": [{ "s": 3, "f": 0 }, { "s": 2, "f": 0 }, { "s": 1, "f": 0 }]
    }
  },
  "bars": [
    {
      "number": 1,
      "chord": "Em",
      "events": [
        { "dur": 2, "shape": "Em", "stroke": "down" },
        { "dur": 4, "notes": [{ "s": 1, "f": 3, "vibrato": true }], "stroke": "up" },
        { "dur": 4, "rest": true }
      ]
    },
    { "number": 2, "repeatOf": 1 }
  ]
}
```
