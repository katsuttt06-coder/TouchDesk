//! タッチでマウスを動かさない（ゲームへのクリック・カーソル移動を防ぐ）。
//!
//! Windows はタッチ・ペンの入力から「同じ動きのマウス入力」を作る（マウスへの昇格）。
//! この作られたマウス入力が、カーソルをタッチ位置へ動かし、Raw Input で入力を読むゲーム（Apex など）には
//! クリックとして届いてしまう。そこで低レベルマウスフック（WH_MOUSE_LL）で次のようにする。
//! - TouchDesk の上でのタッチ由来マウス入力は捨てる。TouchDesk の画面（WebView2）は WM_POINTER の
//!   タッチ入力そのもので操作されるので、捨ててもタッチ操作はできる
//! - TouchDesk 以外の上でのタッチは通すが、離したあとカーソルを「本物のマウス」の最後の位置へ戻す
//! - タッチ・ペン由来のマウス入力は dwExtraInfo の署名（0xFF5157xx）で見分ける
//! - フックは専用スレッドで動かし、処理は位置の記録とメッセージ送信だけにする（入力全体を遅らせないため）
//! - 戻すのはタッチを離してから少し後（Windows がカーソルを動かし終えてから）
//!
//! タッチを専用ドライバーではなく「マウス」として送るツール（一部の画面共有・サブディスプレイアプリ）では
//! 本物のマウスと区別できないため、戻せない。

#[cfg(not(windows))]
use crate::error::AppError;
use crate::error::AppResult;

/// 有効・無効を切り替える。戻り値: フックが実際に動いているか
#[tauri::command]
pub fn display_set_cursor_guard<R: tauri::Runtime>(window: tauri::WebviewWindow<R>, enabled: bool) -> AppResult<bool> {
    #[cfg(windows)]
    {
        let hwnd = crate::display::hwnd_of(&window)?;
        Ok(imp::set(hwnd.0 as isize, enabled))
    }
    #[cfg(not(windows))]
    {
        let _ = (window, enabled);
        Err(AppError::Unsupported("Windows 以外では利用できません".into()))
    }
}

/// 画面側でタッチ・ペンを離したときに呼ぶ（スクロールなど、マウス入力に変換されない操作のため）
#[tauri::command]
pub fn display_restore_cursor() -> AppResult<()> {
    #[cfg(windows)]
    {
        imp::request_restore();
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err(AppError::Unsupported("Windows 以外では利用できません".into()))
    }
}

/// dwExtraInfo がタッチ・ペン由来のマウス入力か
#[cfg_attr(not(windows), allow(dead_code))]
fn is_touch_or_pen(extra: usize) -> bool {
    const MI_WP_SIGNATURE: usize = 0xFF51_5700;
    const SIGNATURE_MASK: usize = 0xFFFF_FF00;
    (extra & SIGNATURE_MASK) == MI_WP_SIGNATURE
}

