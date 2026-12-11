//! タッチ入力の診断ツール（開発用）。入力を読むだけで、入力の送信・変更はしない。
//! `cargo run --release --bin touch-probe -- 20` で 20 秒間、マウスのボタン操作とその出どころを表示する。

#[cfg(not(windows))]
fn main() {
    eprintln!("Windows 専用です");
}

#[cfg(windows)]
fn main() {
    win::run();
}

#[cfg(windows)]
mod win {
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::core::w;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::UI::Input::{
        GetRawInputData, RegisterRawInputDevices, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER, RIDEV_INPUTSINK, RID_INPUT,
        GetRawInputDeviceInfoW, GetRawInputDeviceList, RAWINPUTDEVICELIST, RIDI_DEVICEINFO, RIDI_DEVICENAME, RID_DEVICE_INFO,
        RIM_TYPEHID, RIM_TYPEKEYBOARD, RIM_TYPEMOUSE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, HWND_MESSAGE, WINDOW_EX_STYLE, WINDOW_STYLE, WM_INPUT,
        CallNextHookEx, DispatchMessageW, GetAncestor, GetClassNameW, GetSystemMetrics, GetWindowTextW, KillTimer, PeekMessageW,
        SetTimer, SetWindowsHookExW, UnhookWindowsHookEx, WindowFromPoint, GA_ROOT, MSG, MSLLHOOKSTRUCT, PM_REMOVE, SM_DIGITIZER,
        SM_MAXIMUMTOUCHES, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_RBUTTONDOWN, WM_RBUTTONUP,
    };

    use std::sync::atomic::{AtomicU32, Ordering};
    static MOVES_MOUSE: AtomicU32 = AtomicU32::new(0);
    static MOVES_TOUCH: AtomicU32 = AtomicU32::new(0);

    fn origin(extra: usize, flags: u32) -> String {
        let sig = (extra & 0xFFFF_FF00) == 0xFF51_5700;
        let kind = if !sig {
            "マウス"
        } else if extra & 0x80 != 0 {
            "タッチ由来"
        } else {
            "ペン由来"
        };
        let injected = if flags & 0x1 != 0 { " / 注入(LLMHF_INJECTED)" } else { "" };
        format!("{kind}{injected} extra=0x{extra:08X}")
    }

    unsafe fn window_desc(pt: POINT) -> String {
        let h = WindowFromPoint(pt);
        let root = GetAncestor(h, GA_ROOT);
        let mut cls = [0u16; 128];
        let mut title = [0u16; 128];
        let n1 = GetClassNameW(h, &mut cls) as usize;
        let n2 = GetWindowTextW(root, &mut title) as usize;
        format!(
            "子={} 最上位=「{}」",
            String::from_utf16_lossy(&cls[..n1]),
            String::from_utf16_lossy(&title[..n2])
        )
    }

    unsafe extern "system" fn hook(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        if code >= 0 {
            let i = &*(lp.0 as *const MSLLHOOKSTRUCT);
            let m = wp.0 as u32;
            let name = match m {
                WM_LBUTTONDOWN => Some("左ボタン押下"),
                WM_LBUTTONUP => Some("左ボタン離す"),
                WM_RBUTTONDOWN => Some("右ボタン押下"),
                WM_RBUTTONUP => Some("右ボタン離す"),
                _ => None,
            };
            if m == WM_MOUSEMOVE {
                if (i.dwExtraInfo & 0xFFFF_FF00) == 0xFF51_5700 {
                    MOVES_TOUCH.fetch_add(1, Ordering::Relaxed);
                } else {
                    MOVES_MOUSE.fetch_add(1, Ordering::Relaxed);
                }
            }
            if let Some(n) = name {
                println!("{n} ({}, {}) {} {}", i.pt.x, i.pt.y, origin(i.dwExtraInfo, i.flags), window_desc(i.pt));
            }
        }
        CallNextHookEx(None, code, wp, lp)
    }

