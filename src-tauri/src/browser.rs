//! ダッシュボードに重ねて表示するブラウザ（子 Webview）。YouTube などをそのまま操作できる。
//! - 表示するのは https のページのみ。新しいウィンドウを開くリンクは同じ画面で開く
//! - この Webview には IPC 権限を与えない（capabilities は TouchDesk 本体のみ）
//! - ログイン状態（Cookie）は Windows の WebView2 のデータとして保存される
use crate::actions::validate_web_url;
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Runtime, Url, Webview, WebviewBuilder, WebviewUrl};

#[derive(Deserialize, Debug, Clone, Copy)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Bounds {
    fn validate(&self) -> AppResult<()> {
        let ok = |v: f64, min: f64| v.is_finite() && (min..=20000.0).contains(&v);
        if ok(self.x, -20000.0) && ok(self.y, -20000.0) && ok(self.width, 1.0) && ok(self.height, 1.0) {
            Ok(())
        } else {
            Err(AppError::InvalidInput("表示範囲が不正です".into()))
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BrowserEvent {
    pub id: String,
    pub url: Option<String>,
    pub title: Option<String>,
    pub loading: Option<bool>,
}

fn label(id: &str) -> AppResult<String> {
    if id.is_empty() || id.len() > 48 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(AppError::InvalidInput("ID が不正です".into()));
    }
    Ok(format!("web-{id}"))
}

fn get<R: Runtime>(app: &AppHandle<R>, id: &str) -> AppResult<Webview<R>> {
    app.get_webview(&label(id)?).ok_or_else(|| AppError::NotFound("ブラウザが開かれていません".into()))
}

fn is_web(u: &Url) -> bool {
    u.scheme() == "https" || u.as_str() == "about:blank"
}

/// 開く（既に開いていれば位置・表示だけ更新）
#[tauri::command]
pub async fn browser_open<R: Runtime>(app: AppHandle<R>, id: String, url: String, bounds: Bounds, visible: bool) -> AppResult<()> {
    let lbl = label(&id)?;
    bounds.validate()?;
    if let Some(w) = app.get_webview(&lbl) {
        w.set_position(LogicalPosition::new(bounds.x, bounds.y)).map_err(os)?;
        w.set_size(LogicalSize::new(bounds.width, bounds.height)).map_err(os)?;
        if visible { w.show() } else { w.hide() }.map_err(os)?;
        return Ok(());
    }
    let start = validate_web_url(&url)?;
    let window = app.get_window("main").ok_or_else(|| AppError::Internal("メインウィンドウがありません".into()))?;
    let (a1, a2, a3) = (app.clone(), app.clone(), app.clone());
    let (i1, i2) = (id.clone(), id.clone());
    let l2 = lbl.clone();
    let builder = WebviewBuilder::new(&lbl, WebviewUrl::External(start))
        .on_navigation(|u| is_web(u))
        .on_new_window(move |u, _| {
            // 新しいウィンドウは開かず、同じ画面で開く
            if is_web(&u) {
                if let Some(w) = a1.get_webview(&l2) {
                    let _ = w.navigate(u);
                }
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |_, p| {
            let _ = a2.emit(
                "browser://event",
                BrowserEvent { id: i1.clone(), url: Some(p.url().to_string()), title: None, loading: Some(p.event() == PageLoadEvent::Started) },
            );
        })
        .on_document_title_changed(move |w, title| {
            let url = w.url().ok().map(|u| u.to_string());
            let _ = a3.emit("browser://event", BrowserEvent { id: i2.clone(), url, title: Some(title.chars().take(200).collect()), loading: None });
        });
    let w = window
        .add_child(builder, LogicalPosition::new(bounds.x, bounds.y), LogicalSize::new(bounds.width, bounds.height))
        .map_err(|e| AppError::Os(format!("ブラウザを開けませんでした: {e}")))?;
    if !visible {
        w.hide().map_err(os)?;
    }
    Ok(())
}

fn os(e: tauri::Error) -> AppError {
    AppError::Os(e.to_string())
}

#[tauri::command]
pub async fn browser_set_bounds<R: Runtime>(app: AppHandle<R>, id: String, bounds: Bounds, visible: bool) -> AppResult<()> {
    bounds.validate()?;
    let w = get(&app, &id)?;
    w.set_position(LogicalPosition::new(bounds.x, bounds.y)).map_err(os)?;
    w.set_size(LogicalSize::new(bounds.width, bounds.height)).map_err(os)?;
    if visible { w.show() } else { w.hide() }.map_err(os)
}

#[tauri::command]
pub async fn browser_command<R: Runtime>(app: AppHandle<R>, id: String, command: String, url: Option<String>) -> AppResult<()> {
    let w = get(&app, &id)?;
    match command.as_str() {
        "back" => w.eval("history.back()").map_err(os),
        "forward" => w.eval("history.forward()").map_err(os),
        "reload" => w.reload().map_err(os),
        "focus" => w.set_focus().map_err(os),
        "navigate" => {
            let u = validate_web_url(url.as_deref().unwrap_or(""))?;
            w.navigate(u).map_err(os)
        }
        _ => Err(AppError::InvalidInput("不明な操作です".into())),
    }
}

/// 表示倍率（0.25〜3.0）
#[tauri::command]
pub async fn browser_set_zoom<R: Runtime>(app: AppHandle<R>, id: String, zoom: f64) -> AppResult<()> {
    if !zoom.is_finite() || !(0.25..=3.0).contains(&zoom) {
        return Err(AppError::InvalidInput("倍率は 25%〜300% です".into()));
    }
    get(&app, &id)?.set_zoom(zoom).map_err(os)
}

/// YouTube の動画ページで動画をタイルいっぱいに表示する（固定の CSS を入れるだけ。ページからは何も受け取らない）
#[tauri::command]
pub async fn browser_set_wide_video<R: Runtime>(app: AppHandle<R>, id: String, on: bool) -> AppResult<()> {
    get(&app, &id)?.eval(wide_video_script(on)).map_err(os)
}

fn wide_video_script(on: bool) -> String {
    let css = serde_json::Value::from(include_str!("youtube_wide.css"));
    format!("{}({css}, {on});", include_str!("youtube_wide.js").trim_end())
}

#[tauri::command]
pub async fn browser_close<R: Runtime>(app: AppHandle<R>, id: String) -> AppResult<()> {
    if let Ok(w) = get(&app, &id) {
        w.close().map_err(os)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wide_video_script_is_a_call() {
        let s = wide_video_script(true);
        assert!(s.ends_with(", true);"));
        assert!(s.contains("ytd-watch-flexy"));
        assert!(wide_video_script(false).ends_with(", false);"));
    }
    #[test]
    fn validates() {
        assert!(label("abc-1_2").is_ok());
        assert!(label("../x").is_err());
        assert!(Bounds { x: 0.0, y: 10.0, width: 300.0, height: 200.0 }.validate().is_ok());
        assert!(Bounds { x: 0.0, y: 0.0, width: 0.0, height: 200.0 }.validate().is_err());
        assert!(Bounds { x: f64::NAN, y: 0.0, width: 1.0, height: 1.0 }.validate().is_err());
        assert!(is_web(&Url::parse("https://www.youtube.com/").unwrap()));
        assert!(!is_web(&Url::parse("file:///C:/").unwrap()));
        assert!(!is_web(&Url::parse("http://example.com/").unwrap()));
    }
}
