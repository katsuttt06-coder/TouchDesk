//! Steam ライブラリ: インストール済みゲームの一覧・カバー画像・起動。
//! 読むのは Steam のインストール先（レジストリから取得）配下の決まったファイルだけで、
//! フロントからパスは受け取らない。起動は Steam 公式の `steam://rungameid/<appid>` のみ。

pub mod vdf;
#[cfg(windows)]
mod win;

use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// カバー画像の上限（これより大きいファイルは読まない）
const MAX_COVER_BYTES: u64 = 3 * 1024 * 1024;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SteamGame {
    pub app_id: u32,
    pub name: String,
    /// 最後に遊んだ時刻（UNIX 秒）。不明・未プレイは None
    pub last_played: Option<u64>,
    pub size_bytes: Option<u64>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SteamLibrary {
    /// Steam が見つかったか
    pub installed: bool,
    pub games: Vec<SteamGame>,
}

/// ゲームではない共通コンポーネント
fn is_tool(app_id: u32, name: &str) -> bool {
    const IDS: &[u32] = &[228980];
    IDS.contains(&app_id)
        || name.starts_with("Steamworks Common")
        || name.starts_with("Steam Linux Runtime")
        || name.starts_with("Proton ")
        || name.starts_with("SteamVR")
}

/// appmanifest_*.acf の内容から 1 本分を取り出す（インストール完了済みのみ）
pub fn parse_manifest(text: &str) -> Option<SteamGame> {
    let root = vdf::parse(text)?;
    let st = root.get("AppState")?;
    let app_id: u32 = st.get_str("appid")?.parse().ok()?;
    let name = st.get_str("name")?.trim().to_string();
    if name.is_empty() || app_id == 0 || is_tool(app_id, &name) {
        return None;
    }
    // StateFlags の 4 = StateFullyInstalled
    let flags: u32 = st.get_str("StateFlags").and_then(|s| s.parse().ok()).unwrap_or(0);
    if flags & 4 == 0 {
        return None;
    }
    let last_played = st.get_str("LastPlayed").and_then(|s| s.parse::<u64>().ok()).filter(|&v| v > 0);
    let size_bytes = st.get_str("SizeOnDisk").and_then(|s| s.parse::<u64>().ok()).filter(|&v| v > 0);
    Some(SteamGame { app_id, name, last_played, size_bytes })
}

/// libraryfolders.vdf からライブラリのフォルダ一覧
pub fn parse_library_folders(text: &str) -> Vec<PathBuf> {
    let Some(root) = vdf::parse(text) else { return vec![] };
    let Some(lf) = root.get("libraryfolders") else { return vec![] };
    lf.children()
        .filter_map(|(_, v)| v.get_str("path").map(|p| PathBuf::from(p.replace("\\\\", "\\"))))
        .collect()
}

/// Steam のルートフォルダからインストール済みゲームを集める（重複は appid で除外、名前順）
pub fn scan(steam_root: &Path) -> Vec<SteamGame> {
    let mut libs = vec![steam_root.to_path_buf()];
    if let Ok(t) = fs::read_to_string(steam_root.join("steamapps").join("libraryfolders.vdf")) {
        for p in parse_library_folders(&t) {
            if !libs.iter().any(|l| same_path(l, &p)) {
                libs.push(p);
            }
        }
    }
    let mut games: Vec<SteamGame> = Vec::new();
    for lib in libs {
        let Ok(rd) = fs::read_dir(lib.join("steamapps")) else { continue };
        for e in rd.flatten() {
            let fname = e.file_name().to_string_lossy().to_string();
            if !(fname.starts_with("appmanifest_") && fname.ends_with(".acf")) {
                continue;
            }
            if e.metadata().map(|m| m.len() > 512 * 1024).unwrap_or(true) {
                continue;
            }
            if let Some(g) = fs::read_to_string(e.path()).ok().as_deref().and_then(parse_manifest) {
                if !games.iter().any(|x| x.app_id == g.app_id) {
                    games.push(g);
                }
            }
        }
    }
    games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    games
}

fn same_path(a: &Path, b: &Path) -> bool {
    let n = |p: &Path| p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase();
    n(a) == n(b)
}

/// カバー画像の候補（縦長のライブラリ画像 → 横長ヘッダーの順）。Steam のキャッシュの新旧両方の配置に対応
pub fn cover_candidates(steam_root: &Path, app_id: u32) -> Vec<PathBuf> {
    let cache = steam_root.join("appcache").join("librarycache");
    let dir = cache.join(app_id.to_string());
    let mut out = Vec::new();
    for file in ["library_600x900.jpg", "library_capsule.jpg", "header.jpg"] {
        out.push(dir.join(file));
        // 新しい配置では <appid>/<ハッシュ>/ の下に置かれることがある
        if let Ok(rd) = fs::read_dir(&dir) {
            let mut subs: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
            subs.sort();
            out.extend(subs.into_iter().map(|s| s.join(file)));
        }
    }
    out.push(cache.join(format!("{app_id}_library_600x900.jpg")));
    out.push(cache.join(format!("{app_id}_header.jpg")));
    out
}

pub fn read_cover(steam_root: &Path, app_id: u32) -> Option<String> {
    use base64::Engine;
    for p in cover_candidates(steam_root, app_id) {
        let Ok(m) = fs::metadata(&p) else { continue };
        if !m.is_file() || m.len() == 0 || m.len() > MAX_COVER_BYTES {
            continue;
        }
        if let Ok(bytes) = fs::read(&p) {
            // JPEG / PNG のみ
            let mime = if bytes.starts_with(&[0xFF, 0xD8]) {
                "image/jpeg"
            } else if bytes.starts_with(b"\x89PNG") {
                "image/png"
            } else {
                continue;
            };
            return Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)));
        }
    }
    None
}

