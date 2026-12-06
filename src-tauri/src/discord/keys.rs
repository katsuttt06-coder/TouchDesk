//! Discord のグローバルキーバインドを送るためのキー組み合わせの解析と送信。
//! 送信したキーは「前面のウィンドウ」にも届くため、通常の文字キー単独は禁止し、修飾キーか F13〜F24 などを必須にする。

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Combo {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub win: bool,
    /// 仮想キーコード
    pub vk: u16,
}

fn key_vk(name: &str) -> Option<u16> {
    let n = name.to_ascii_uppercase();
    if n.len() == 1 {
        let c = n.as_bytes()[0];
        if c.is_ascii_uppercase() || c.is_ascii_digit() {
            return Some(c as u16);
        }
    }
    if let Some(num) = n.strip_prefix('F').and_then(|x| x.parse::<u16>().ok()) {
        if (1..=24).contains(&num) {
            return Some(0x70 + num - 1);
        }
    }
    if let Some(num) = n.strip_prefix("NUMPAD").and_then(|x| x.parse::<u16>().ok()) {
        if num <= 9 {
            return Some(0x60 + num);
        }
    }
    Some(match n.as_str() {
        "PAUSE" => 0x13,
        "SCROLLLOCK" => 0x91,
        "INSERT" => 0x2D,
        "HOME" => 0x24,
        "END" => 0x23,
        "PAGEUP" => 0x21,
        "PAGEDOWN" => 0x22,
        _ => return None,
    })
}

/// "Ctrl+Shift+M" 形式を解析する
pub fn parse(s: &str) -> AppResult<Combo> {
    let err = |m: &str| AppError::InvalidInput(m.to_string());
    if s.is_empty() || s.len() > 64 {
        return Err(err("キーの指定が空か長すぎます"));
    }
    let parts: Vec<&str> = s.split('+').map(|p| p.trim()).collect();
    let (key, mods) = parts.split_last().ok_or_else(|| err("キーがありません"))?;
    let mut c = Combo { ctrl: false, shift: false, alt: false, win: false, vk: 0 };
    for m in mods {
        match m.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => c.ctrl = true,
            "shift" => c.shift = true,
            "alt" => c.alt = true,
            "win" | "meta" | "super" => c.win = true,
            _ => return Err(err("修飾キーは Ctrl / Shift / Alt / Win のみ使えます")),
        }
    }
    c.vk = key_vk(key).ok_or_else(|| err("使用できないキーです（A〜Z・0〜9・F1〜F24 など）"))?;
    let has_mod = c.ctrl || c.alt || c.win || c.shift;
    let special = (0x7C..=0x87).contains(&c.vk) || matches!(c.vk, 0x13 | 0x91); // F13-F24, Pause, ScrollLock
    if !has_mod && !special {
        return Err(err("ゲームなどへの誤入力を防ぐため、修飾キー（Ctrl など）と組み合わせてください"));
    }
    if c.ctrl && c.alt && c.vk == 0x2E {
        return Err(err("この組み合わせは使用できません"));
    }
    Ok(c)
}

#[cfg(windows)]
pub fn send(c: &Combo) -> AppResult<()> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VIRTUAL_KEY,
        VK_CONTROL, VK_LWIN, VK_MENU, VK_SHIFT,
    };
    let key = |vk: VIRTUAL_KEY, up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) }, time: 0, dwExtraInfo: 0 },
        },
    };
    let mut mods = Vec::new();
    if c.ctrl { mods.push(VK_CONTROL); }
    if c.shift { mods.push(VK_SHIFT); }
    if c.alt { mods.push(VK_MENU); }
    if c.win { mods.push(VK_LWIN); }
    let mut inputs: Vec<INPUT> = mods.iter().map(|m| key(*m, false)).collect();
    inputs.push(key(VIRTUAL_KEY(c.vk), false));
    inputs.push(key(VIRTUAL_KEY(c.vk), true));
    inputs.extend(mods.iter().rev().map(|m| key(*m, true)));
    let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize != inputs.len() {
        return Err(AppError::Os("キー入力を送信できませんでした（他のアプリにブロックされた可能性があります）".into()));
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn send(_: &Combo) -> AppResult<()> {
    Err(AppError::Unsupported("Windows 以外では利用できません".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_combos() {
        assert_eq!(parse("Ctrl+Shift+M").unwrap(), Combo { ctrl: true, shift: true, alt: false, win: false, vk: b'M' as u16 });
        assert_eq!(parse("F13").unwrap().vk, 0x7C);
        assert_eq!(parse("alt + f9").unwrap().vk, 0x78);
        assert!(parse("M").is_err()); // 修飾キーなしの文字は禁止
        assert!(parse("Ctrl+Alt+Delete").is_err());
        assert!(parse("Hyper+M").is_err());
        assert!(parse("Ctrl+Enter").is_err());
        assert!(parse("").is_err());
    }
}
