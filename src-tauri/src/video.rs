//! 動画（YouTube / Twitch）を別ウィンドウで開く。
//! 埋め込みプレーヤーが使えない場合の代替。別ウィンドウには IPC 権限を与えない（capabilities は main のみ）。
use crate::actions::validate_web_url;
use crate::error::{AppError, AppResult};
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::{AppHandle, Runtime, WebviewUrl, WebviewWindowBuilder};

const HOSTS: &[&str] = &["www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.twitch.tv", "twitch.tv", "m.twitch.tv"];

pub fn allowed(url: &str) -> AppResult<url::Url> {
    let u = validate_web_url(url)?;
    if !HOSTS.contains(&u.host_str().unwrap_or("")) {
        return Err(AppError::InvalidInput("YouTube または Twitch の URL を指定してください".into()));
    }
    Ok(u)
}

static SEQ: AtomicU32 = AtomicU32::new(1);

#[tauri::command]
pub async fn video_open_window<R: Runtime>(app: AppHandle<R>, url: String, title: String, always_on_top: bool) -> AppResult<()> {
    let u = allowed(&url)?;
    let title: String = title.chars().filter(|c| !c.is_control()).take(80).collect();
    let label = format!("video-{}", SEQ.fetch_add(1, Ordering::Relaxed));
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(u))
        .title(if title.is_empty() { "TouchDesk 動画".to_string() } else { title })
        .inner_size(960.0, 540.0)
        .always_on_top(always_on_top)
        .build()
        .map_err(|e| AppError::Os(format!("ウィンドウを開けませんでした: {e}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hosts() {
        assert!(allowed("https://www.youtube.com/watch?v=abc").is_ok());
        assert!(allowed("https://www.twitch.tv/somechannel").is_ok());
        assert!(allowed("https://youtube.com.evil.com/").is_err());
        assert!(allowed("https://example.com/").is_err());
    }
}
