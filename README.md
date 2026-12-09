# Guitar YouTube Looper & Tab Studio

A desktop Windows application for practicing guitar along with YouTube videos and interactive tablature:

- **Looper tab:** frame-accurate A–B looping on a calm waveform timeline, saved loops table, pitch-preserving playback speed control, keyboard seeking, built-in metronome, and an offline-capable local MP4 cache.
- **Tab Studio tab:** interactive horizontal guitar fretboard, proportional strum/hit cards, horizontal tablature, realistic SoundFont2 (`.sf2`) + physical-modeling electric guitar engine with tube amp & cabinet IR, and sample-accurate overlay sync against any cached YouTube video or local audio file.

![Guitar YouTube Looper - Blur: Charmless Man](docs/screenshot.png)

## Features

### Looper Tab
- **YouTube Download & Offline MP4 Cache**
  - Paste any YouTube link (`youtube.com/watch?v=...`, `youtu.be/...`, `shorts/...`, with optional `?t=` timestamp).
  - Downloads video & audio via `yt-dlp` + `ffmpeg` as hardware-friendly **MP4 (H.264 / AAC)** in `480p`, `720p` (default), or `1080p`.
  - Streams cached files through an embedded Rust **HTTP `206 Partial Content` (Byte-Range)** server on `127.0.0.1` for instant, glitch-free `B → A` seeking and full offline playback.
  - Auto-downloads `yt-dlp.exe` if missing and includes an in-app **Update yt-dlp** button.
- **Calm Waveform A–B Timeline & Zero-Delay Looping**
  - Dual-video pre-cued A–B loop engine (`0.1s` precision, minimum `0.5s` loop length) with cached Peak + RMS waveform display.
  - Adaptive time ruler, draggable **A** / **B** handles, timeline zoom (`Ctrl + Mouse Wheel`) with overview pan bar, and magnetic snapping (`10px` threshold, hold `Alt` to bypass).
  - Clear **Set A** / **Set B** buttons at playhead, manual timecode input (`mm:ss.d`, `mm:ss`, `h:mm:ss.d`, or raw seconds like `83.5`), and a floating **Fine-tune** popover (`±0.1s` / `±0.5s`) with zero layout shift.
- **Pitch-Preserving Speed Control & Metronome**
  - Compact transport speed control (`-` / `1.00x` / `+`) with quick presets (`0.5x`, `0.75x`, `0.85x`, `1x`, `1.25x`) and continuous `0.25x`–`2.00x` slider (`0.05x` steps, pitch preserved).
  - Compact top-bar Web Audio API metronome (`30–300 BPM`, `±1` / `±5` steppers, volume slider).
- **Favorites Library & Right-Side Saved Loops Table**
  - Save songs to your local library, search by song title or channel, and manage named A–B loops (`# | Name | A - B | Len`) with instant apply, double-click rename, update bounds, and delete.

