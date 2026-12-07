//! ボタン（Stream Deck 風）用の操作: URL を開く、キー送信、登録済みアプリの起動。
//! 任意コマンドの実行や任意パスの起動はできない（アプリはダイアログで登録したものを ID で指定する）。
use crate::discord::keys;
use crate::error::{AppError, AppResult};
use crate::settings::write_atomic;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_dialog::DialogExt;

/// https の URL だけを許可（資格情報入り・制御文字・長すぎるものは拒否）
pub fn validate_web_url(s: &str) -> AppResult<url::Url> {
    let err = || AppError::InvalidInput("https:// で始まる URL を指定してください".into());
    if s.len() > 2048 || s.chars().any(|c| c.is_control() || c == '"' || c == ' ') {
        return Err(err());
    }
    let u = url::Url::parse(s).map_err(|_| err())?;
    if u.scheme() != "https" || u.host_str().is_none() || !u.username().is_empty() || u.password().is_some() {
        return Err(err());
    }
    Ok(u)
}

#[cfg(windows)]
fn shell_open(target: &str) -> AppResult<()> {
    use windows::core::{w, HSTRING};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let t = HSTRING::from(target);
    let r = unsafe { ShellExecuteW(None, w!("open"), &t, None, None, SW_SHOWNORMAL) };
    if (r.0 as isize) <= 32 {
        return Err(AppError::Os("開けませんでした".into()));
    }
    Ok(())
}

#[cfg(not(windows))]
fn shell_open(_: &str) -> AppResult<()> {
    Err(AppError::Unsupported("Windows 以外では利用できません".into()))
}

#[tauri::command]
pub async fn action_open_url(url: String) -> AppResult<()> {
    let u = validate_web_url(&url)?;
    shell_open(u.as_str())
}

/// ショートカットキー・メディアキーを送る（形式は discord::keys と共通）
#[tauri::command]
pub async fn action_send_keys(combo: String) -> AppResult<()> {
    let c = keys::parse(&combo)?;
    keys::send(&c)
}

#[tauri::command]
pub fn action_validate_keys(combo: String) -> AppResult<()> {
    keys::parse(&combo).map(|_| ())
}

// ---------- 登録済みアプリ ----------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LaunchTarget {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Default)]
pub struct LauncherState {
    lock: Mutex<()>,
}

const ALLOWED_EXT: &[&str] = &["exe", "lnk", "url"];

fn store_path<R: Runtime>(app: &AppHandle<R>) -> AppResult<PathBuf> {
    let dir = app.path().app_config_dir().map_err(|e| AppError::Io(e.to_string()))?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join("launchers.json"))
}

fn load(path: &Path) -> Vec<LaunchTarget> {
    fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(path: &Path, list: &[LaunchTarget]) -> AppResult<()> {
    let j = serde_json::to_string_pretty(list).map_err(|e| AppError::Internal(e.to_string()))?;
    write_atomic(path, &j)
}

fn ext_allowed(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).map(|e| ALLOWED_EXT.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}

fn new_id() -> String {
    let mut b = [0u8; 8];
    let _ = getrandom::getrandom(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

#[tauri::command]
pub async fn launcher_list<R: Runtime>(app: AppHandle<R>) -> AppResult<Vec<LaunchTarget>> {
    Ok(load(&store_path(&app)?))
}

/// ファイル選択ダイアログでアプリ（.exe / .lnk / .url）を登録する。キャンセル時は None
#[tauri::command(async)]
pub fn launcher_add<R: Runtime>(app: AppHandle<R>, state: State<'_, LauncherState>) -> AppResult<Option<LaunchTarget>> {
    let Some(fp) = app
        .dialog()
        .file()
        .set_title("起動するアプリを選択")
        .add_filter("アプリ・ショートカット", ALLOWED_EXT)
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| AppError::Io(e.to_string()))?;
    if !ext_allowed(&path) || !path.is_file() {
        return Err(AppError::InvalidInput(".exe / .lnk / .url のファイルを選んでください".into()));
    }
    let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("アプリ").chars().take(60).collect();
    let t = LaunchTarget { id: new_id(), name, path: path.to_string_lossy().into_owned() };
    let _g = state.lock.lock().map_err(|_| AppError::Internal("lock".into()))?;
    let sp = store_path(&app)?;
    let mut list = load(&sp);
    if list.len() >= 200 {
        return Err(AppError::InvalidInput("登録できるアプリは 200 個までです".into()));
    }
    list.push(t.clone());
    save(&sp, &list)?;
    Ok(Some(t))
}

#[tauri::command]
pub async fn launcher_remove<R: Runtime>(app: AppHandle<R>, state: State<'_, LauncherState>, id: String) -> AppResult<()> {
    let _g = state.lock.lock().map_err(|_| AppError::Internal("lock".into()))?;
    let sp = store_path(&app)?;
    let mut list = load(&sp);
    list.retain(|t| t.id != id);
    save(&sp, &list)
}

#[tauri::command]
pub async fn launcher_run<R: Runtime>(app: AppHandle<R>, id: String) -> AppResult<()> {
    if id.is_empty() || id.len() > 32 {
        return Err(AppError::InvalidInput("ID が不正です".into()));
    }
    let list = load(&store_path(&app)?);
    let t = list.into_iter().find(|t| t.id == id).ok_or_else(|| AppError::NotFound("登録されていないアプリです".into()))?;
    let p = PathBuf::from(&t.path);
    if !ext_allowed(&p) || !p.is_file() {
        return Err(AppError::NotFound(format!("「{}」が見つかりません（移動・削除された可能性があります）", t.name)));
    }
    shell_open(&t.path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn web_urls() {
        assert!(validate_web_url("https://www.youtube.com/watch?v=abc").is_ok());
        assert!(validate_web_url("http://example.com/").is_err());
        assert!(validate_web_url("file:///C:/Windows/System32/cmd.exe").is_err());
        assert!(validate_web_url("https://user:pass@example.com/").is_err());
        assert!(validate_web_url("https://example.com/\" & calc").is_err());
        assert!(validate_web_url("javascript:alert(1)").is_err());
    }
    #[test]
    fn extensions() {
        assert!(ext_allowed(Path::new("C:/a/b.EXE")));
        assert!(ext_allowed(Path::new("C:/a/b.lnk")));
        assert!(!ext_allowed(Path::new("C:/a/b.bat")));
        assert!(!ext_allowed(Path::new("C:/a/b.ps1")));
        assert!(!ext_allowed(Path::new("C:/a/b")));
    }
}
