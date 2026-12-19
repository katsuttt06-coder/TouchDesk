//! タッチでマウスカーソルを動かさない（ゲーム中以外でも、カーソルを本物のマウスの位置に保つ）。
//!
//! Windows はタッチ・ペンの入力でマウスカーソルをタッチ位置へ動かす。動かし方は 2 通りある。
//! 1. タッチから「同じ動きのマウス入力」を作る（マウスへの昇格）。dwExtraInfo に署名（0xFF5157xx）が付く
//! 2. 画面（WebView2 など）がタッチを WM_POINTER のまま処理した場合は昇格せず、カーソル位置だけが
//!    タッチ位置へ移る。この移動は低レベルマウスフックを通らない
//!
//! そこで次のようにする。
//! - 低レベルマウスフック（WH_MOUSE_LL）で、本物のマウスの最後の位置を覚える。TouchDesk の上での
//!   タッチ由来マウス入力（1）は捨てる（TouchDesk の画面は WM_POINTER のタッチ入力で操作されるので、捨てても操作できる）
//! - Raw Input でタッチパネル（デジタイザー）の入力そのものを受け取り、タッチ中と離した直後は短い間隔で
//!   カーソル位置を確かめる。カーソルが本物のマウス以外の理由で TouchDesk の上へ移っていたら（2）、すぐに元の位置へ戻す
//! - TouchDesk 以外の上でのタッチは通すが、離したあとカーソルを元の位置へ戻す
//! - フックは専用スレッドで動かし、処理は位置の記録とメッセージ送信だけにする（入力全体を遅らせないため）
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

/// タッチ入力のあと、カーソル位置を見張り続ける時間（ミリ秒）
#[cfg_attr(not(windows), allow(dead_code))]
const WATCH_AFTER_TOUCH_MS: u64 = 300;
/// 見張っている間の確認間隔（ミリ秒）
#[cfg_attr(not(windows), allow(dead_code))]
const WATCH_INTERVAL_MS: u64 = 4;
/// TouchDesk 以外でタッチを離してからカーソルを戻すまでの時間（Windows がカーソルを動かし終えてから）
#[cfg_attr(not(windows), allow(dead_code))]
const RESTORE_DELAY_MS: u64 = 60;

