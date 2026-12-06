//! 既定のブラウザ・アプリで URL を開く。任意コマンド実行を防ぐため、開ける URL は許可リストで制限する。
use crate::error::{AppError, AppResult};

const ALLOWED_PREFIXES: &[&str] = &[
    "https://accounts.google.com/o/oauth2/",
    "https://calendar.google.com/",
    "https://www.google.com/calendar/",
    "discord://",
    "ms-settings:sound",
];

pub fn is_allowed(url: &str) -> bool {
    url.len() <= 4096
        && !url.chars().any(|c| c.is_control() || c == '"' || c == ' ')
        && ALLOWED_PREFIXES.iter().any(|p| url.starts_with(p))
}

pub fn open_url(url: &str) -> AppResult<()> {
    if !is_allowed(url) {
        return Err(AppError::InvalidInput("この URL は開けません".into()));
    }
    #[cfg(windows)]
    {
        use windows::core::{w, HSTRING};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let target = HSTRING::from(url);
        let r = unsafe { ShellExecuteW(None, w!("open"), &target, None, None, SW_SHOWNORMAL) };
        if (r.0 as isize) <= 32 {
            return Err(AppError::Os("URL を開けませんでした".into()));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err(AppError::Unsupported("Windows 以外では利用できません".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn allowlist() {
        assert!(is_allowed("https://calendar.google.com/calendar/r"));
        assert!(is_allowed("https://www.google.com/calendar/event?eid=abc"));
        assert!(is_allowed("discord://"));
        assert!(!is_allowed("https://evil.example.com/"));
        assert!(!is_allowed("https://calendar.google.com.evil.com/"));
        assert!(!is_allowed("file:///C:/Windows/System32/cmd.exe"));
        assert!(!is_allowed("https://calendar.google.com/\" & calc"));
    }
}
