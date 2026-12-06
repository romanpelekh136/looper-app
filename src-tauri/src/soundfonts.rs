use crate::media_server::{is_valid_soundfont_filename, MediaServer};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundFontEntry {
    pub file_name: String,
    pub size_bytes: u64,
    pub stream_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundFontPresetInfo {
    pub id: String,
    pub name: String,
    pub file_name: String,
    pub size_hint_mb: u32,
    pub installed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundFontListResponse {
    pub soundfonts_dir: String,
    pub installed: Vec<SoundFontEntry>,
    pub catalog: Vec<SoundFontPresetInfo>,
    pub active_file_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundFontDownloadProgress {
    pub preset_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f64>,
}

struct BuiltinPresetSpec {
    id: &'static str,
    name: &'static str,
    file_name: &'static str,
    size_hint_mb: u32,
    url: &'static str,
}

const BUILTIN_CATALOG: &[BuiltinPresetSpec] = &[BuiltinPresetSpec {
    id: "generaluser-gs",
    name: "GeneralUser GS (Guitar + Bass + Drums)",
    file_name: "GeneralUser-GS.sf2",
    size_hint_mb: 30,
    url: "https://github.com/mrbumpy409/GeneralUser-GS/raw/main/GeneralUser-GS.sf2",
}];

pub fn soundfonts_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("soundfonts")
}

pub fn validate_sf2_header(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"sfbk" {
        return Err("File does not have a valid SoundFont2 (RIFF/sfbk) header".to_string());
    }
    Ok(())
}

pub fn sanitize_sf2_filename(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("SoundFont filename is empty".to_string());
    }

    let cleaned: String = trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();

    let with_ext = if cleaned.to_ascii_lowercase().ends_with(".sf2") {
        cleaned
    } else {
        format!("{cleaned}.sf2")
    };

    if !is_valid_soundfont_filename(&with_ext) {
        return Err(format!("Invalid SoundFont filename: {with_ext}"));
    }

    Ok(with_ext)
}

pub fn list_soundfonts_in_dir(
    dir: &Path,
    media_server: &MediaServer,
    active_file_name: Option<&str>,
) -> Result<SoundFontListResponse, String> {
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("Failed to create soundfonts dir: {e}"))?;

    let mut installed = Vec::new();
    let entries = std::fs::read_dir(dir)
        .map_err(|e| format!("Failed to read soundfonts dir: {e}"))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if !is_valid_soundfont_filename(name) {
            continue;
        }
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        if size_bytes < 12 {
            continue;
        }
        installed.push(SoundFontEntry {
            file_name: name.to_string(),
            size_bytes,
            stream_url: media_server.soundfont_url(name),
        });
    }

    installed.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));

    let catalog = BUILTIN_CATALOG
        .iter()
        .map(|spec| SoundFontPresetInfo {
            id: spec.id.to_string(),
            name: spec.name.to_string(),
            file_name: spec.file_name.to_string(),
            size_hint_mb: spec.size_hint_mb,
            installed: installed.iter().any(|e| e.file_name == spec.file_name),
        })
        .collect();

    let resolved_active = active_file_name
        .filter(|name| installed.iter().any(|e| e.file_name == *name))
        .map(str::to_string);

    Ok(SoundFontListResponse {
        soundfonts_dir: dir.to_string_lossy().into_owned(),
        installed,
        catalog,
        active_file_name: resolved_active,
    })
}

pub async fn download_soundfont(
    app: &AppHandle,
    data_dir: &Path,
    media_server: &MediaServer,
    preset_id: &str,
) -> Result<SoundFontEntry, String> {
    let spec = BUILTIN_CATALOG
        .iter()
        .find(|s| s.id == preset_id)
        .ok_or_else(|| format!("Unknown SoundFont preset: {preset_id}"))?;

    let dir = soundfonts_dir(data_dir);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("Failed to create soundfonts dir: {e}"))?;

    let final_path = dir.join(spec.file_name);
    let tmp_path = dir.join(format!("{}.part", spec.file_name));
    let _ = tokio::fs::remove_file(&tmp_path).await;

    let client = Client::builder()
        .user_agent("GuitarLooper/0.3")
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    let response = client
        .get(spec.url)
        .send()
        .await
        .map_err(|e| format!("Download failed: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("Server returned HTTP {}", response.status()));
    }

    let total_bytes = response.content_length();
    let mut stream = response.bytes_stream();
    let mut file = tokio::fs::File::create(&tmp_path)
        .await
        .map_err(|e| format!("Failed to create temporary SoundFont file: {e}"))?;

    let mut downloaded_bytes: u64 = 0;
    let mut header_buf: Vec<u8> = Vec::with_capacity(12);
    let mut last_pct: i64 = -1;

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&tmp_path).await;
                return Err(format!("Network stream interrupted: {e}"));
            }
        };

        if header_buf.len() < 12 {
            let need = (12 - header_buf.len()).min(chunk.len());
            header_buf.extend_from_slice(&chunk[..need]);
            if header_buf.len() >= 12 {
                if let Err(err) = validate_sf2_header(&header_buf) {
                    drop(file);
                    let _ = tokio::fs::remove_file(&tmp_path).await;
                    return Err(err);
                }
            }
        }

        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(format!("Failed writing SoundFont: {e}"));
        }

        downloaded_bytes = downloaded_bytes.saturating_add(chunk.len() as u64);
        let percent = total_bytes.and_then(|tot| {
            if tot > 0 {
                Some((downloaded_bytes as f64 / tot as f64) * 100.0)
            } else {
                None
            }
        });

        let pct_bucket = percent.map(|p| p.floor() as i64).unwrap_or(-2);
        if pct_bucket != last_pct {
            last_pct = pct_bucket;
            let _ = app.emit(
                "soundfont-download-progress",
                SoundFontDownloadProgress {
                    preset_id: spec.id.to_string(),
                    downloaded_bytes,
                    total_bytes,
                    percent,
                },
            );
        }
    }

    if let Err(err) = validate_sf2_header(&header_buf) {
        drop(file);
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err(err);
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed flushing SoundFont: {e}"))?;
    drop(file);

    if final_path.exists() {
        let _ = tokio::fs::remove_file(&final_path).await;
    }
    tokio::fs::rename(&tmp_path, &final_path)
        .await
        .map_err(|e| format!("Failed saving SoundFont: {e}"))?;

    let _ = app.emit(
        "soundfont-download-progress",
        SoundFontDownloadProgress {
            preset_id: spec.id.to_string(),
            downloaded_bytes,
            total_bytes: Some(downloaded_bytes),
            percent: Some(100.0),
        },
    );

    Ok(SoundFontEntry {
        file_name: spec.file_name.to_string(),
        size_bytes: downloaded_bytes,
        stream_url: media_server.soundfont_url(spec.file_name),
    })
}