/// 次に起きるまでの待ち時間（ミリ秒）。None = 予定なし（メッセージが来るまで待つ）
#[cfg_attr(not(windows), allow(dead_code))]
fn next_wait_ms(now: u64, watch_until: u64, restore_at: Option<u64>) -> Option<u64> {
    let watch = (now < watch_until).then_some(WATCH_INTERVAL_MS);
    let restore = restore_at.map(|t| t.saturating_sub(now));
    match (watch, restore) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

/// カーソルを本物のマウスの位置へ戻すべきか（タッチが TouchDesk の上へカーソルを動かした）
#[cfg_attr(not(windows), allow(dead_code))]
fn should_pin(cursor: (i32, i32), last_real: Option<(i32, i32)>, cursor_over_ours: bool) -> bool {
    matches!(last_real, Some(l) if l != cursor) && cursor_over_ours
}

#[cfg(windows)]
mod imp {
    use super::{is_touch_or_pen, next_wait_ms, should_pin, RESTORE_DELAY_MS, WATCH_AFTER_TOUCH_MS};
    use std::sync::atomic::{AtomicBool, AtomicI32, AtomicIsize, AtomicU32, AtomicU64, Ordering};
    use std::sync::mpsc;
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};
    use windows::core::w;
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::{GetCurrentThreadId, INFINITE};
    use windows::Win32::UI::Input::{RegisterRawInputDevices, RAWINPUTDEVICE, RIDEV_INPUTSINK};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, CreateWindowExW, DestroyWindow, DispatchMessageW, GetAncestor, GetCursorPos, MsgWaitForMultipleObjects, PeekMessageW,
        PostThreadMessageW, SetCursorPos, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, WindowFromPoint, GA_ROOT, HWND_MESSAGE,
        MSG, MSLLHOOKSTRUCT, PM_NOREMOVE, PM_REMOVE, QS_ALLINPUT, WH_MOUSE_LL, WINDOW_EX_STYLE, WINDOW_STYLE, WM_APP, WM_INPUT, WM_LBUTTONDOWN,
        WM_LBUTTONUP, WM_QUIT, WM_RBUTTONDOWN, WM_RBUTTONUP,
    };

    /// TouchDesk 以外でのタッチを離した（または画面側から依頼された）: 少し後にカーソルを戻す
    const WM_RESTORE: u32 = WM_APP + 0x51;
    /// タッチ由来のマウス入力が来た: 見張りを延長する
    const WM_TOUCHED: u32 = WM_APP + 0x52;

    /// フックスレッドの ID（0 = 停止中）
    static THREAD: AtomicU32 = AtomicU32::new(0);
    static HAVE_LAST: AtomicBool = AtomicBool::new(false);
    static LAST_X: AtomicI32 = AtomicI32::new(0);
    static LAST_Y: AtomicI32 = AtomicI32::new(0);
    /// TouchDesk のメインウィンドウ
    static OURS: AtomicIsize = AtomicIsize::new(0);
    /// TouchDesk の上で押されたタッチを、離すまで捨て続けている
    static SWALLOWING: AtomicBool = AtomicBool::new(false);
    /// タッチ入力を見張る期限（起動からのミリ秒）
    static WATCH_UNTIL: AtomicU64 = AtomicU64::new(0);

    fn now_ms() -> u64 {
        static START: OnceLock<Instant> = OnceLock::new();
        START.get_or_init(Instant::now).elapsed().as_millis() as u64
    }

    fn extend_watch() {
        WATCH_UNTIL.fetch_max(now_ms() + WATCH_AFTER_TOUCH_MS, Ordering::Relaxed);
    }

    fn touching() -> bool {
        now_ms() < WATCH_UNTIL.load(Ordering::Relaxed)
    }

    unsafe fn over_ours(pt: POINT) -> bool {
        let ours = OURS.load(Ordering::Relaxed);
        if ours == 0 {
            return false;
        }
        let h = WindowFromPoint(pt);
        !h.is_invalid() && GetAncestor(h, GA_ROOT).0 as isize == ours
    }

    fn post(msg: u32) {
        let tid = THREAD.load(Ordering::Relaxed);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, msg, WPARAM(0), LPARAM(0));
            }
        }
    }

    fn remember(x: i32, y: i32) {
        LAST_X.store(x, Ordering::Relaxed);
        LAST_Y.store(y, Ordering::Relaxed);
        HAVE_LAST.store(true, Ordering::Relaxed);
    }

    fn last_real() -> Option<(i32, i32)> {
        HAVE_LAST
            .load(Ordering::Relaxed)
            .then(|| (LAST_X.load(Ordering::Relaxed), LAST_Y.load(Ordering::Relaxed)))
    }

    unsafe extern "system" fn hook(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        if code >= 0 && lp.0 != 0 {
            let info = &*(lp.0 as *const MSLLHOOKSTRUCT);
            if !is_touch_or_pen(info.dwExtraInfo) {
                // タッチ中に TouchDesk の上で起きた署名なしの入力は、タッチパネルがマウスとしても送っている
                // 可能性があるので「本物のマウスの位置」としては覚えない
                if !(touching() && over_ours(info.pt)) {
                    remember(info.pt.x, info.pt.y);
                }
            } else {
                extend_watch();
                post(WM_TOUCHED);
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
                    post(WM_RESTORE);
                }
            }
        }
        CallNextHookEx(None, code, wp, lp)
    }

    /// タッチでカーソルが TouchDesk の上へ移っていたら、本物のマウスの位置へ戻す
    unsafe fn pin_if_moved_by_touch() {
        let mut p = POINT::default();
        if GetCursorPos(&mut p).is_err() {
            return;
        }
        let last = last_real();
        if should_pin((p.x, p.y), last, over_ours(p)) {
            if let Some((x, y)) = last {
                let _ = SetCursorPos(x, y);
            }
        }
    }

    /// タッチパネル（デジタイザー）の Raw Input を受け取るメッセージ専用ウィンドウ。
    /// マウス・キーボードは登録しない（Tauri 側の登録を上書きしないため）
    unsafe fn create_touch_listener(module: Option<HINSTANCE>) -> Option<HWND> {
        let hwnd = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("TouchDesk cursor guard"), WINDOW_STYLE(0), 0, 0, 0, 0, Some(HWND_MESSAGE), None, module, None).ok()?;
        let devs = [
            // タッチスクリーン
            RAWINPUTDEVICE { usUsagePage: 0x0D, usUsage: 0x04, dwFlags: RIDEV_INPUTSINK, hwndTarget: hwnd },
            // ペン
            RAWINPUTDEVICE { usUsagePage: 0x0D, usUsage: 0x02, dwFlags: RIDEV_INPUTSINK, hwndTarget: hwnd },
        ];
        if RegisterRawInputDevices(&devs, std::mem::size_of::<RAWINPUTDEVICE>() as u32).is_err() {
            let _ = DestroyWindow(hwnd);
            return None;
        }
        Some(hwnd)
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
            // Raw Input が使えなくても、フックだけで従来どおり動く
            let listener = create_touch_listener(module);
            THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
            let _ = ready.send(true);

            let mut restore_at: Option<u64> = None;
            'outer: loop {
                let wait = next_wait_ms(now_ms(), WATCH_UNTIL.load(Ordering::Relaxed), restore_at).map_or(INFINITE, |ms| ms as u32);
                if wait > 0 {
                    let _ = MsgWaitForMultipleObjects(None, false, wait, QS_ALLINPUT);
                }
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    match msg.message {
                        WM_QUIT => break 'outer,
                        WM_INPUT => extend_watch(),
                        WM_RESTORE => restore_at = Some(now_ms() + RESTORE_DELAY_MS),
                        _ => {}
                    }
                    // WM_INPUT の後片付けは DefWindowProc が行うので、ウィンドウ宛ては配送する
                    if !msg.hwnd.is_invalid() {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
                let now = now_ms();
                if now < WATCH_UNTIL.load(Ordering::Relaxed) {
                    pin_if_moved_by_touch();
                }
                if restore_at.is_some_and(|t| now >= t) {
                    restore_at = None;
                    if let Some((x, y)) = last_real() {
                        let _ = SetCursorPos(x, y);
                    }
                }
            }
            if let Some(h) = listener {
                let _ = DestroyWindow(h);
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
        post(WM_RESTORE);
    }
}