    use std::collections::HashMap;
    use std::sync::Mutex;
    static NAMES: Mutex<Option<HashMap<isize, String>>> = Mutex::new(None);
    static HID_COUNT: Mutex<Option<HashMap<String, u32>>> = Mutex::new(None);

    unsafe fn dev_name(h: HANDLE) -> String {
        let key = h.0 as isize;
        let mut g = NAMES.lock().unwrap();
        let map = g.get_or_insert_with(HashMap::new);
        if let Some(n) = map.get(&key) {
            return n.clone();
        }
        let mut nsz = 0u32;
        GetRawInputDeviceInfoW(Some(h), RIDI_DEVICENAME, None, &mut nsz);
        let mut name = vec![0u16; nsz as usize + 1];
        GetRawInputDeviceInfoW(Some(h), RIDI_DEVICENAME, Some(name.as_mut_ptr() as *mut _), &mut nsz);
        let full = String::from_utf16_lossy(&name);
        // VID_xxxx&PID_xxxx&MI_xx&Colxx の部分だけ
        let short = full.split('#').nth(1).unwrap_or(if h.0.is_null() { "(デバイスなし=合成入力)" } else { "?" }).to_string();
        map.insert(key, short.clone());
        short
    }

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM, _id: usize, _d: usize) -> LRESULT {
        if msg == WM_INPUT {
            let mut buf = [0u8; 8192];
            let mut sz = buf.len() as u32;
            let got = GetRawInputData(HRAWINPUT(lp.0 as _), RID_INPUT, Some(buf.as_mut_ptr() as *mut _), &mut sz, std::mem::size_of::<RAWINPUTHEADER>() as u32);
            if got != u32::MAX && got as usize >= std::mem::size_of::<RAWINPUTHEADER>() {
                let ri = &*(buf.as_ptr() as *const RAWINPUT);
                let dev = dev_name(ri.header.hDevice);
                if ri.header.dwType == 0 {
                    let m = ri.data.mouse;
                    let bf = m.Anonymous.Anonymous.usButtonFlags;
                    if bf != 0 {
                        println!(
                            "[RawInput マウス] {dev} ボタン=0x{bf:04X} {} x={} y={} extra=0x{:08X}",
                            if m.usFlags.0 & 1 != 0 { "絶対座標" } else { "相対" },
                            m.lLastX, m.lLastY, m.ulExtraInformation
                        );
                    }
                } else if ri.header.dwType == 2 {
                    let mut g = HID_COUNT.lock().unwrap();
                    let c = g.get_or_insert_with(HashMap::new).entry(dev.clone()).or_insert(0);
                    *c += 1;
                    if *c <= 3 || *c % 50 == 0 {
                        println!("[RawInput タッチ HID] {dev} 受信 {} 回目", c);
                    }
                }
            }
        }
        windows::Win32::UI::Shell::DefSubclassProc(hwnd, msg, wp, lp)
    }

    unsafe fn raw_sink() {
        let hinst = GetModuleHandleW(None).ok().map(|h| windows::Win32::Foundation::HINSTANCE(h.0)).unwrap_or_default();
        let Ok(hwnd) = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!(""), WINDOW_STYLE(0), 0, 0, 0, 0, Some(HWND_MESSAGE), None, Some(hinst), None) else {
            println!("Raw Input 用ウィンドウを作れませんでした");
            return;
        };
        let _ = windows::Win32::UI::Shell::SetWindowSubclass(hwnd, Some(wndproc), 1, 0);
        let devs = [
            RAWINPUTDEVICE { usUsagePage: 0x01, usUsage: 0x02, dwFlags: RIDEV_INPUTSINK, hwndTarget: hwnd },
            RAWINPUTDEVICE { usUsagePage: 0x0D, usUsage: 0x04, dwFlags: RIDEV_INPUTSINK, hwndTarget: hwnd },
        ];
        if let Err(e) = RegisterRawInputDevices(&devs, std::mem::size_of::<RAWINPUTDEVICE>() as u32) {
            println!("Raw Input を登録できませんでした: {e}");
        }
    }

    fn devices() {
        unsafe {
            let mut n = 0u32;
            let sz = std::mem::size_of::<RAWINPUTDEVICELIST>() as u32;
            GetRawInputDeviceList(None, &mut n, sz);
            let mut list = vec![RAWINPUTDEVICELIST::default(); n as usize];
            let got = GetRawInputDeviceList(Some(list.as_mut_ptr()), &mut n, sz);
            if got == u32::MAX {
                println!("入力デバイス一覧を取得できませんでした");
                return;
            }
            println!("== 入力デバイス ({got} 台) ==");
            for d in &list[..got as usize] {
                let mut info = RID_DEVICE_INFO { cbSize: std::mem::size_of::<RID_DEVICE_INFO>() as u32, ..Default::default() };
                let mut isz = info.cbSize;
                GetRawInputDeviceInfoW(Some(d.hDevice), RIDI_DEVICEINFO, Some(&mut info as *mut _ as *mut _), &mut isz);
                let mut nsz = 0u32;
                GetRawInputDeviceInfoW(Some(d.hDevice), RIDI_DEVICENAME, None, &mut nsz);
                let mut name = vec![0u16; nsz as usize + 1];
                GetRawInputDeviceInfoW(Some(d.hDevice), RIDI_DEVICENAME, Some(name.as_mut_ptr() as *mut _), &mut nsz);
                let name = String::from_utf16_lossy(&name).trim_end_matches('\0').to_string();
                let kind = match d.dwType {
                    RIM_TYPEMOUSE => "マウス".to_string(),
                    RIM_TYPEKEYBOARD => "キーボード".to_string(),
                    RIM_TYPEHID => {
                        let h = info.Anonymous.hid;
                        let what = match (h.usUsagePage, h.usUsage) {
                            (0x0D, 0x04) => "タッチスクリーン",
                            (0x0D, 0x02) => "ペン",
                            (0x0D, 0x05) => "タッチパッド",
                            (0x0D, _) => "デジタイザー",
                            _ => "その他 HID",
                        };
                        format!("{what} (UsagePage 0x{:02X} Usage 0x{:02X})", h.usUsagePage, h.usUsage)
                    }
                    _ => "不明".to_string(),
                };
                println!("- {kind}: {name}");
            }
        }
    }

    pub fn run() {
        let secs: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(20).clamp(5, 120);
        unsafe {
            let dig = GetSystemMetrics(SM_DIGITIZER);
            let maxt = GetSystemMetrics(SM_MAXIMUMTOUCHES);
            println!("SM_DIGITIZER=0x{dig:X}（0x40=準備完了, 0x1=内蔵タッチ, 0x2=外付けタッチ）SM_MAXIMUMTOUCHES={maxt}");
        }
        devices();
        println!("== {secs} 秒間、マウスのボタン操作を記録します。タッチパネルを何回かタッチしてください ==");
        unsafe {
            let module = GetModuleHandleW(None).ok().map(|h| windows::Win32::Foundation::HINSTANCE(h.0));
            let hk = match SetWindowsHookExW(WH_MOUSE_LL, Some(hook), module, 0) {
                Ok(h) => h,
                Err(e) => {
                    println!("フックを設定できませんでした: {e}");
                    return;
                }
            };
            raw_sink();
            let timer = SetTimer(None::<HWND>, 0, 100, None);
            let end = Instant::now() + Duration::from_secs(secs);
            let mut msg = MSG::default();
            while Instant::now() < end {
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    DispatchMessageW(&msg);
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            let _ = KillTimer(None, timer);
            let _ = UnhookWindowsHookEx(hk);
            if let Some(m) = HID_COUNT.lock().unwrap().as_ref() {
                for (d, c) in m {
                    println!("タッチ HID 受信合計: {d} = {c} 回");
                }
            }
            println!("移動イベント: マウス={} タッチ・ペン由来={}", MOVES_MOUSE.load(Ordering::Relaxed), MOVES_TOUCH.load(Ordering::Relaxed));
        }
    }
}
