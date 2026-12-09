use crate::media_server::{is_valid_soundfont_filename, MediaServer};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchiveKind {
    DirectSf2,
    SevenZip,
}

struct BuiltinPresetSpec {
    id: &'static str,
    name: &'static str,
    file_name: &'static str,
    size_hint_mb: u32,
    url: &'static str,
    archive_kind: ArchiveKind,
}

const BUILTIN_CATALOG: &[BuiltinPresetSpec] = &[
    BuiltinPresetSpec {
        id: "freepats-fender-direct",
        name: "Fender Electric Guitar DI - Studio Full (Best for Amp)",
        file_name: "FreePats-Fender-DI-Full.sf2",
        size_hint_mb: 63,
        url: "https://github.com/freepats/electric-guitar-FSBS-direct/releases/download/2022-09-11/EGuitarFSBS-direct-SF2-20220911.7z",
        archive_kind: ArchiveKind::SevenZip,
    },
    BuiltinPresetSpec {
        id: "freepats-fender-clean-full",
        name: "Fender Electric Guitar Clean - Full Multi-Velocity",
        file_name: "FreePats-Fender-Clean-Full.sf2",
        size_hint_mb: 135,
        url: "https://github.com/freepats/electric-guitar-FSBS-clean/releases/download/2026-08-07/EGuitarFSBS-clean-SF2-20260807.7z",
        archive_kind: ArchiveKind::SevenZip,
    },
    BuiltinPresetSpec {
        id: "freepats-fender-clean",
        name: "Fender Electric Guitar (Compact)",
        file_name: "FreePats-Fender-Electric.sf2",
        size_hint_mb: 7,
        url: "https://github.com/freepats/electric-guitar-FSBS-clean/releases/download/2026-08-07/EGuitarFSBS-clean-bridge-small-SF2-20260807.7z",
        archive_kind: ArchiveKind::SevenZip,
    },
    BuiltinPresetSpec {
        id: "generaluser-gs",
        name: "GeneralUser GS (GM Guitar + Bass + Drums)",
        file_name: "GeneralUser-GS.sf2",
        size_hint_mb: 30,
        url: "https://github.com/mrbumpy409/GeneralUser-GS/raw/main/GeneralUser-GS.sf2",
        archive_kind: ArchiveKind::DirectSf2,
    },
];

pub fn soundfonts_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("soundfonts")
}

pub fn validate_sf2_header(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"sfbk" {
        return Err("File does not have a valid SoundFont2 (RIFF/sfbk) header".to_string());
    }
    Ok(())
}

pub fn validate_7z_header(bytes: &[u8]) -> Result<(), String> {
    const SEVEN_ZIP_MAGIC: &[u8; 6] = b"7z\xBC\xAF\x27\x1C";
    if bytes.len() < 6 || &bytes[0..6] != SEVEN_ZIP_MAGIC {
        return Err("File does not have a valid 7z archive header".to_string());
    }
    Ok(())
}

