//! モニター一覧・表示先・全画面・最前面・非アクティブ化
use crate::error::{AppError, AppResult};
use crate::validate;
use serde::{Deserialize, Serialize};
use tauri::{Monitor, PhysicalPosition, PhysicalSize, Runtime, WebviewWindow};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

fn monitor_name(m: &Monitor, index: usize) -> String {
    m.name().cloned().unwrap_or_else(|| format!("モニター {}", index + 1))
}

fn to_info(m: &Monitor, index: usize, primary: Option<&Monitor>) -> MonitorInfo {
    let pos = m.position();
    let size = m.size();
    let is_primary = primary
        .map(|p| p.position() == pos && p.size() == size)
        .unwrap_or(false);
    MonitorInfo {
        name: monitor_name(m, index),
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        scale_factor: m.scale_factor(),
        is_primary,
    }
}

#[tauri::command]
pub fn display_list_monitors<R: Runtime>(window: WebviewWindow<R>) -> AppResult<Vec<MonitorInfo>> {
    let monitors = window.available_monitors().map_err(|e| AppError::Os(e.to_string()))?;
    let primary = window.primary_monitor().ok().flatten();
    Ok(monitors
        .iter()
        .enumerate()
        .map(|(i, m)| to_info(m, i, primary.as_ref()))
        .collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayRequest {
    pub monitor_name: Option<String>,
    pub fullscreen: bool,
    pub always_on_top: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayResult {
    /// 実際に表示したモニター
    pub monitor: Option<MonitorInfo>,
    /// 指定モニターが見つからずプライマリへフォールバックした
    pub fell_back: bool,
    pub fullscreen: bool,
    pub always_on_top: bool,
}

#[tauri::command]
pub fn display_apply<R: Runtime>(window: WebviewWindow<R>, req: DisplayRequest) -> AppResult<DisplayResult> {
    if let Some(n) = &req.monitor_name {
        validate::monitor_name(n)?;
    }
    let os = |e: tauri::Error| AppError::Os(e.to_string());
    let monitors = window.available_monitors().map_err(os)?;
    let primary = window.primary_monitor().map_err(os)?;

    let wanted = req.monitor_name.as_ref().and_then(|name| {
        monitors
            .iter()
            .enumerate()
            .find(|(i, m)| &monitor_name(m, *i) == name)
    });
    let fell_back = req.monitor_name.is_some() && wanted.is_none();
    let target: Option<(usize, &Monitor)> = wanted.or_else(|| {
        primary.as_ref().and_then(|p| {
            monitors
                .iter()
                .enumerate()
                .find(|(_, m)| m.position() == p.position() && m.size() == p.size())
        })
    });

    // 一旦全画面を解除してから移動しないと、移動先のモニターで全画面にならない
    window.set_fullscreen(false).map_err(os)?;
    if let Some((_, m)) = target {
        let pos = m.position();
        let size = m.size();
        window.set_position(PhysicalPosition::new(pos.x + 40, pos.y + 40)).map_err(os)?;
        if !req.fullscreen {
            let w = (size.width as f64 * 0.8) as u32;
            let h = (size.height as f64 * 0.8) as u32;
            window.set_size(PhysicalSize::new(w.max(480), h.max(320))).map_err(os)?;
            window.set_position(PhysicalPosition::new(
                pos.x + ((size.width - w.min(size.width)) / 2) as i32,
                pos.y + ((size.height - h.min(size.height)) / 2) as i32,
            )).map_err(os)?;
        }
    }
    if req.fullscreen {
        window.set_fullscreen(true).map_err(os)?;
    }
    window.set_always_on_top(req.always_on_top).map_err(os)?;

    Ok(DisplayResult {
        monitor: target.map(|(i, m)| to_info(m, i, primary.as_ref())),
        fell_back,
        fullscreen: window.is_fullscreen().unwrap_or(req.fullscreen),
        always_on_top: req.always_on_top,
    })
}

/// 通常操作モードでタッチ・クリックしてもウィンドウをアクティブにしない（メインモニターのゲームなどからフォーカスを奪わない）。
/// - WS_EX_NOACTIVATE に加え、ウィンドウをサブクラス化して WM_MOUSEACTIVATE / WM_POINTERACTIVATE（タッチ・ペン）に
///   「アクティブにしない」を返す。WebView2 の子ウィンドウへの入力もこのメッセージが親に回ってくる
/// - 編集モード・設定画面・キーボード入力モードでは文字入力のため false にする
#[tauri::command]
pub fn display_set_no_activate<R: Runtime>(window: WebviewWindow<R>, enabled: bool) -> AppResult<bool> {
    #[cfg(windows)]
    {
        let hwnd = hwnd_of(&window)?;
        Ok(no_activate::set(hwnd, enabled))
    }
    #[cfg(not(windows))]
    {
        let _ = (window, enabled);
        Err(AppError::Unsupported("Windows 以外では利用できません".into()))
    }
}

/// キーボード入力のため、一時的にウィンドウを前面にしてフォーカスを与える（非アクティブ化は呼び出し側で解除済みのこと）
#[tauri::command]
pub fn display_focus_for_input<R: Runtime>(window: WebviewWindow<R>) -> AppResult<()> {
    window.set_focus().map_err(|e| AppError::Os(e.to_string()))
}

/// ウィンドウの背景効果（リキッドガラステーマでデスクトップを透かす）。
/// - `blur`: ぼかし（SetWindowCompositionAttribute）。TouchDesk が非アクティブでも効果が続く
/// - `acrylic`: Windows 11 のアクリル。Windows の仕様で、ウィンドウが非アクティブの間は単色になることがある
/// - `none`: 解除
/// ウィンドウは tauri.conf.json で transparent: true。効果なしのときは HTML 側が不透明な背景を描く
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowEffectResult {
    pub effect: String,
    /// OS から読み戻して確認できたか。None = 確認手段がない
    pub verified: Option<bool>,
}

#[tauri::command]
pub fn display_set_window_effect<R: Runtime>(window: WebviewWindow<R>, effect: String) -> AppResult<WindowEffectResult> {
    use tauri::window::{Color, Effect, EffectsBuilder};
    let kind = validate::window_effect(&effect)?;
    let os = |e: tauri::Error| AppError::Os(e.to_string());
    // 効果を使うときはタイトルバーをダーク表示にして、白い文字・ボタンが透けた背景でも見えるようにする
    let _ = window.set_theme(if kind == "none" { None } else { Some(tauri::Theme::Dark) });
    match kind {
        "none" => window.set_effects(None).map_err(os)?,
        k => {
            let e = if k == "blur" { Effect::Blur } else { Effect::Acrylic };
            // 薄い暗色を混ぜて文字を読みやすくする
            window
                .set_effects(EffectsBuilder::new().effect(e).color(Color(10, 12, 20, 120)).build())
                .map_err(os)?;
        }
    }
    #[cfg(windows)]
    let verified = backdrop::verify(hwnd_of(&window)?, kind);
    #[cfg(not(windows))]
    let verified = None;
    Ok(WindowEffectResult { effect: kind.to_string(), verified })
}

#[cfg(windows)]
mod backdrop {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_SYSTEMBACKDROP_TYPE};

    const DWMSBT_TRANSIENTWINDOW: i32 = 3;

    /// アクリルは DWM の背景種別を読み戻して確認する。ぼかしは読み戻す公開 API がないので None
    pub fn verify(hwnd: HWND, kind: &str) -> Option<bool> {
        let mut v: i32 = -1;
        let ok = unsafe {
            DwmGetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, &mut v as *mut i32 as *mut _, std::mem::size_of::<i32>() as u32)
        }
        .is_ok();
        match kind {
            // Windows 11 22H2 より前は DWM の背景種別を使わない方式になるため確認不可
            "acrylic" => ok.then_some(v == DWMSBT_TRANSIENTWINDOW),
            "none" => ok.then_some(v != DWMSBT_TRANSIENTWINDOW),
            _ => None,
        }
    }
}

#[cfg(windows)]
fn hwnd_of<R: Runtime>(window: &WebviewWindow<R>) -> AppResult<windows::Win32::Foundation::HWND> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    let handle = window.window_handle().map_err(|e| AppError::Os(e.to_string()))?;
    let RawWindowHandle::Win32(h) = handle.as_raw() else {
        return Err(AppError::Unsupported("Win32 ウィンドウではありません".into()));
    };
    Ok(windows::Win32::Foundation::HWND(h.hwnd.get() as *mut core::ffi::c_void))
}