### Tab Studio Tab
- **Tab Library Hub & Onboarding**
  - Dedicated home screen listing your `.tab.json` songs with search, bar/tempo badges, sync status, delete confirmation, and a **Load Example Riff** demo for instant zero-setup testing.
  - Built-in **Add Song** dialog supporting:
    1. **Guitar Pro & MusicXML Import (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`, `.xml`, `.mxl`)** with a **1-Guitar Arrangement Combiner (Lead + Rhythm)** that auto-fills Lead rests with Rhythm and lets you toggle individual bars or sections before saving.
    2. **Tab JSON (File / Paste)** with live rhythm validation and markdown code-fence unwrapping.
    3. **Create with AI** prompt generator for short riffs or PDF/YouTube screenshot lessons.
- **Interactive Guitar Fretboard, Hit Strip & Tablature**
  - Realistic horizontal fretboard showing exact finger dots, pearloid inlays, open strings at the nut, capo bar, chord-shape anchor rings, and color-coded down/up strokes.
  - Large proportional **Hit Strip** cards showing string indicators, fret numbers, chord names, pick direction (`↓ Down` / `↑ Up`), and technique badges (`VIB ~`, `BEND`, `PM`, `RING`). Click any card or beat in **Tablature View** to jump and play from that exact position, or scrub across bars with the cycle timeline bar.
  - Switch seamlessly between **Fretboard + Hits**, **Tablature**, or **Both**, and loop any combination of bars (including non-contiguous bars and saved practice groups).
- **Guitar Sound Engine (`.sf2` SoundFont + Physical Modeling + Tube Amp)**
  - Supports **SoundFont2 (`.sf2`)** electric guitar sampling with 1-click download for Studio Fender DI / Clean / GeneralUser GS or importing custom `.sf2` files from disk, plus an upgraded Karplus-Strong physical-modeling synth fallback.
  - Multi-stage 12AX7 tube preamp waveshaping (`Clean`, `Crunch`, `Distortion`), real cabinet impulse responses (`1x12` / `4x12`), chorus, and studio room reverb.
- **Original Track Overlay & Zoomable Waveform Sync**
  - Link any cached YouTube song or local audio file (`.mp3`, `.wav`, `.flac`, `.m4a`, `.mp4`), align bars with 2-point BPM detection, tap-to-beat (`T`), onset snapping (`±60ms`), and draggable bar markers.
  - Renders only the active practice region via `ffmpeg` + `rubberband` (`40%–100%` speed, pitch preserved) into FLAC for sample-accurate alignment with stereo split (`Track L / Guitar R`).

### Backup & Cache Management
- Atomic JSON persistence under `%APPDATA%\GuitarLooper\`.
- Export and import library backups as `.json` with **Merge** or **Replace** modes.
- Inspect disk cache usage (Favorites vs. Temporary) and clear temporary files or the entire cache without deleting saved songs or loops.

### Keyboard Shortcuts
- `Space`: Play / Pause (works in both **Looper** and **Tab Studio**; automatically ignored while typing or when dialogs are open)
- `←` / `→`: Seek `±1s` (`Shift`: `±5s`, `Ctrl`: `±0.1s`) in **Looper**, or jump to the previous / next bar in **Tab Studio -> Practice**
- `Home`: Restart the active loop cycle from bar 1 in **Tab Studio -> Practice**
- `T` / `M`: Tap bar starts / mark bar at playhead in **Tab Studio -> Sync Audio**

## Adding Any Song to Tab Studio (Guitar Pro or AI)

Tab Studio uses a clean, tick-exact JSON format (`*.tab.json`) so any song or partial riff can be imported or generated and validated before playback:

- **Full songs (fastest):** Download a free community Guitar Pro file (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`) from **Ultimate Guitar** (community "Guitar Pro" tabs), **GuitarProTabs.org**, or **GProTab.net**, then drop it into **Tab Studio -> Add Song -> 1. Guitar Pro (.gp)**. If the file splits Lead and Rhythm across multiple tracks, enable **Combine into 1 Guitar (Lead + Rhythm)** to merge them into a single playable arrangement.
- **Short riffs & screenshots (AI):** Open **3. Create with AI**, copy the prompt, and paste it with tab screenshots into **Gemini**, **ChatGPT**, or **Claude**, then paste the returned JSON into **2. Tab JSON (File / Paste)**. If there are any rhythmic errors, click **Copy Fix Prompt for AI** to repair them in one turn.

For detailed instructions (including how to configure a local `GEMINI.md` for Gemini CLI / Antigravity / Claude Code), see:
- [AI & Guitar Pro Tab Guide](docs/ai-tab-guide.md)
- [Tab Format Specification (`*.tab.json`)](docs/tab-format.md)

## Tech Stack

- **Desktop Runtime:** Tauri v2 (Rust + Windows WebView2)
- **Frontend:** React 18, TypeScript, Vite, Lucide Icons
- **Media & Streaming:** `yt-dlp`, `ffmpeg`, embedded Rust HTTP `206` Byte-Range server
- **Audio:** Web Audio API (`AudioWorklet` Karplus-Strong, SoundFont2 sampler, ConvolverNode cabinet IR, lookahead metronome)
- **Testing:** Vitest (frontend pure logic) + `cargo test` (Rust backend)

## Prerequisites (Development)

- **Windows 10 / 11** with WebView2
- **Node.js** `v22+`
- **Rust** (`rustc` / `cargo`) + Microsoft C++ Build Tools
- **FFmpeg** available in `PATH` (or placed in `%APPDATA%\GuitarLooper\bin\`)

## Getting Started

```powershell
# Install frontend dependencies
npm.cmd install

# Run the Tauri desktop app in development mode
npm.cmd run tauri dev

# Build a release Windows installer / executable
npm.cmd run tauri build
```

> **PowerShell note:** If Windows ExecutionPolicy blocks `npm.ps1`, run commands via `npm.cmd` / `npx.cmd`.

## Running Tests & Checks

```powershell
# TypeScript typecheck & frontend production build
npx.cmd tsc --noEmit
npm.cmd run build

# Frontend unit tests (Vitest)
npm.cmd test -- --run

# Validate Tab Studio JSON files
npm.cmd run tab:validate

# Rust backend check & tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

## Local Data Storage

All application state and cached media are stored locally under `%APPDATA%\GuitarLooper\` (and `tabs/` in the repository during dev unless a custom folder is chosen in Settings):

- `library.json` - saved favorite songs and named A–B loops (`schemaVersion: 1`)
- `settings.json` - default video quality, player volume, tabs folder, and active SoundFont
- `tabs\*.tab.json` / `*.studio.json` - Tab Studio song charts and separate app-managed sync/practice state
- `soundfonts\*.sf2` - downloaded or imported SoundFont2 guitar banks
- `cache\<videoId>_<quality>.mp4` - cached MP4 videos for instant offline playback
- `bin\` - locally managed `yt-dlp.exe` / `ffmpeg.exe` binaries

## License

Released under the [MIT License](LICENSE).
