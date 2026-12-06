//! 設定（settings.json）の読み書き。
//! 保存先: %APPDATA%\com.touchdesk.app\settings.json
//! 任意パスへの読み書きは許可せず、エクスポート/インポートは Rust 側でダイアログを開く。

use crate::error::{AppError, AppResult};
use crate::validate;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::DialogExt;

const FILE_NAME: &str = "settings.json";

fn settings_path<R: Runtime>(app: &AppHandle<R>) -> AppResult<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Internal(e.to_string()))?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join(FILE_NAME))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadResult {
    /// 保存済み設定（JSON 文字列）。無ければ None
    pub json: Option<String>,
    /// 破損していたため退避したファイル名
    pub recovered_from_corrupt: Option<String>,
    pub path: String,
}

/// 一時ファイルに書いてから置き換える（書き込み中のクラッシュで設定が壊れないように）
pub fn write_atomic(path: &Path, contents: &str) -> AppResult<()> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, contents)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

pub fn load_from(path: &Path) -> AppResult<LoadResult> {
    let path_str = path.display().to_string();
    if !path.exists() {
        return Ok(LoadResult { json: None, recovered_from_corrupt: None, path: path_str });
    }
    let text = fs::read_to_string(path)?;
    match validate::json_object(&text) {
        Ok(_) => Ok(LoadResult { json: Some(text), recovered_from_corrupt: None, path: path_str }),
        Err(_) => {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let backup = path.with_file_name(format!("settings.corrupt-{stamp}.json"));
            fs::rename(path, &backup)?;
            Ok(LoadResult {
                json: None,
                recovered_from_corrupt: Some(backup.display().to_string()),
                path: path_str,
            })
        }
    }
}

#[tauri::command(async)]
pub fn settings_load<R: Runtime>(app: AppHandle<R>) -> AppResult<LoadResult> {
    load_from(&settings_path(&app)?)
}

#[tauri::command(async)]
pub fn settings_save<R: Runtime>(app: AppHandle<R>, json: String) -> AppResult<()> {
    validate::json_object(&json)?;
    write_atomic(&settings_path(&app)?, &json)
}

/// レイアウトをエクスポート。保存先はユーザーがダイアログで選ぶ。
/// 戻り値: 保存したら true、キャンセルなら false
#[tauri::command(async)]
pub fn layout_export<R: Runtime>(app: AppHandle<R>, json: String) -> AppResult<bool> {
    validate::json_object(&json)?;
    let Some(fp) = app
        .dialog()
        .file()
        .set_title("レイアウトをエクスポート")
        .set_file_name("touchdesk-layout.json")
        .add_filter("JSON", &["json"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = fp.into_path().map_err(|e| AppError::Io(e.to_string()))?;
    fs::write(path, json)?;
    Ok(true)
}

/// レイアウトをインポート。ファイルはユーザーがダイアログで選ぶ。中身の検証はフロントで zod により行う。
#[tauri::command(async)]
pub fn layout_import<R: Runtime>(app: AppHandle<R>) -> AppResult<Option<String>> {
    let Some(fp) = app
        .dialog()
        .file()
        .set_title("レイアウトをインポート")
        .add_filter("JSON", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| AppError::Io(e.to_string()))?;
    let meta = fs::metadata(&path)?;
    if meta.len() as usize > validate::MAX_JSON_BYTES {
        return Err(AppError::InvalidInput("ファイルが大きすぎます".into()));
    }
    let text = fs::read_to_string(path)?;
    validate::json_object(&text)?;
    Ok(Some(text))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("touchdesk-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn missing_file_returns_none() {
        let d = tmpdir("missing");
        let r = load_from(&d.join(FILE_NAME)).unwrap();
        assert!(r.json.is_none());
        assert!(r.recovered_from_corrupt.is_none());
    }

    #[test]
    fn roundtrip() {
        let d = tmpdir("roundtrip");
        let p = d.join(FILE_NAME);
        write_atomic(&p, "{\"version\":1}").unwrap();
        let r = load_from(&p).unwrap();
        assert_eq!(r.json.as_deref(), Some("{\"version\":1}"));
    }

    #[test]
    fn corrupt_file_is_backed_up() {
        let d = tmpdir("corrupt");
        let p = d.join(FILE_NAME);
        fs::write(&p, "{broken").unwrap();
        let r = load_from(&p).unwrap();
        assert!(r.json.is_none());
        let backup = r.recovered_from_corrupt.unwrap();
        assert!(Path::new(&backup).exists());
        assert!(!p.exists());
    }
}
