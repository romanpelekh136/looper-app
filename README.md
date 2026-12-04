# Guitar YouTube Looper

A desktop Windows application for practicing guitar along with YouTube videos: frame-accurate A–B looping on a calm waveform timeline, a classic zero-shift 3-column desktop interface with a dedicated right-side Saved Loops table, pitch-preserving playback speed control, keyboard arrow seeking, a built-in Web Audio metronome, and an offline-capable local MP4 cache.

![Guitar YouTube Looper - Blur: Charmless Man](docs/screenshot.png)

## Features

- **YouTube Download & Offline MP4 Cache**
  - Paste any YouTube link (`youtube.com/watch?v=...`, `youtu.be/...`, `shorts/...`, with optional `?t=` timestamp).
  - Downloads video & audio via `yt-dlp` + `ffmpeg` as hardware-friendly **MP4 (H.264 / AAC)** in `480p`, `720p` (default), or `1080p`.
  - Streams cached files through an embedded Rust **HTTP `206 Partial Content` (Byte-Range)** server on `127.0.0.1` for instant, glitch-free `B → A` seeking and full offline playback.
  - Auto-downloads `yt-dlp.exe` if missing and includes an in-app **Update yt-dlp** button.
- **Calm Waveform A–B Timeline & Zero-Delay Looping**
  - Dual-video pre-cued A–B loop engine (`0.1s` precision, minimum `0.5s` loop length) with cached Peak + RMS waveform display.
  - Adaptive time ruler, draggable **A** / **B** handles, timeline zoom (`Ctrl + Mouse Wheel`) with overview pan bar, and magnetic snapping (`10px` threshold, hold `Alt` to bypass).
  - Clear **Set A** / **Set B** buttons at playhead, manual timecode input (`mm:ss.d`, `mm:ss`, `h:mm:ss.d`, or raw seconds like `83.5`), and a floating **Fine-tune** popover (`±0.1s` / `±0.5s`) with zero layout shift.
- **Pitch-Preserving Speed Control**
  - Compact transport speed control (`-` / `1.00x` / `+`) with a floating popover for quick presets (`0.5x`, `0.75x`, `0.85x`, `1x`, `1.25x`) and continuous `0.25x`–`2.00x` slider (`0.05x` steps, pitch preserved).
- **Built-In Metronome**
  - Compact top-bar popover powered by a Web Audio API lookahead scheduler (`30–300 BPM`, `±1` / `±5` steppers, volume slider).
- **Favorites Library & Right-Side Saved Loops Table**
  - Save songs to your local library (with optional custom titles) and search by song title or channel.
  - Dedicated right-side **Saved Loops** table (`# | Name | A - B | Len`) with instant filter search, one-click apply, double-click rename, update bounds, and delete, scaling cleanly to dozens of loops per song.
- **Backup & Cache Management**
  - Atomic JSON persistence (`library.json`, `settings.json`) under `%APPDATA%\GuitarLooper\`.
  - Export and import library backups as `.json` with **Merge** (deduplicated by `youtubeId` / `loopId`) or **Replace** modes.
  - Inspect disk cache usage (Favorites vs. Temporary) and clear either temporary files or the entire cache without deleting saved songs or loops.
- **Keyboard Shortcuts**
  - `Space`: Play / Pause
  - `←` / `→`: Seek `±1s`
  - `Shift + ←` / `→`: Seek `±5s`
  - `Ctrl + ←` / `→`: Precision seek `±0.1s`
  - Automatically ignored while typing in input fields or while dialogs are open.

## Tech Stack

- **Desktop Runtime:** Tauri v2 (Rust + Windows WebView2)
- **Frontend:** React 18, TypeScript, Vite, Lucide Icons
- **Media & Streaming:** `yt-dlp`, `ffmpeg`, embedded Rust HTTP `206` Byte-Range server
- **Audio:** Web Audio API lookahead metronome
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

# Rust backend check & tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

## Local Data Storage

All application state and cached media are stored locally under `%APPDATA%\GuitarLooper\`:

- `library.json` — saved favorite songs and named A–B loops (`schemaVersion: 1`)
- `settings.json` — default video quality and player volume
- `cache\<videoId>_<quality>.mp4` — cached MP4 videos for instant offline playback
- `bin\` — locally managed `yt-dlp.exe` / `ffmpeg.exe` binaries