#[cfg(test)]
mod tests {
    use super::{is_touch_or_pen, next_wait_ms, should_pin, WATCH_INTERVAL_MS};

    #[test]
    fn signature() {
        assert!(is_touch_or_pen(0xFF51_5780)); // タッチ
        assert!(is_touch_or_pen(0xFF51_5700)); // ペン
        assert!(!is_touch_or_pen(0));
        assert!(!is_touch_or_pen(0x1234_5678));
    }

    #[test]
    fn wait_schedule() {
        assert_eq!(next_wait_ms(100, 0, None), None); // 何も予定がなければメッセージを待つ
        assert_eq!(next_wait_ms(100, 400, None), Some(WATCH_INTERVAL_MS)); // タッチ中は短い間隔で確認
        assert_eq!(next_wait_ms(100, 0, Some(160)), Some(60));
        assert_eq!(next_wait_ms(100, 400, Some(102)), Some(2));
        assert_eq!(next_wait_ms(100, 0, Some(90)), Some(0)); // 期限切れはすぐ
    }

    #[test]
    fn pin_only_when_touch_moved_cursor_onto_touchdesk() {
        assert!(should_pin((1900, 500), Some((300, 300)), true));
        assert!(!should_pin((300, 300), Some((300, 300)), true)); // 本物のマウスで TouchDesk 上にいる
        assert!(!should_pin((1900, 500), Some((300, 300)), false)); // TouchDesk 以外（離した後に戻す）
        assert!(!should_pin((1900, 500), None, true));
    }
}
