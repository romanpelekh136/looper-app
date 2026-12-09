import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import type {
  AppInfo,
  AppSettings,
  BinariesStatus,
  CacheClearMode,
  CacheStats,
  DownloadProgress,
  ImportLibraryResult,
  ImportMode,
  LibraryData,
  PrepareVideoResult,
  VideoMetadata,
  VideoQuality,
  WaveformData,
} from '../types';
import type {
  AudioOverviewData,
  AudioSourceKind,
  RenderPracticeAudioResult,
  SoundFontDownloadProgress,
  SoundFontEntry,
  SoundFontListResponse,
  StudioState,
  TabFileSummary,
  TabProjectFileResponse,
  TabProjectListResponse,
  WaveformWindowData,
} from '../types/tab';

export function isTauriRuntime(): boolean {
  return isTauri() || (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window);
}

export async function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>('get_app_info');
}

export async function loadLibrary(): Promise<LibraryData> {
  return invoke<LibraryData>('load_library');
}

export async function saveLibrary(library: LibraryData): Promise<void> {
  return invoke<void>('save_library', { library });
}

export async function loadSettings(): Promise<AppSettings> {
  return invoke<AppSettings>('load_settings');
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  return invoke<void>('save_settings', { settings });
}

export async function exportLibraryToPath(targetPath: string): Promise<number> {
  return invoke<number>('export_library', { targetPath });
}

export async function importLibraryFromPath(
  sourcePath: string,
  mode: ImportMode,
): Promise<ImportLibraryResult> {
  return invoke<ImportLibraryResult>('import_library_file', {
    sourcePath,
    mode,
  });
}

export async function pickExportLibraryPath(): Promise<string | null> {
  const selected = await save({
    title: 'Export Library (JSON)',
    defaultPath: 'guitar-looper-library.json',
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  });
  return selected ?? null;
}

export async function pickImportLibraryPath(): Promise<string | null> {
  const selected = await open({
    title: 'Import Library (JSON)',
    multiple: false,
    directory: false,
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  });
  if (Array.isArray(selected)) {
    return selected[0] ?? null;
  }
  return selected ?? null;
}

export async function checkBinaries(): Promise<BinariesStatus> {
  return invoke<BinariesStatus>('check_binaries');
}

export async function updateYtdlp(): Promise<BinariesStatus> {
  return invoke<BinariesStatus>('update_ytdlp');
}

export async function fetchVideoMetadata(url: string): Promise<VideoMetadata> {
  return invoke<VideoMetadata>('fetch_video_metadata', { url });
}

export async function prepareVideo(
  videoId: string,
  quality: VideoQuality,
): Promise<PrepareVideoResult> {
  return invoke<PrepareVideoResult>('prepare_video', { videoId, quality });
}

export async function cancelDownload(videoId: string): Promise<boolean> {
  return invoke<boolean>('cancel_download', { videoId });
}

export async function getCacheStats(): Promise<CacheStats> {
  return invoke<CacheStats>('get_cache_stats');
}

export async function clearCache(mode: CacheClearMode): Promise<CacheStats> {
  return invoke<CacheStats>('clear_cache', { mode });
}

export async function deleteCachedVideo(videoId: string): Promise<number> {
  return invoke<number>('delete_cached_video', { videoId });
}

export async function getVideoWaveform(
  videoId: string,
  quality: VideoQuality,
): Promise<WaveformData | null> {
  return invoke<WaveformData | null>('get_video_waveform', { videoId, quality });
}

export async function onDownloadProgress(
  handler: (progress: DownloadProgress) => void,
): Promise<UnlistenFn> {
  return listen<DownloadProgress>('download-progress', (event) => {
    handler(event.payload);
  });
}

export async function listTabProjects(): Promise<TabProjectListResponse> {
  return invoke<TabProjectListResponse>('list_tab_projects');
}

export async function readTabProject(fileName: string): Promise<TabProjectFileResponse> {
  return invoke<TabProjectFileResponse>('read_tab_project', { fileName });
}

export async function readStudioState(tabId: string): Promise<StudioState | null> {
  return invoke<StudioState | null>('read_studio_state', { tabId });
}

export async function writeStudioState(
  tabId: string,
  studioState: StudioState,
): Promise<void> {
  return invoke<void>('write_studio_state', { tabId, studioState });
}

