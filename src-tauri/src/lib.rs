pub mod audio_render;
pub mod media_server;
pub mod soundfonts;
pub mod storage;
pub mod tabs;
pub mod waveform;
pub mod ytdlp;

use media_server::MediaServer;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use storage::{AppSettings, ImportLibraryResult, ImportMode, LibraryData, VideoQuality};
use tauri::{AppHandle, Manager, State};
use tokio::sync::Mutex;
use waveform::WaveformData;
use ytdlp::{
    BinariesStatus, CacheClearMode, CacheStats, DownloadManager, PrepareVideoResult,
    VideoMetadata,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub data_dir: String,
}

pub struct AppState {
    pub media_server: Arc<MediaServer>,
    pub downloads: DownloadManager,
    pub storage_lock: Mutex<()>,
}

fn load_favorite_ids(data_dir: &Path) -> Result<HashSet<String>, String> {
    let lib = storage::load_library(data_dir).map_err(|e| e.to_string())?;
    Ok(lib.songs.into_iter().map(|s| s.youtube_id).collect())
}

#[tauri::command]
fn get_app_info() -> Result<AppInfo, String> {
    let data_dir = storage::app_data_dir()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())?;

    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir,
    })
}

#[tauri::command]
async fn load_library(state: State<'_, AppState>) -> Result<LibraryData, String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    storage::load_library(&data_dir).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_library(state: State<'_, AppState>, library: LibraryData) -> Result<(), String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    storage::save_library(&data_dir, &library).map_err(|e| e.to_string())
}

#[tauri::command]
async fn load_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    storage::load_settings(&data_dir).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<(), String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    storage::save_settings(&data_dir, &settings).map_err(|e| e.to_string())
}

#[tauri::command]
async fn export_library(state: State<'_, AppState>, target_path: String) -> Result<usize, String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    storage::export_library_to_file(&data_dir, Path::new(&target_path)).map_err(|e| e.to_string())
}

#[tauri::command]
async fn import_library_file(
    state: State<'_, AppState>,
    source_path: String,
    mode: ImportMode,
) -> Result<ImportLibraryResult, String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    storage::import_library_from_file(&data_dir, PathBuf::from(source_path).as_path(), mode)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_binaries() -> Result<BinariesStatus, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    Ok(ytdlp::check_binaries(&data_dir).await)
}

#[tauri::command]
async fn update_ytdlp() -> Result<BinariesStatus, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    ytdlp::download_ytdlp_binary(&data_dir)
        .await
        .map_err(|e| e.to_string())?;
    Ok(ytdlp::check_binaries(&data_dir).await)
}

#[tauri::command]
async fn fetch_video_metadata(url: String) -> Result<VideoMetadata, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    ytdlp::fetch_video_metadata(&data_dir, &url)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn prepare_video(
    app: AppHandle,
    state: State<'_, AppState>,
    video_id: String,
    quality: VideoQuality,
) -> Result<PrepareVideoResult, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    ytdlp::prepare_video(
        &app,
        &data_dir,
        &state.media_server,
        &state.downloads,
        &video_id,
        quality,
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn cancel_download(state: State<'_, AppState>, video_id: String) -> Result<bool, String> {
    Ok(state.downloads.cancel(&video_id).await)
}

#[tauri::command]
async fn get_cache_stats() -> Result<CacheStats, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let favorites = load_favorite_ids(&data_dir)?;
    let cdir = ytdlp::cache_dir(&data_dir);
    ytdlp::compute_cache_stats(&cdir, &favorites).map_err(|e| e.to_string())
}

#[tauri::command]
async fn clear_cache(mode: CacheClearMode) -> Result<CacheStats, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let favorites = load_favorite_ids(&data_dir)?;
    let cdir = ytdlp::cache_dir(&data_dir);
    ytdlp::clear_cache_dir(&cdir, &favorites, mode).map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_cached_video(video_id: String) -> Result<u64, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let cdir = ytdlp::cache_dir(&data_dir);
    ytdlp::delete_cached_video_files(&cdir, &video_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_video_waveform(
    video_id: String,
    quality: VideoQuality,
) -> Result<Option<WaveformData>, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    waveform::generate_or_load_waveform(&data_dir, &video_id, quality)
        .await
        .map_err(|e| e.to_string())
}

fn resolve_current_tabs_dir(data_dir: &Path) -> Result<PathBuf, String> {
    let settings = storage::load_settings(data_dir).map_err(|e| e.to_string())?;
    Ok(tabs::resolve_tabs_dir(
        data_dir,
        settings.tabs_folder.as_deref(),
    ))
}