#[cfg(windows)]
mod imp {
    use super::is_touch_or_pen;
    use std::sync::atomic::{AtomicBool, AtomicI32, AtomicIsize, AtomicU32, Ordering};
    use std::sync::mpsc;
    use std::time::Duration;
    use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetAncestor, GetCursorPos, WindowFromPoint, GA_ROOT, WM_LBUTTONDOWN, WM_RBUTTONDOWN, GetMessageW, KillTimer, PeekMessageW, PostThreadMessageW, SetCursorPos, SetTimer,
        SetWindowsHookExW, UnhookWindowsHookEx, MSG, MSLLHOOKSTRUCT, PM_NOREMOVE, WH_MOUSE_LL, WM_APP, WM_LBUTTONUP,
        WM_QUIT, WM_RBUTTONUP, WM_TIMER,
    };

    const WM_RESTORE: u32 = WM_APP + 0x51;
    const RESTORE_DELAY_MS: u32 = 60;

    /// フックスレッドの ID（0 = 停止中）
    static THREAD: AtomicU32 = AtomicU32::new(0);
    static HAVE_LAST: AtomicBool = AtomicBool::new(false);
    static LAST_X: AtomicI32 = AtomicI32::new(0);
    static LAST_Y: AtomicI32 = AtomicI32::new(0);
    /// TouchDesk のメインウィンドウ
    static OURS: AtomicIsize = AtomicIsize::new(0);
    /// TouchDesk の上で押されたタッチを、離すまで捨て続けている
    static SWALLOWING: AtomicBool = AtomicBool::new(false);

    unsafe fn over_ours(pt: POINT) -> bool {
        let ours = OURS.load(Ordering::Relaxed);
        if ours == 0 {
            return false;
        }
        let h = WindowFromPoint(pt);
        !h.is_invalid() && GetAncestor(h, GA_ROOT).0 as isize == ours
    }

    fn post_restore() {
        let tid = THREAD.load(Ordering::Relaxed);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_RESTORE, WPARAM(0), LPARAM(0));
            }
        }
    }

    fn remember(x: i32, y: i32) {
        LAST_X.store(x, Ordering::Relaxed);
        LAST_Y.store(y, Ordering::Relaxed);
        HAVE_LAST.store(true, Ordering::Relaxed);
    }

    unsafe extern "system" fn hook(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        if code >= 0 && lp.0 != 0 {
            let info = &*(lp.0 as *const MSLLHOOKSTRUCT);
            if !is_touch_or_pen(info.dwExtraInfo) {
                remember(info.pt.x, info.pt.y);
            } else {
                let msg = wp.0 as u32;
                let down = matches!(msg, WM_LBUTTONDOWN | WM_RBUTTONDOWN);
                let up = matches!(msg, WM_LBUTTONUP | WM_RBUTTONUP);
                if down && over_ours(info.pt) {
                    SWALLOWING.store(true, Ordering::Relaxed);
                }
                if SWALLOWING.load(Ordering::Relaxed) || over_ours(info.pt) {
                    // TouchDesk 上のタッチ: マウス入力にしない（カーソルも動かず、ゲームにも届かない）
                    if up {
                        SWALLOWING.store(false, Ordering::Relaxed);
                    }
                    return LRESULT(1);
                }
                if up {
                    post_restore();
                }
            }
        }
        CallNextHookEx(None, code, wp, lp)
    }

    fn run(ready: mpsc::Sender<bool>) {
        unsafe {
            let mut msg = MSG::default();
            // スレッドのメッセージキューを先に作る（作る前の PostThreadMessage は失敗する）
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            let mut p = POINT::default();
            if GetCursorPos(&mut p).is_ok() {
                remember(p.x, p.y);
            }
            let module = GetModuleHandleW(None).ok().map(|h| HINSTANCE(h.0));
            let Ok(hhook) = SetWindowsHookExW(WH_MOUSE_LL, Some(hook), module, 0) else {
                let _ = ready.send(false);
                return;
            };
            THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
            let _ = ready.send(true);

            let mut timer: usize = 0;
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                match msg.message {
                    WM_RESTORE => {
                        if timer != 0 {
                            let _ = KillTimer(None, timer);
                        }
                        timer = SetTimer(None, 0, RESTORE_DELAY_MS, None);
                    }
                    WM_TIMER if msg.wParam.0 == timer && timer != 0 => {
                        let _ = KillTimer(None, timer);
                        timer = 0;
                        if HAVE_LAST.load(Ordering::Relaxed) {
                            let _ = SetCursorPos(LAST_X.load(Ordering::Relaxed), LAST_Y.load(Ordering::Relaxed));
                        }
                    }
                    _ => {}
                }
            }
            if timer != 0 {
                let _ = KillTimer(None, timer);
            }
            let _ = UnhookWindowsHookEx(hhook);
        }
    }

    pub fn set(ours: isize, enabled: bool) -> bool {
        OURS.store(if enabled { ours } else { 0 }, Ordering::SeqCst);
        SWALLOWING.store(false, Ordering::SeqCst);
        if enabled {
            if THREAD.load(Ordering::SeqCst) != 0 {
                return true;
            }
            let (tx, rx) = mpsc::channel();
            if std::thread::Builder::new().name("cursor-guard".into()).spawn(move || run(tx)).is_err() {
                return false;
            }
            rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
        } else {
            let tid = THREAD.swap(0, Ordering::SeqCst);
            if tid != 0 {
                unsafe {
                    let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
                }
            }
            false
        }
    }

    pub fn request_restore() {
        post_restore();
    }
}

#[cfg(test)]
mod tests {
    use super::is_touch_or_pen;

    #[test]
    fn signature() {
        assert!(is_touch_or_pen(0xFF51_5780)); // タッチ
        assert!(is_touch_or_pen(0xFF51_5700)); // ペン
        assert!(!is_touch_or_pen(0));
        assert!(!is_touch_or_pen(0x1234_5678));
    }
}