#[cfg(windows)]
mod no_activate {
    use std::sync::atomic::{AtomicBool, Ordering};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE};

    const WM_MOUSEACTIVATE: u32 = 0x0021;
    const MA_NOACTIVATE: isize = 3;
    const WM_POINTERACTIVATE: u32 = 0x024B;
    const PA_NOACTIVATE: isize = 3;
    const SUBCLASS_ID: usize = 0x7444; // "TD"

    static ENABLED: AtomicBool = AtomicBool::new(false);
    static INSTALLED: AtomicBool = AtomicBool::new(false);

    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM, _id: usize, _data: usize) -> LRESULT {
        if ENABLED.load(Ordering::Relaxed) {
            match msg {
                WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE),
                WM_POINTERACTIVATE => return LRESULT(PA_NOACTIVATE),
                _ => {}
            }
        }
        DefSubclassProc(hwnd, msg, wp, lp)
    }

    pub fn set(hwnd: HWND, enabled: bool) -> bool {
        ENABLED.store(enabled, Ordering::Relaxed);
        unsafe {
            if !INSTALLED.swap(true, Ordering::SeqCst) && !SetWindowSubclass(hwnd, Some(proc), SUBCLASS_ID, 0).as_bool() {
                INSTALLED.store(false, Ordering::SeqCst);
            }
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let flag = WS_EX_NOACTIVATE.0 as isize;
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, if enabled { ex | flag } else { ex & !flag });
            let now = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            ((now & flag) != 0) == enabled
        }
    }
}