pub fn import_local_soundfont_to_dir(
    dir: &Path,
    media_server: &MediaServer,
    source_path: &Path,
) -> Result<SoundFontEntry, String> {
    if !source_path.is_file() {
        return Err(format!(
            "SoundFont file does not exist: {}",
            source_path.display()
        ));
    }

    let raw_name = source_path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Invalid SoundFont filename".to_string())?;
    let safe_name = sanitize_sf2_filename(raw_name)?;

    use std::io::Read;
    let mut f = std::fs::File::open(source_path)
        .map_err(|e| format!("Cannot open SoundFont file: {e}"))?;
    let mut header = [0u8; 12];
    f.read_exact(&mut header)
        .map_err(|_| "File is too small to be a valid .sf2 SoundFont".to_string())?;
    validate_sf2_header(&header)?;
    drop(f);

    std::fs::create_dir_all(dir)
        .map_err(|e| format!("Failed to create soundfonts dir: {e}"))?;

    let dest_path = dir.join(&safe_name);
    let tmp_path = dir.join(format!("{safe_name}.part"));
    let _ = std::fs::remove_file(&tmp_path);
    std::fs::copy(source_path, &tmp_path)
        .map_err(|e| format!("Failed copying SoundFont: {e}"))?;
    if dest_path.exists() {
        let _ = std::fs::remove_file(&dest_path);
    }
    std::fs::rename(&tmp_path, &dest_path)
        .map_err(|e| format!("Failed finalizing SoundFont copy: {e}"))?;

    let size_bytes = std::fs::metadata(&dest_path).map(|m| m.len()).unwrap_or(0);
    Ok(SoundFontEntry {
        file_name: safe_name.clone(),
        size_bytes,
        stream_url: media_server.soundfont_url(&safe_name),
    })
}

pub fn delete_soundfont_in_dir(dir: &Path, file_name: &str) -> Result<(), String> {
    if !is_valid_soundfont_filename(file_name) {
        return Err("Invalid SoundFont filename".to_string());
    }
    let target = dir.join(file_name);
    if target.is_file() {
        std::fs::remove_file(&target)
            .map_err(|e| format!("Failed deleting SoundFont: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn validates_sf2_riff_sfbk_header() {
        let mut valid = [0u8; 16];
        valid[0..4].copy_from_slice(b"RIFF");
        valid[8..12].copy_from_slice(b"sfbk");
        assert!(validate_sf2_header(&valid).is_ok());

        assert!(validate_sf2_header(b"<!DOCTYPE html>").is_err());
        assert!(validate_sf2_header(b"version https://git-lfs").is_err());
        assert!(validate_sf2_header(b"RIFF123").is_err());
    }

    #[test]
    fn sanitizes_soundfont_filenames() {
        assert_eq!(
            sanitize_sf2_filename("Fender Jaguar (DI).sf2").unwrap(),
            "Fender_Jaguar__DI_.sf2"
        );
        assert_eq!(sanitize_sf2_filename("custom").unwrap(), "custom.sf2");
        assert!(sanitize_sf2_filename("   ").is_err());
    }

    #[tokio::test]
    async fn lists_imports_and_deletes_soundfonts_in_dir() {
        let dir = tempdir().unwrap();
        let cache_dir = dir.path().join("cache");
        let sf_dir = dir.path().join("soundfonts");
        let server = MediaServer::start(cache_dir, sf_dir.clone()).await.unwrap();

        let src_valid = dir.path().join("My Guitar.sf2");
        let mut payload = vec![0u8; 64];
        payload[0..4].copy_from_slice(b"RIFF");
        payload[8..12].copy_from_slice(b"sfbk");
        std::fs::write(&src_valid, &payload).unwrap();

        let imported = import_local_soundfont_to_dir(&sf_dir, &server, &src_valid).unwrap();
        assert_eq!(imported.file_name, "My_Guitar.sf2");
        assert!(imported.stream_url.ends_with("/soundfont/{token}/My_Guitar.sf2") || imported.stream_url.contains("/soundfont/"));

        let listed = list_soundfonts_in_dir(&sf_dir, &server, Some("My_Guitar.sf2")).unwrap();
        assert_eq!(listed.installed.len(), 1);
        assert_eq!(listed.active_file_name.as_deref(), Some("My_Guitar.sf2"));
        assert_eq!(listed.catalog.len(), 1);
        assert!(!listed.catalog[0].installed);

        delete_soundfont_in_dir(&sf_dir, "My_Guitar.sf2").unwrap();
        let after = list_soundfonts_in_dir(&sf_dir, &server, Some("My_Guitar.sf2")).unwrap();
        assert!(after.installed.is_empty());
        assert_eq!(after.active_file_name, None);
    }
}
