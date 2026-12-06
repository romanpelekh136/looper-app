use crate::media_server::MediaServer;
use crate::ytdlp;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::UNIX_EPOCH;
use tokio::process::Command;

const ALLOWED_LOCAL_EXTS: &[&str] = &["mp3", "wav", "flac", "m4a", "ogg", "aac", "mp4", "webm"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AudioSourceKind {
    #[serde(rename_all = "camelCase")]
    Youtube { video_id: String },
    #[serde(rename_all = "camelCase")]
    LocalFile { path: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderPracticeAudioResult {
    pub stream_url: String,
    pub region_start_sec: f64,
    pub region_end_sec: f64,
    pub speed: f64,
    pub cached: bool,
    pub used_filter: String,
}

pub fn quantize_speed(speed: f64) -> f64 {
    if !speed.is_finite() {
        return 1.0;
    }
    let clamped = speed.clamp(0.4, 1.0);
    (clamped * 100.0).round() / 100.0
}

fn fnv1a_64(seed: u64, bytes: &[u8]) -> u64 {
    let mut h = seed;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

pub fn build_render_cache_filename(
    source_key: &str,
    modified_ms: u64,
    start_ms: u64,
    end_ms: u64,
    speed_pct: u32,
) -> String {
    let payload = format!("{source_key}|{modified_ms}|{start_ms}|{end_ms}|{speed_pct}");
    let h1 = fnv1a_64(0xcbf29ce484222325, payload.as_bytes());
    let h2 = fnv1a_64(0xaf63bd4c8601b7df, payload.as_bytes());
    format!("render_{h1:016x}{h2:016x}.flac")
}

pub fn build_atempo_chain(speed: f64) -> String {
    let clamped = quantize_speed(speed);
    if clamped >= 0.5 {
        format!("atempo={clamped:.4}")
    } else {
        let second = (clamped / 0.5).clamp(0.5, 2.0);
        format!("atempo=0.5000,atempo={second:.4}")
    }
}

pub fn build_ffmpeg_render_args(
    source: &Path,
    start_sec: f64,
    end_sec: f64,
    filter: Option<&str>,
    out_path: &Path,
) -> Vec<String> {
    let fast_seek = (start_sec - 2.0).max(0.0);
    let fine_offset = (start_sec - fast_seek).max(0.0);
    let dur = (end_sec - start_sec).max(0.25);

    let mut args = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-nostdin".to_string(),
        "-ss".to_string(),
        format!("{fast_seek:.3}"),
        "-i".to_string(),
        source.to_string_lossy().into_owned(),
        "-ss".to_string(),
        format!("{fine_offset:.3}"),
        "-t".to_string(),
        format!("{dur:.3}"),
        "-vn".to_string(),
    ];

    if let Some(af) = filter {
        args.push("-af".to_string());
        args.push(af.to_string());
    }

    args.extend([
        "-f".to_string(),
        "flac".to_string(),
        "-c:a".to_string(),
        "flac".to_string(),
        "-compression_level".to_string(),
        "3".to_string(),
        out_path.to_string_lossy().into_owned(),
    ]);

    args
}

pub fn find_audio_source(data_dir: &Path, source: &AudioSourceKind) -> Result<PathBuf, String> {
    match source {
        AudioSourceKind::Youtube { video_id } => {
            if !ytdlp::is_valid_youtube_id(video_id) {
                return Err(format!("Invalid YouTube ID: {video_id}"));
            }
            let cdir = ytdlp::cache_dir(data_dir);
            for suffix in ["720p", "1080p", "480p"] {
                let candidate = cdir.join(format!("{video_id}_{suffix}.mp4"));
                if candidate.is_file() {
                    return Ok(candidate);
                }
            }
            Err(format!(
                "YouTube video {video_id} is not cached yet. Open it in the Looper tab first, or load a local MP3/WAV/FLAC."
            ))
        }
        AudioSourceKind::LocalFile { path } => {
            let trimmed = path.trim();
            if trimmed.is_empty() {
                return Err("Local audio path is empty".to_string());
            }
            let pb = PathBuf::from(trimmed);
            if !pb.is_file() {
                return Err(format!("Local audio file not found: {trimmed}"));
            }
            let ext = pb
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
                .unwrap_or_default();
            if !ALLOWED_LOCAL_EXTS.contains(&ext.as_str()) {
                return Err(format!("Unsupported local audio format: .{ext}"));
            }
            Ok(pb)
        }
    }
}

fn source_modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

async fn run_ffmpeg_render(
    ffmpeg_path: &Path,
    source_path: &Path,
    start_sec: f64,
    end_sec: f64,
    filter: Option<&str>,
    tmp_path: &Path,
) -> Result<(), String> {
    let args = build_ffmpeg_render_args(source_path, start_sec, end_sec, filter, tmp_path);
    let mut cmd = Command::new(ffmpeg_path);
    cmd.args(&args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    ytdlp::configure_hidden_command(&mut cmd);

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Failed to start ffmpeg: {e}"))?;

    if output.status.success() {
        return Ok(());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(if stderr.is_empty() {
        format!("ffmpeg exited with status {:?}", output.status.code())
    } else {
        stderr
    })
}

pub async fn render_practice_audio(
    data_dir: &Path,
    media_server: &MediaServer,
    source: &AudioSourceKind,
    start_sec: f64,
    end_sec: f64,
    speed: f64,
) -> Result<RenderPracticeAudioResult, String> {
    if !start_sec.is_finite() || !end_sec.is_finite() || start_sec < 0.0 || end_sec <= start_sec {
        return Err("Invalid audio render time range".to_string());
    }

    let source_path = find_audio_source(data_dir, source)?;
    let q_speed = quantize_speed(speed);
    let speed_pct = (q_speed * 100.0).round() as u32;
    let start_ms = (start_sec * 1000.0).round() as u64;
    let end_ms = (end_sec * 1000.0).round() as u64;
    let modified_ms = source_modified_ms(&source_path);
    let source_key = source_path.to_string_lossy();

    let cache_filename =
        build_render_cache_filename(&source_key, modified_ms, start_ms, end_ms, speed_pct);
    let cache_dir = ytdlp::cache_dir(data_dir);
    tokio::fs::create_dir_all(&cache_dir)
        .await
        .map_err(|e| format!("Failed to create cache dir: {e}"))?;

    let final_path = cache_dir.join(&cache_filename);
    let is_native = q_speed >= 0.999;

    if final_path.is_file() {
        return Ok(RenderPracticeAudioResult {
            stream_url: media_server.stream_url(&cache_filename),
            region_start_sec: start_sec,
            region_end_sec: end_sec,
            speed: q_speed,
            cached: true,
            used_filter: if is_native {
                "direct".to_string()
            } else {
                "cached".to_string()
            },
        });
    }

    let ffmpeg_path = ytdlp::find_binary(data_dir, "ffmpeg.exe").ok_or_else(|| {
        "ffmpeg.exe was not found in PATH or %APPDATA%\\GuitarLooper\\bin".to_string()
    })?;

    let tmp_path = cache_dir.join(format!("{cache_filename}.part"));
    let _ = tokio::fs::remove_file(&tmp_path).await;

    let used_filter = if is_native {
        run_ffmpeg_render(&ffmpeg_path, &source_path, start_sec, end_sec, None, &tmp_path).await?;
        "direct".to_string()
    } else {
        let rb_filter = format!("rubberband=tempo={q_speed:.4}:transients=crisp:window=short");
        match run_ffmpeg_render(
            &ffmpeg_path,
            &source_path,
            start_sec,
            end_sec,
            Some(&rb_filter),
            &tmp_path,
        )
        .await
        {
            Ok(()) => "rubberband".to_string(),
            Err(_) => {
                let _ = tokio::fs::remove_file(&tmp_path).await;
                let atempo = build_atempo_chain(q_speed);
                run_ffmpeg_render(
                    &ffmpeg_path,
                    &source_path,
                    start_sec,
                    end_sec,
                    Some(&atempo),
                    &tmp_path,
                )
                .await?;
                "atempo".to_string()
            }
        }
    };

    tokio::fs::rename(&tmp_path, &final_path)
        .await
        .map_err(|e| format!("Failed to finalize rendered audio: {e}"))?;

    Ok(RenderPracticeAudioResult {
        stream_url: media_server.stream_url(&cache_filename),
        region_start_sec: start_sec,
        region_end_sec: end_sec,
        speed: q_speed,
        cached: false,
        used_filter,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media_server::is_valid_media_filename;
    use tempfile::tempdir;

    #[test]
    fn builds_deterministic_cache_filenames_accepted_by_media_server() {
        let a = build_render_cache_filename("C:/cache/abc_720p.mp4", 12345, 143750, 158000, 75);
        let b = build_render_cache_filename("C:/cache/abc_720p.mp4", 12345, 143750, 158000, 75);
        let c = build_render_cache_filename("C:/cache/abc_720p.mp4", 12345, 143750, 158000, 50);

        assert_eq!(a, b);
        assert_ne!(a, c);
        assert!(is_valid_media_filename(&a));
        assert!(is_valid_media_filename(&c));
    }

    #[test]
    fn builds_atempo_chains_for_below_and_above_half_speed() {
        assert_eq!(build_atempo_chain(0.75), "atempo=0.7500");
        assert_eq!(build_atempo_chain(0.5), "atempo=0.5000");
        assert_eq!(build_atempo_chain(0.4), "atempo=0.5000,atempo=0.8000");
        assert_eq!(quantize_speed(0.2), 0.4);
        assert_eq!(quantize_speed(1.3), 1.0);
    }

    #[test]
    fn builds_fast_and_accurate_ffmpeg_args_with_and_without_filter() {
        let src = Path::new("C:/music/song.mp3");
        let out = Path::new("C:/cache/render_123.flac.part");

        let args = build_ffmpeg_render_args(
            src,
            10.0,
            20.0,
            Some("rubberband=tempo=0.7500"),
            out,
        );
        assert!(args.windows(2).any(|w| w == ["-ss", "8.000"]));
        assert!(args.windows(2).any(|w| w == ["-ss", "2.000"]));
        assert!(args.windows(2).any(|w| w == ["-t", "10.000"]));
        assert!(args.windows(2).any(|w| w == ["-af", "rubberband=tempo=0.7500"]));
        assert!(args.windows(2).any(|w| w == ["-f", "flac"]));

        let direct = build_ffmpeg_render_args(src, 0.5, 5.0, None, out);
        assert!(direct.windows(2).any(|w| w == ["-ss", "0.000"]));
        assert!(direct.windows(2).any(|w| w == ["-ss", "0.500"]));
        assert!(!direct.iter().any(|a| a == "-af"));
    }

    #[test]
    fn validates_local_audio_extensions_and_missing_files() {
        let dir = tempdir().unwrap();
        let mp3 = dir.path().join("track.mp3");
        let txt = dir.path().join("notes.txt");
        std::fs::write(&mp3, b"fake").unwrap();
        std::fs::write(&txt, b"text").unwrap();

        assert_eq!(
            find_audio_source(
                dir.path(),
                &AudioSourceKind::LocalFile {
                    path: mp3.to_string_lossy().into_owned(),
                },
            )
            .unwrap(),
            mp3
        );
        assert!(find_audio_source(
            dir.path(),
            &AudioSourceKind::LocalFile {
                path: txt.to_string_lossy().into_owned(),
            },
        )
        .is_err());
        assert!(find_audio_source(
            dir.path(),
            &AudioSourceKind::LocalFile {
                path: dir.path().join("missing.wav").to_string_lossy().into_owned(),
            },
        )
        .is_err());
    }
}