pub fn validate_app_id(app_id: u32) -> AppResult<u32> {
    if app_id == 0 {
        return Err(AppError::InvalidInput("ゲーム ID が不正です".into()));
    }
    Ok(app_id)
}

fn root() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        win::steam_root()
    }
    #[cfg(not(windows))]
    {
        None
    }
}

/// インストール済みゲームの一覧
#[tauri::command]
pub async fn steam_library() -> AppResult<SteamLibrary> {
    tauri::async_runtime::spawn_blocking(|| match root() {
        Some(r) => SteamLibrary { installed: true, games: scan(&r) },
        None => SteamLibrary { installed: false, games: vec![] },
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))
}

/// カバー画像（data URL）。無ければ None
#[tauri::command]
pub async fn steam_cover(app_id: u32) -> AppResult<Option<String>> {
    let id = validate_app_id(app_id)?;
    tauri::async_runtime::spawn_blocking(move || root().and_then(|r| read_cover(&r, id)))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))
}

/// インストール済みのゲームだけを Steam 経由で起動する
#[tauri::command]
pub async fn steam_launch(app_id: u32) -> AppResult<()> {
    let id = validate_app_id(app_id)?;
    let r = root().ok_or_else(|| AppError::NotFound("Steam が見つかりません".into()))?;
    let installed = tauri::async_runtime::spawn_blocking(move || scan(&r).iter().any(|g| g.app_id == id))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?;
    if !installed {
        return Err(AppError::NotFound("このゲームはインストールされていません".into()));
    }
    #[cfg(windows)]
    {
        win::open_steam_url(&format!("steam://rungameid/{id}"))
    }
    #[cfg(not(windows))]
    {
        Err(AppError::Unsupported("Windows 以外では利用できません".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACF: &str = r#""AppState"
{
	"appid"		"1172470"
	"Universe"		"1"
	"name"		"Apex Legends"
	"StateFlags"		"4"
	"installdir"		"Apex Legends"
	"LastPlayed"		"1766500000"
	"SizeOnDisk"		"80000000000"
}"#;

    #[test]
    fn manifest() {
        let g = parse_manifest(ACF).unwrap();
        assert_eq!(g.app_id, 1172470);
        assert_eq!(g.name, "Apex Legends");
        assert_eq!(g.last_played, Some(1766500000));
        assert_eq!(g.size_bytes, Some(80000000000));
    }

    #[test]
    fn manifest_skips_incomplete_and_tools() {
        assert!(parse_manifest(&ACF.replace(r#""StateFlags"		"4""#, r#""StateFlags"		"1026""#)).is_none());
        assert!(parse_manifest(&ACF.replace("1172470", "228980")).is_none());
        assert!(parse_manifest(&ACF.replace("Apex Legends", "Steamworks Common Redistributables")).is_none());
        assert!(parse_manifest("garbage").is_none());
        // LastPlayed 0 は未プレイ
        assert_eq!(parse_manifest(&ACF.replace("1766500000", "0")).unwrap().last_played, None);
    }

    #[test]
    fn library_folders() {
        let t = r#""libraryfolders"
{
	"0"
	{
		"path"		"C:\\Program Files (x86)\\Steam"
		"apps" { "228980" "1" }
	}
	"1"
	{
		"path"		"D:\\SteamLibrary"
	}
}"#;
        let v = parse_library_folders(t);
        assert_eq!(v, vec![PathBuf::from("C:\\Program Files (x86)\\Steam"), PathBuf::from("D:\\SteamLibrary")]);
    }

    #[test]
    fn scan_dir() {
        let root = std::env::temp_dir().join(format!("td-steam-{}", std::process::id()));
        let apps = root.join("steamapps");
        fs::create_dir_all(&apps).unwrap();
        fs::write(apps.join("appmanifest_1172470.acf"), ACF).unwrap();
        fs::write(apps.join("appmanifest_10.acf"), ACF.replace("1172470", "10").replace("Apex Legends", "Counter-Strike")).unwrap();
        fs::write(apps.join("other.txt"), "x").unwrap();
        let games = scan(&root);
        assert_eq!(games.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), vec!["Apex Legends", "Counter-Strike"]);
        // カバー画像（新しい配置のハッシュ付きフォルダ）
        let d = root.join("appcache/librarycache/10/abc");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("library_600x900.jpg"), [0xFF, 0xD8, 0xFF, 0x00]).unwrap();
        assert!(read_cover(&root, 10).unwrap().starts_with("data:image/jpeg;base64,"));
        assert!(read_cover(&root, 1172470).is_none());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn app_id() {
        assert!(validate_app_id(0).is_err());
        assert!(validate_app_id(570).is_ok());
    }
}
