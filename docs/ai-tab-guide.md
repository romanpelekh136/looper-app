# Adding Songs to Tab Studio (Guitar Pro & AI Guide)

Tab Studio can play and synchronize **any song** once its guitar part is saved as a validated `<slug>.tab.json` file.

- **`tabs/<slug>.tab.json`** stores the musical content (tuning, tempo, chords, bars, rhythms, techniques).
- **`tabs/<slug>.studio.json`** is managed automatically by the desktop app (audio sync points, custom practice groups, mixer volumes, selected chord fingerings).

You do **not** have to write JSON by hand. For full songs, import a Guitar Pro file directly; for short riffs or YouTube lesson screenshots, use AI.

---

## Method 1: Guitar Pro / MusicXML Import (Fastest for Full Songs)

For complete songs, importing a Guitar Pro file (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`, or MusicXML `.xml` / `.mxl`) converts all bars, rhythms, bends, slides, and tunings in one step.

### Where to find free Guitar Pro files
- **Ultimate Guitar** (`ultimate-guitar.com`): search for a song, pick a community-submitted **"Guitar Pro"** version (not "Official"), scroll to the bottom above the comments, and click **Download**.
- **GuitarProTabs.org** (`guitarprotabs.org`): free community directory of `.gp3` / `.gp4` / `.gp5` / `.gpx` files.
- **GProTab.net** (`gprotab.net`): free archive of community Guitar Pro tabs.
- **TuxGuitar / MuseScore**: export any tab you edit to `.gp5` or MusicXML.

### Combining Lead + Rhythm into One Guitar Part
Many Guitar Pro files split a song into separate `Lead Guitar` and `Rhythm Guitar` tracks, even when one guitarist plays both parts live:
1. Open **Tab Studio -> Add Song -> 1. Guitar Pro (.gp)** and drop or select your `.gp3`–`.gp` / `.gpx` file.
2. Choose **Combine into 1 Guitar (Lead + Rhythm)** and select your **Primary** (Lead) and **Fill** (Rhythm) tracks.
3. Wherever Primary rests, Fill is inserted automatically. On bars where both tracks play (marked with an amber dot), click any bar or section button in the Bar Map to switch `P` (Primary) <-> `F` (Fill).
4. Click **Save & Open Tab**.

---

## Method 2: Web AI (Gemini, ChatGPT, Claude) - Best for Riffs & Tab Screenshots

1. **Capture screenshots** of the guitar tab bars you want to learn (`Win + Shift + S` on Windows). Tip: 2 to 5 sharp high-resolution screenshots of a full 1-guitar tab sheet (MuseScore, Songsterr, PDF, or a YouTube tab video) work cleanly in a single turn with low token cost.
2. In the app, open **Tab Studio -> Add Song -> 3. Create with AI**.
3. Optionally fill in **Song Title**, **Artist**, **Track**, and **Bars**, then click **Copy AI Prompt**.
4. Paste the prompt **together with your screenshots** into **Gemini**, **ChatGPT**, or **Claude**, copy the generated JSON, and paste it into **2. Tab JSON (File / Paste)**:
   - Tab Studio validates the JSON and checks every bar's tick math (`960` ticks per quarter note) live as you paste.
   - If the AI made a rhythm mistake, click **Copy Fix Prompt for AI**, send it back to the chat, and paste the fixed JSON.
   - Once green, click **Save & Open Tab**.

---

## Method 3: AI Coding Agents (`GEMINI.md` / Gemini CLI / Antigravity / Claude Code)

If you run the repository locally with an AI coding agent (such as Gemini CLI, Antigravity, or Claude Code), you can teach the agent to write and validate `tabs/*.tab.json` files directly on disk.

### How `GEMINI.md` works

Tools like **Gemini CLI** and **Antigravity** automatically read a `GEMINI.md` file in the root of a repository at the start of every chat. Note that `GEMINI.md` and `tabs/` are listed in `.gitignore` so your personal songs and local agent rules stay private on your machine.

Create or append the following section to your local `GEMINI.md` (or paste it at the start of a new agent session):

```markdown
## Tab Studio Transcriptions
- Format specification: `docs/tab-format.md`
- Output directory: `tabs/<artist>-<song>.tab.json` (lowercase kebab-case `id` matching the filename).
- Never create or modify `tabs/*.studio.json` (managed solely by the desktop app).
- Always convert Songsterr / tab screenshots into exact symbolic durations (`dur`, `dots`, `tuplet`, `tie`) based on `960` ticks per quarter note (`3840` per 4/4 bar).
- Log any ambiguous fret, tie, dot, or bend in `review.uncertain` instead of guessing silently.
- Factor repeated chord grips into `shapes` (with optional `alternatives`) and repeated identical bars with `"repeatOf"`.
- Add practical `sections`, `suggestedGroups`, and `annotations`.
- After writing or updating any file, run `npm.cmd run tab:validate -- tabs/<slug>.tab.json` and fix all errors until it exits 0.
```

### CLI Validator

You can also validate any file manually from the project root:

```powershell
# Validate a single file
npm.cmd run tab:validate -- tabs/my-song.tab.json

# Validate all files in tabs/
npm.cmd run tab:validate
```

When you return to the **Tab Studio** desktop window, it automatically rescans `tabs/` on window focus (or click **Refresh**).

---

## Method 4: Importing a `.tab.json` File & Syncing with Audio

1. **Import a file:** In the **Tab Studio** hub, click **Add Song -> 2. Tab JSON (File / Paste)** (drag & drop, browse, or paste JSON from AI). Tab Studio validates it before saving it into your tabs folder.
2. **Try the built-in demo:** Click **Try Built-in Example Riff** on the Tab Studio home screen (or **Try Example Riff** in the **Add Song** dialog) to open a ready-to-play 4-bar practice riff (`Midnight Drive`).
3. **Practice navigation & seeking:** Drag the cycle scrubber bar below the bar selector, click any beat column in **Tablature View** (or any Hit Card) to jump and play from that exact moment, or press `←` / `→` / `Home` to step between bars or restart the cycle.
4. **Link real song audio:**
   - Open your song in **Sync Audio** (top bar of any opened tab).
   - Pick a cached YouTube track from your Looper library or browse any local `.mp3` / `.wav` / `.flac` / `.m4a` / `.mp4` file.
   - Set 2 bar markers (`2-Pt BPM`) or tap along (`Tap Beats`), then switch back to **Practice** to play along at `40%–100%` speed without changing pitch.
5. **Upgrade guitar sound (1-click SoundFont):**
   - Open **Sound & Mixer** in the Tab Studio toolbar and download **Studio Fender DI (~63 MB)** (or import any `.sf2` file from disk) to switch from the built-in Karplus-Strong physical model to multi-velocity sampled electric guitar through the tube amp & cabinet IR chain.