pub fn find_first_sf2_recursive(dir: &Path) -> Option<PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;
    let mut subdirs = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
                if ext.eq_ignore_ascii_case("sf2") {
                    return Some(path);
                }
            }
        } else if path.is_dir() {
            subdirs.push(path);
        }
    }

    subdirs.sort();
    for subdir in subdirs {
        if let Some(found) = find_first_sf2_recursive(&subdir) {
            return Some(found);
        }
    }
    None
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
    let tmp_path = match spec.archive_kind {
        ArchiveKind::DirectSf2 => dir.join(format!("{}.part", spec.file_name)),
        ArchiveKind::SevenZip => dir.join(format!("{}.7z.part", spec.file_name)),
    };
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

    let required_header_len = match spec.archive_kind {
        ArchiveKind::DirectSf2 => 12,
        ArchiveKind::SevenZip => 6,
    };
    let mut downloaded_bytes: u64 = 0;
    let mut header_buf: Vec<u8> = Vec::with_capacity(required_header_len);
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

        if header_buf.len() < required_header_len {
            let need = (required_header_len - header_buf.len()).min(chunk.len());
            header_buf.extend_from_slice(&chunk[..need]);
            if header_buf.len() >= required_header_len {
                let header_res = match spec.archive_kind {
                    ArchiveKind::DirectSf2 => validate_sf2_header(&header_buf),
                    ArchiveKind::SevenZip => validate_7z_header(&header_buf),
                };
                if let Err(err) = header_res {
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
        let max_dl_pct = match spec.archive_kind {
            ArchiveKind::DirectSf2 => 99.0,
            ArchiveKind::SevenZip => 95.0,
        };
        let percent = total_bytes.and_then(|tot| {
            if tot > 0 {
                Some(((downloaded_bytes as f64 / tot as f64) * max_dl_pct).min(max_dl_pct))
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

    let final_header_res = match spec.archive_kind {
        ArchiveKind::DirectSf2 => validate_sf2_header(&header_buf),
        ArchiveKind::SevenZip => validate_7z_header(&header_buf),
    };
    if let Err(err) = final_header_res {
        drop(file);
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err(err);
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed flushing SoundFont: {e}"))?;
    drop(file);

    let final_size_bytes: u64 = match spec.archive_kind {
        ArchiveKind::DirectSf2 => {
            if final_path.exists() {
                let _ = tokio::fs::remove_file(&final_path).await;
            }
            tokio::fs::rename(&tmp_path, &final_path)
                .await
                .map_err(|e| format!("Failed saving SoundFont: {e}"))?;
            downloaded_bytes
        }
        ArchiveKind::SevenZip => {
            let extract_dir = dir.join(format!(".extract_{}", Uuid::new_v4()));
            if let Err(e) = tokio::fs::create_dir_all(&extract_dir).await {
                let _ = tokio::fs::remove_file(&tmp_path).await;
                return Err(format!("Failed creating extraction folder: {e}"));
            }

            let tar_bin = if cfg!(windows) { "tar.exe" } else { "tar" };
            let mut cmd = tokio::process::Command::new(tar_bin);
            cmd.arg("-xf").arg(&tmp_path).arg("-C").arg(&extract_dir);
            #[cfg(windows)]
            cmd.creation_flags(0x08000000);

            let out = cmd.output().await;
            let _ = tokio::fs::remove_file(&tmp_path).await;

            let output = match out {
                Ok(o) => o,
                Err(e) => {
                    let _ = tokio::fs::remove_dir_all(&extract_dir).await;
                    return Err(format!("Failed running {tar_bin} to extract SoundFont archive: {e}"));
                }
            };
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                let _ = tokio::fs::remove_dir_all(&extract_dir).await;
                return Err(format!(
                    "Archive extraction failed (exit {}): {}",
                    output.status,
                    stderr.trim()
                ));
            }

            let Some(extracted_sf2) = find_first_sf2_recursive(&extract_dir) else {
                let _ = tokio::fs::remove_dir_all(&extract_dir).await;
                return Err("Extracted 7z archive did not contain any .sf2 file".to_string());
            };

            use std::io::Read;
            let mut sf2_header = [0u8; 12];
            let header_check = std::fs::File::open(&extracted_sf2)
                .map_err(|e| format!("Cannot read extracted SoundFont: {e}"))
                .and_then(|mut f| {
                    f.read_exact(&mut sf2_header)
                        .map_err(|_| "Extracted .sf2 file is unexpectedly truncated".to_string())
                })
                .and_then(|()| validate_sf2_header(&sf2_header));
            if let Err(err) = header_check {
                let _ = tokio::fs::remove_dir_all(&extract_dir).await;
                return Err(err);
            }

            let staged_path = dir.join(format!("{}.staged.part", spec.file_name));
            let _ = tokio::fs::remove_file(&staged_path).await;
            if let Err(e) = tokio::fs::copy(&extracted_sf2, &staged_path).await {
                let _ = tokio::fs::remove_file(&staged_path).await;
                let _ = tokio::fs::remove_dir_all(&extract_dir).await;
                return Err(format!("Failed staging extracted SoundFont: {e}"));
            }
            let _ = tokio::fs::remove_dir_all(&extract_dir).await;

            if final_path.exists() {
                let _ = tokio::fs::remove_file(&final_path).await;
            }
            if let Err(e) = tokio::fs::rename(&staged_path, &final_path).await {
                let _ = tokio::fs::remove_file(&staged_path).await;
                return Err(format!("Failed finalizing SoundFont: {e}"));
            }

            tokio::fs::metadata(&final_path)
                .await
                .map(|m| m.len())
                .unwrap_or(0)
        }
    };

    let _ = app.emit(
        "soundfont-download-progress",
        SoundFontDownloadProgress {
            preset_id: spec.id.to_string(),
            downloaded_bytes: final_size_bytes,
            total_bytes: Some(final_size_bytes),
            percent: Some(100.0),
        },
    );

    Ok(SoundFontEntry {
        file_name: spec.file_name.to_string(),
        size_bytes: final_size_bytes,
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
        assert_eq!(listed.catalog.len(), 4);
        assert_eq!(listed.catalog[0].id, "freepats-fender-direct");
        assert!(!listed.catalog[0].installed);

        delete_soundfont_in_dir(&sf_dir, "My_Guitar.sf2").unwrap();
        let after = list_soundfonts_in_dir(&sf_dir, &server, Some("My_Guitar.sf2")).unwrap();
        assert!(after.installed.is_empty());
        assert_eq!(after.active_file_name, None);
    }

    #[test]
    fn validates_7z_magic_header() {
        let valid = [0x37u8, 0x7A, 0xBC, 0xAF, 0x27, 0x1C, 0x00, 0x04];
        assert!(validate_7z_header(&valid).is_ok());
        assert!(validate_7z_header(b"RIFF1234sfbk").is_err());
        assert!(validate_7z_header(b"7z").is_err());
    }

    #[test]
    fn finds_extracted_sf2_recursively() {
        let dir = tempdir().unwrap();
        let nested = dir.path().join("EGuitarFSBS").join("sub");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(nested.join("README.txt"), b"hello").unwrap();
        assert!(find_first_sf2_recursive(dir.path()).is_none());

        let sf2_path = nested.join("guitar.SF2");
        std::fs::write(&sf2_path, b"RIFF0000sfbk").unwrap();
        assert_eq!(find_first_sf2_recursive(dir.path()), Some(sf2_path));
    }
}
