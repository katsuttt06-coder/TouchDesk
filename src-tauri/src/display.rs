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

/// 通常操作モードでタッチしてもウィンドウをアクティブにしない（メインモニターのゲームからフォーカスを奪わない）。
/// 編集モードでは文字入力のため false にする。
/// ※ WebView2 での効果は Windows 実機で未検証。
#[tauri::command]
pub fn display_set_no_activate<R: Runtime>(window: WebviewWindow<R>, enabled: bool) -> AppResult<bool> {
    #[cfg(windows)]
    {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE,
        };
        let handle = window.window_handle().map_err(|e| AppError::Os(e.to_string()))?;
        let RawWindowHandle::Win32(h) = handle.as_raw() else {
            return Err(AppError::Unsupported("Win32 ウィンドウではありません".into()));
        };
        let hwnd = HWND(h.hwnd.get() as *mut core::ffi::c_void);
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let flag = WS_EX_NOACTIVATE.0 as isize;
            let new = if enabled { ex | flag } else { ex & !flag };
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new);
            let now = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            Ok((now & flag) != 0)
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (window, enabled);
        Err(AppError::Unsupported("Windows 以外では利用できません".into()))
    }
}