#[tauri::command]
async fn list_tab_projects(
    state: State<'_, AppState>,
) -> Result<tabs::TabProjectListResponse, String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let tabs_dir = resolve_current_tabs_dir(&data_dir)?;
    tabs::list_tab_projects_in_dir(&tabs_dir).map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_tab_project(
    state: State<'_, AppState>,
    file_name: String,
) -> Result<tabs::TabProjectFileResponse, String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let tabs_dir = resolve_current_tabs_dir(&data_dir)?;
    tabs::read_tab_project_in_dir(&tabs_dir, &file_name).map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_studio_state(
    state: State<'_, AppState>,
    tab_id: String,
) -> Result<Option<serde_json::Value>, String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let tabs_dir = resolve_current_tabs_dir(&data_dir)?;
    tabs::read_studio_state_in_dir(&tabs_dir, &tab_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn write_studio_state(
    state: State<'_, AppState>,
    tab_id: String,
    studio_state: serde_json::Value,
) -> Result<(), String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let tabs_dir = resolve_current_tabs_dir(&data_dir)?;
    tabs::write_studio_state_in_dir(&tabs_dir, &tab_id, &studio_state).map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_external_tab_file(source_path: String) -> Result<String, String> {
    tabs::read_external_tab_file_at_path(Path::new(&source_path)).map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_external_binary_file(source_path: String) -> Result<Vec<u8>, String> {
    tabs::read_external_binary_file_at_path(Path::new(&source_path)).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_tab_project(
    state: State<'_, AppState>,
    tab_id: String,
    raw_json: String,
) -> Result<tabs::TabFileSummary, String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let tabs_dir = resolve_current_tabs_dir(&data_dir)?;
    tabs::save_tab_project_in_dir(&tabs_dir, &tab_id, &raw_json).map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_tab_project(state: State<'_, AppState>, file_name: String) -> Result<(), String> {
    let _guard = state.storage_lock.lock().await;
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let tabs_dir = resolve_current_tabs_dir(&data_dir)?;
    tabs::delete_tab_project_in_dir(&tabs_dir, &file_name).map_err(|e| e.to_string())
}

#[tauri::command]
async fn render_practice_audio(
    state: State<'_, AppState>,
    source: audio_render::AudioSourceKind,
    start_sec: f64,
    end_sec: f64,
    speed: f64,
) -> Result<audio_render::RenderPracticeAudioResult, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    audio_render::render_practice_audio(
        &data_dir,
        &state.media_server,
        &source,
        start_sec,
        end_sec,
        speed,
    )
    .await
}

#[tauri::command]
async fn get_audio_overview(
    source: audio_render::AudioSourceKind,
) -> Result<waveform::AudioOverviewData, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    waveform::generate_or_load_audio_overview(&data_dir, &source).await
}

#[tauri::command]
async fn get_waveform_window(
    source: audio_render::AudioSourceKind,
    start_sec: f64,
    end_sec: f64,
    bins: usize,
) -> Result<waveform::WaveformWindowData, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    waveform::generate_waveform_window(&data_dir, &source, start_sec, end_sec, bins).await
}

#[tauri::command]
async fn list_soundfonts(
    state: State<'_, AppState>,
) -> Result<soundfonts::SoundFontListResponse, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let settings = storage::load_settings(&data_dir).map_err(|e| e.to_string())?;
    let sf_dir = soundfonts::soundfonts_dir(&data_dir);
    soundfonts::list_soundfonts_in_dir(
        &sf_dir,
        &state.media_server,
        settings.tab_soundfont.as_deref(),
    )
}

#[tauri::command]
async fn download_soundfont(
    app: AppHandle,
    state: State<'_, AppState>,
    preset_id: String,
) -> Result<soundfonts::SoundFontEntry, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    soundfonts::download_soundfont(&app, &data_dir, &state.media_server, &preset_id).await
}

#[tauri::command]
async fn import_local_soundfont(
    state: State<'_, AppState>,
    source_path: String,
) -> Result<soundfonts::SoundFontEntry, String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let sf_dir = soundfonts::soundfonts_dir(&data_dir);
    soundfonts::import_local_soundfont_to_dir(&sf_dir, &state.media_server, Path::new(&source_path))
}

#[tauri::command]
async fn delete_soundfont(file_name: String) -> Result<(), String> {
    let data_dir = storage::app_data_dir().map_err(|e| e.to_string())?;
    let sf_dir = soundfonts::soundfonts_dir(&data_dir);
    soundfonts::delete_soundfont_in_dir(&sf_dir, &file_name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());

    builder
        .setup(|app| {
            let data_dir = storage::app_data_dir()?;
            let cdir = ytdlp::cache_dir(&data_dir);
            let sfdir = soundfonts::soundfonts_dir(&data_dir);
            let media_server = tauri::async_runtime::block_on(MediaServer::start(cdir, sfdir))?;
            app.manage(AppState {
                media_server: Arc::new(media_server),
                downloads: DownloadManager::default(),
                storage_lock: Mutex::new(()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            load_library,
            save_library,
            load_settings,
            save_settings,
            export_library,
            import_library_file,
            check_binaries,
            update_ytdlp,
            fetch_video_metadata,
            prepare_video,
            cancel_download,
            get_cache_stats,
            clear_cache,
            delete_cached_video,
            get_video_waveform,
            list_tab_projects,
            read_tab_project,
            read_studio_state,
            write_studio_state,
            read_external_tab_file,
            read_external_binary_file,
            save_tab_project,
            delete_tab_project,
            render_practice_audio,
            get_audio_overview,
            get_waveform_window,
            list_soundfonts,
            download_soundfont,
            import_local_soundfont,
            delete_soundfont
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
