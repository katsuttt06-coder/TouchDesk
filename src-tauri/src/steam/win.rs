//! Windows 実装（レジストリから Steam の場所、ShellExecute で steam:// を開く）。unsafe はこのファイルに閉じ込める。

use crate::error::{AppError, AppResult};
use std::path::PathBuf;
use windows::core::{w, HSTRING};
use windows::Win32::System::Registry::{RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

fn reg_string(root: HKEY, subkey: windows::core::PCWSTR, value: windows::core::PCWSTR) -> Option<String> {
    let mut buf = [0u16; 1024];
    let mut size = (buf.len() * 2) as u32;
    let r = unsafe { RegGetValueW(root, subkey, value, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as *mut _), Some(&mut size)) };
    if r.is_err() {
        return None;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(0);
    let s = String::from_utf16_lossy(&buf[..len]).trim().to_string();
    (!s.is_empty()).then_some(s)
}

/// Steam のインストール先（HKCU の SteamPath → HKLM の InstallPath の順）
pub fn steam_root() -> Option<PathBuf> {
    let cands = [
        reg_string(HKEY_CURRENT_USER, w!("Software\\Valve\\Steam"), w!("SteamPath")),
        reg_string(HKEY_LOCAL_MACHINE, w!("SOFTWARE\\WOW6432Node\\Valve\\Steam"), w!("InstallPath")),
        reg_string(HKEY_LOCAL_MACHINE, w!("SOFTWARE\\Valve\\Steam"), w!("InstallPath")),
    ];
    cands
        .into_iter()
        .flatten()
        .map(|s| PathBuf::from(s.replace('/', "\\")))
        .find(|p| p.join("steamapps").is_dir())
}

/// `steam://rungameid/<数字>` だけを開く
pub fn open_steam_url(url: &str) -> AppResult<()> {
    let ok = url.strip_prefix("steam://rungameid/").map(|id| !id.is_empty() && id.len() <= 10 && id.bytes().all(|b| b.is_ascii_digit())).unwrap_or(false);
    if !ok {
        return Err(AppError::InvalidInput("この URL は開けません".into()));
    }
    let t = HSTRING::from(url);
    let r = unsafe { ShellExecuteW(None, w!("open"), &t, None, None, SW_SHOWNORMAL) };
    if (r.0 as isize) <= 32 {
        return Err(AppError::Os("Steam を起動できませんでした".into()));
    }
    Ok(())
}