export async function pickTabFile(): Promise<string | null> {
  const selected = await open({
    title: 'Import Tab Studio File (.tab.json)',
    directory: false,
    multiple: false,
    filters: [{ name: 'Tab Studio JSON', extensions: ['json'] }],
  });
  if (Array.isArray(selected)) {
    return selected[0] ?? null;
  }
  return selected ?? null;
}

export async function readExternalTabFile(sourcePath: string): Promise<string> {
  return invoke<string>('read_external_tab_file', { sourcePath });
}

export async function pickGuitarProFile(): Promise<string | null> {
  const selected = await open({
    title: 'Select Guitar Pro or MusicXML File',
    directory: false,
    multiple: false,
    filters: [
      {
        name: 'Guitar Pro / MusicXML',
        extensions: ['gp3', 'gp4', 'gp5', 'gpx', 'gp', 'xml', 'mxl', 'musicxml'],
      },
    ],
  });
  if (Array.isArray(selected)) {
    return selected[0] ?? null;
  }
  return selected ?? null;
}

export async function readExternalBinaryFile(sourcePath: string): Promise<Uint8Array> {
  const bytes = await invoke<number[]>('read_external_binary_file', { sourcePath });
  return new Uint8Array(bytes);
}

export async function saveTabProject(
  tabId: string,
  rawJson: string,
): Promise<TabFileSummary> {
  return invoke<TabFileSummary>('save_tab_project', { tabId, rawJson });
}

export async function deleteTabProject(fileName: string): Promise<void> {
  return invoke<void>('delete_tab_project', { fileName });
}

export async function pickTabsFolder(): Promise<string | null> {
  const selected = await open({
    title: 'Select Tab Studio Folder',
    directory: true,
    multiple: false,
  });
  if (Array.isArray(selected)) {
    return selected[0] ?? null;
  }
  return selected ?? null;
}

export async function renderPracticeAudio(
  source: AudioSourceKind,
  startSec: number,
  endSec: number,
  speed: number,
): Promise<RenderPracticeAudioResult> {
  return invoke<RenderPracticeAudioResult>('render_practice_audio', {
    source,
    startSec,
    endSec,
    speed,
  });
}

export async function getAudioOverview(
  source: AudioSourceKind,
): Promise<AudioOverviewData> {
  return invoke<AudioOverviewData>('get_audio_overview', { source });
}

export async function getWaveformWindow(
  source: AudioSourceKind,
  startSec: number,
  endSec: number,
  bins: number,
): Promise<WaveformWindowData> {
  return invoke<WaveformWindowData>('get_waveform_window', {
    source,
    startSec,
    endSec,
    bins,
  });
}

export async function pickLocalAudioFile(): Promise<string | null> {
  const selected = await open({
    title: 'Select Original Song Audio',
    directory: false,
    multiple: false,
    filters: [
      {
        name: 'Audio / Video',
        extensions: ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac', 'mp4', 'webm'],
      },
    ],
  });
  if (Array.isArray(selected)) {
    return selected[0] ?? null;
  }
  return selected ?? null;
}

export async function listSoundfonts(): Promise<SoundFontListResponse> {
  return invoke<SoundFontListResponse>('list_soundfonts');
}

export async function downloadSoundfont(presetId: string): Promise<SoundFontEntry> {
  return invoke<SoundFontEntry>('download_soundfont', { presetId });
}

export async function importLocalSoundfont(sourcePath: string): Promise<SoundFontEntry> {
  return invoke<SoundFontEntry>('import_local_soundfont', { sourcePath });
}

export async function deleteSoundfont(fileName: string): Promise<void> {
  return invoke<void>('delete_soundfont', { fileName });
}

export async function pickSoundfontFile(): Promise<string | null> {
  const selected = await open({
    title: 'Select Guitar SoundFont (.sf2)',
    directory: false,
    multiple: false,
    filters: [{ name: 'SoundFont 2', extensions: ['sf2', 'SF2'] }],
  });
  if (Array.isArray(selected)) {
    return selected[0] ?? null;
  }
  return selected ?? null;
}

export async function onSoundfontDownloadProgress(
  handler: (progress: SoundFontDownloadProgress) => void,
): Promise<UnlistenFn> {
  return listen<SoundFontDownloadProgress>('soundfont-download-progress', (event) => {
    handler(event.payload);
  });
}
