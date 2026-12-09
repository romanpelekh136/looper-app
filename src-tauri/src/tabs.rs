use crate::storage::{self, StorageError};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const TAB_EXT: &str = ".tab.json";
const STUDIO_EXT: &str = ".studio.json";
const MAX_TAB_FILE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_GP_FILE_BYTES: u64 = 15 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabFileSummary {
    pub id: String,
    pub file_name: String,
    pub file_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub track_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bar_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tempo: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parse_error: Option<String>,
    pub has_studio_state: bool,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabProjectListResponse {
    pub tabs_dir: String,
    pub items: Vec<TabFileSummary>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabProjectFileResponse {
    pub id: String,
    pub file_name: String,
    pub file_path: String,
    pub raw_json: String,
}

/// Validates lowercase kebab-case tab IDs (`^[a-z0-9]+(?:-[a-z0-9]+)*$`).
pub fn is_valid_tab_id(id: &str) -> bool {
    if id.is_empty() || id.starts_with('-') || id.ends_with('-') || id.contains("--") {
        return false;
    }
    id.bytes()
        .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
}

/// Validates that `name` is a single safe `<slug>.tab.json` filename without path traversal.
pub fn is_safe_tab_filename(name: &str) -> bool {
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || name.contains('\0')
    {
        return false;
    }
    let Some(stem) = name.strip_suffix(TAB_EXT) else {
        return false;
    };
    !stem.is_empty() && is_valid_tab_id(stem)
}

/// Resolves the active tabs directory:
/// 1) explicit `tabsFolder` from settings if set,
/// 2) `<cwd>/tabs` or `<cwd>/../tabs` in dev mode if that directory exists,
/// 3) `%APPDATA%/GuitarLooper/tabs` fallback.
pub fn resolve_tabs_dir(data_dir: &Path, configured: Option<&str>) -> PathBuf {
    if let Some(raw) = configured {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let direct = cwd.join("tabs");
        if direct.is_dir() {
            return direct;
        }
        if let Some(parent) = cwd.parent() {
            let parent_tabs = parent.join("tabs");
            if parent_tabs.is_dir() {
                return parent_tabs;
            }
        }
    }

    data_dir.join("tabs")
}

fn modified_ms_for(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn summarize_tab_file(tabs_dir: &Path, path: &Path, file_name: &str) -> TabFileSummary {
    let id = file_name
        .strip_suffix(TAB_EXT)
        .unwrap_or(file_name)
        .to_string();
    let studio_path = tabs_dir.join(format!("{id}{STUDIO_EXT}"));
    let has_studio_state = studio_path.is_file();
    let modified_ms = modified_ms_for(path);
    let file_path = path.to_string_lossy().into_owned();

    let mut summary = TabFileSummary {
        id,
        file_name: file_name.to_string(),
        file_path,
        title: None,
        artist: None,
        track_name: None,
        bar_count: None,
        tempo: None,
        parse_error: None,
        has_studio_state,
        modified_ms,
    };

    match fs::read_to_string(path) {
        Ok(raw) => match serde_json::from_str::<serde_json::Value>(&raw) {
            Ok(val) => {
                if let Some(obj) = val.as_object() {
                    summary.title = obj
                        .get("title")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    summary.artist = obj
                        .get("artist")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    summary.track_name = obj
                        .get("track")
                        .and_then(|v| v.as_object())
                        .and_then(|t| t.get("name"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    summary.bar_count = obj
                        .get("bars")
                        .and_then(|v| v.as_array())
                        .map(|a| a.len());
                    summary.tempo = obj.get("tempo").and_then(|v| v.as_f64());
                } else {
                    summary.parse_error = Some("Root JSON value must be an object".to_string());
                }
            }
            Err(err) => {
                summary.parse_error = Some(format!("Invalid JSON: {err}"));
            }
        },
        Err(err) => {
            summary.parse_error = Some(format!("Could not read file: {err}"));
        }
    }

    summary
}

pub fn list_tab_projects_in_dir(tabs_dir: &Path) -> Result<TabProjectListResponse, StorageError> {
    let dir_str = tabs_dir.to_string_lossy().into_owned();
    if !tabs_dir.exists() {
        return Ok(TabProjectListResponse {
            tabs_dir: dir_str,
            items: Vec::new(),
        });
    }

    let mut items = Vec::new();
    for entry in fs::read_dir(tabs_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !file_name.ends_with(TAB_EXT) || file_name.ends_with(STUDIO_EXT) {
            continue;
        }

        items.push(summarize_tab_file(tabs_dir, &path, file_name));
    }

    items.sort_by(|a, b| {
        let key_a = a
            .title
            .as_deref()
            .unwrap_or(&a.file_name)
            .to_lowercase();
        let key_b = b
            .title
            .as_deref()
            .unwrap_or(&b.file_name)
            .to_lowercase();
        key_a
            .cmp(&key_b)
            .then_with(|| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()))
    });

    Ok(TabProjectListResponse {
        tabs_dir: dir_str,
        items,
    })
}

pub fn read_tab_project_in_dir(
    tabs_dir: &Path,
    file_name: &str,
) -> Result<TabProjectFileResponse, StorageError> {
    if !is_safe_tab_filename(file_name) {
        return Err(StorageError::InvalidBackup(format!(
            "Invalid tab filename: {file_name}"
        )));
    }

    let path = tabs_dir.join(file_name);
    let raw_json = fs::read_to_string(&path)?;
    let id = file_name
        .strip_suffix(TAB_EXT)
        .unwrap_or(file_name)
        .to_string();

    Ok(TabProjectFileResponse {
        id,
        file_name: file_name.to_string(),
        file_path: path.to_string_lossy().into_owned(),
        raw_json,
    })
}

pub fn read_studio_state_in_dir(
    tabs_dir: &Path,
    tab_id: &str,
) -> Result<Option<serde_json::Value>, StorageError> {
    if !is_valid_tab_id(tab_id) {
        return Err(StorageError::InvalidBackup(format!(
            "Invalid tab ID: {tab_id}"
        )));
    }

    let path = tabs_dir.join(format!("{tab_id}{STUDIO_EXT}"));
    if !path.exists() {
        return Ok(None);
    }

    let bytes = fs::read(&path)?;
    let val: serde_json::Value = serde_json::from_slice(&bytes)?;
    Ok(Some(val))
}

pub fn write_studio_state_in_dir(
    tabs_dir: &Path,
    tab_id: &str,
    state: &serde_json::Value,
) -> Result<(), StorageError> {
    if !is_valid_tab_id(tab_id) {
        return Err(StorageError::InvalidBackup(format!(
            "Invalid tab ID: {tab_id}"
        )));
    }

    fs::create_dir_all(tabs_dir)?;
    let path = tabs_dir.join(format!("{tab_id}{STUDIO_EXT}"));
    storage::atomic_write_json(&path, state)
}

pub fn read_external_tab_file_at_path(source_path: &Path) -> Result<String, StorageError> {
    if !source_path.is_file() {
        return Err(StorageError::InvalidBackup(format!(
            "Tab file does not exist: {}",
            source_path.display()
        )));
    }

    let meta = fs::metadata(source_path)?;
    if meta.len() > MAX_TAB_FILE_BYTES {
        return Err(StorageError::InvalidBackup(format!(
            "Tab file exceeds 5 MB size limit ({} bytes)",
            meta.len()
        )));
    }

    Ok(fs::read_to_string(source_path)?)
}

pub fn read_external_binary_file_at_path(source_path: &Path) -> Result<Vec<u8>, StorageError> {
    if !source_path.is_file() {
        return Err(StorageError::InvalidBackup(format!(
            "File does not exist: {}",
            source_path.display()
        )));
    }

    let meta = fs::metadata(source_path)?;
    if meta.len() > MAX_GP_FILE_BYTES {
        return Err(StorageError::InvalidBackup(format!(
            "File exceeds 15 MB size limit ({} bytes)",
            meta.len()
        )));
    }

    Ok(fs::read(source_path)?)
}

pub fn save_tab_project_in_dir(
    tabs_dir: &Path,
    tab_id: &str,
    raw_json: &str,
) -> Result<TabFileSummary, StorageError> {
    if !is_valid_tab_id(tab_id) {
        return Err(StorageError::InvalidBackup(format!(
            "Invalid tab ID: {tab_id}"
        )));
    }

    let val: serde_json::Value = serde_json::from_str(raw_json)?;
    if !val.is_object() {
        return Err(StorageError::InvalidBackup(
            "Root JSON value must be an object".to_string(),
        ));
    }

    fs::create_dir_all(tabs_dir)?;
    let file_name = format!("{tab_id}{TAB_EXT}");
    let path = tabs_dir.join(&file_name);
    storage::atomic_write_json(&path, &val)?;

    Ok(summarize_tab_file(tabs_dir, &path, &file_name))
}

pub fn delete_tab_project_in_dir(tabs_dir: &Path, file_name: &str) -> Result<(), StorageError> {
    if !is_safe_tab_filename(file_name) {
        return Err(StorageError::InvalidBackup(format!(
            "Invalid tab filename: {file_name}"
        )));
    }

    let tab_path = tabs_dir.join(file_name);
    if tab_path.is_file() {
        fs::remove_file(&tab_path)?;
    }

    if let Some(stem) = file_name.strip_suffix(TAB_EXT) {
        let studio_path = tabs_dir.join(format!("{stem}{STUDIO_EXT}"));
        if studio_path.is_file() {
            fs::remove_file(&studio_path)?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn resolves_configured_and_fallback_tabs_dir() {
        let dir = tempdir().unwrap();
        let data_dir = dir.path().join("appdata");
        let custom = dir.path().join("custom-tabs");

        assert_eq!(
            resolve_tabs_dir(&data_dir, Some(&custom.to_string_lossy())),
            custom
        );

        let resolved_default = resolve_tabs_dir(&data_dir, Some("   "));
        // Either picks repo tabs/ if running inside repo, or falls back to data_dir/tabs
        assert!(
            resolved_default.ends_with("tabs"),
            "unexpected resolved tabs dir: {resolved_default:?}"
        );
    }

    #[test]
    fn lists_valid_and_broken_tab_files_ignoring_studio_sidecars() {
        let dir = tempdir().unwrap();
        let tabs_dir = dir.path();

        let valid_tab = serde_json::json!({
            "schemaVersion": 1,
            "id": "alpha-song",
            "title": "Alpha Song",
            "artist": "Band A",
            "track": { "name": "Rhythm Guitar" },
            "tempo": 110,
            "bars": [{ "number": 1, "events": [{ "dur": 1, "rest": true }] }]
        });
        storage::atomic_write_json(&tabs_dir.join("alpha-song.tab.json"), &valid_tab).unwrap();
        storage::atomic_write_json(
            &tabs_dir.join("alpha-song.studio.json"),
            &serde_json::json!({ "schemaVersion": 1, "tabId": "alpha-song" }),
        )
        .unwrap();

        fs::write(tabs_dir.join("broken-song.tab.json"), "{ not valid json").unwrap();
        fs::write(tabs_dir.join("notes.txt"), "ignore me").unwrap();

        let listed = list_tab_projects_in_dir(tabs_dir).unwrap();
        assert_eq!(listed.items.len(), 2);

        let alpha = listed.items.iter().find(|i| i.id == "alpha-song").unwrap();
        assert_eq!(alpha.title.as_deref(), Some("Alpha Song"));
        assert_eq!(alpha.artist.as_deref(), Some("Band A"));
        assert_eq!(alpha.track_name.as_deref(), Some("Rhythm Guitar"));
        assert_eq!(alpha.bar_count, Some(1));
        assert_eq!(alpha.tempo, Some(110.0));
        assert!(alpha.has_studio_state);
        assert!(alpha.parse_error.is_none());

        let broken = listed.items.iter().find(|i| i.id == "broken-song").unwrap();
        assert!(broken.parse_error.is_some());
        assert!(!broken.has_studio_state);
    }

    #[test]
    fn rejects_path_traversal_in_filename_and_tab_id() {
        let dir = tempdir().unwrap();
        let tabs_dir = dir.path();

        assert!(!is_safe_tab_filename("../secret.tab.json"));
        assert!(!is_safe_tab_filename("sub/song.tab.json"));
        assert!(!is_safe_tab_filename("Bad_Upper.tab.json"));
        assert!(!is_safe_tab_filename("song.json"));
        assert!(is_safe_tab_filename("good-song-1.tab.json"));

        assert!(read_tab_project_in_dir(tabs_dir, "../secret.tab.json").is_err());
        assert!(read_studio_state_in_dir(tabs_dir, "../evil").is_err());
        assert!(
            write_studio_state_in_dir(tabs_dir, "Bad/Id", &serde_json::json!({})).is_err()
        );
    }

    #[test]
    fn studio_state_atomic_write_and_read_preserves_tab_json() {
        let dir = tempdir().unwrap();
        let tabs_dir = dir.path();
        let tab_path = tabs_dir.join("my-riff.tab.json");
        let tab_content = "{\"schemaVersion\":1,\"id\":\"my-riff\"}\n";
        fs::write(&tab_path, tab_content).unwrap();

        assert_eq!(read_studio_state_in_dir(tabs_dir, "my-riff").unwrap(), None);

        let studio = serde_json::json!({
            "schemaVersion": 1,
            "tabId": "my-riff",
            "syncPoints": [{ "bar": 1, "timeSec": 12.34 }],
            "customGroups": [{ "id": "g1", "name": "Intro", "bars": [1, 2] }]
        });
        write_studio_state_in_dir(tabs_dir, "my-riff", &studio).unwrap();

        let loaded = read_studio_state_in_dir(tabs_dir, "my-riff")
            .unwrap()
            .unwrap();
        assert_eq!(loaded, studio);
        assert_eq!(fs::read_to_string(&tab_path).unwrap(), tab_content);
    }

    #[test]
    fn saves_reads_and_deletes_tab_project_preserving_and_cleaning_sidecar() {
        let dir = tempdir().unwrap();
        let tabs_dir = dir.path().join("tabs");
        let ext_path = dir.path().join("external-song.tab.json");

        let tab_json = serde_json::json!({
            "schemaVersion": 1,
            "id": "external-song",
            "title": "External Song",
            "artist": "Test Band",
            "track": { "name": "Lead Guitar" },
            "tempo": 120,
            "bars": [{ "number": 1, "events": [{ "dur": 1, "rest": true }] }]
        });
        let raw = serde_json::to_string_pretty(&tab_json).unwrap();
        fs::write(&ext_path, &raw).unwrap();

        let read_back = read_external_tab_file_at_path(&ext_path).unwrap();
        assert_eq!(read_back, raw);

        // Save initial tab and write studio state sidecar
        let summary = save_tab_project_in_dir(&tabs_dir, "external-song", &read_back).unwrap();
        assert_eq!(summary.id, "external-song");
        assert_eq!(summary.file_name, "external-song.tab.json");
        assert_eq!(summary.title.as_deref(), Some("External Song"));
        assert!(!summary.has_studio_state);

        let studio = serde_json::json!({
            "schemaVersion": 1,
            "tabId": "external-song",
            "syncPoints": [{ "bar": 1, "timeSec": 4.2 }]
        });
        write_studio_state_in_dir(&tabs_dir, "external-song", &studio).unwrap();

        // Saving updated tab must NOT overwrite .studio.json
        let summary2 = save_tab_project_in_dir(&tabs_dir, "external-song", &read_back).unwrap();
        assert!(summary2.has_studio_state);
        assert_eq!(
            read_studio_state_in_dir(&tabs_dir, "external-song").unwrap(),
            Some(studio)
        );

        // Deleting tab cleans up both .tab.json and .studio.json
        delete_tab_project_in_dir(&tabs_dir, "external-song.tab.json").unwrap();
        assert!(!tabs_dir.join("external-song.tab.json").exists());
        assert!(!tabs_dir.join("external-song.studio.json").exists());
    }

    #[test]
    fn rejects_invalid_tab_id_non_object_json_and_missing_external_file() {
        let dir = tempdir().unwrap();
        let tabs_dir = dir.path();

        assert!(read_external_tab_file_at_path(&dir.path().join("missing.tab.json")).is_err());
        assert!(read_external_binary_file_at_path(&dir.path().join("missing.gp3")).is_err());
        assert!(save_tab_project_in_dir(tabs_dir, "../bad", "{}").is_err());
        assert!(save_tab_project_in_dir(tabs_dir, "valid-id", "[1, 2, 3]").is_err());
        assert!(save_tab_project_in_dir(tabs_dir, "valid-id", "{bad json").is_err());
        assert!(delete_tab_project_in_dir(tabs_dir, "../bad.tab.json").is_err());

        let bin_path = dir.path().join("sample.gp5");
        let payload = vec![0x46, 0x49, 0x43, 0x48, 0x00, 0x01];
        fs::write(&bin_path, &payload).unwrap();
        assert_eq!(read_external_binary_file_at_path(&bin_path).unwrap(), payload);
    }
}
