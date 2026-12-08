//! IPC 入力の検証（プラットフォーム非依存。単体テストあり）

use crate::error::{AppError, AppResult};

pub const MAX_JSON_BYTES: usize = 4 * 1024 * 1024;

/// Windows のオーディオエンドポイント ID の形式を検証する。
/// 例: `{0.0.0.00000000}.{8f0b5c2e-1234-4d6e-9abc-0123456789ab}`
pub fn device_id(id: &str) -> AppResult<()> {
    if id.is_empty() || id.len() > 512 {
        return Err(AppError::InvalidInput("デバイス ID の長さが不正です".into()));
    }
    let ok = id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '{' | '}' | '.' | '-' | '_' | '#' | '&' | '\\' | '?'));
    if !ok {
        return Err(AppError::InvalidInput("デバイス ID に使用できない文字が含まれています".into()));
    }
    Ok(())
}

pub fn device_ids(ids: &[String]) -> AppResult<()> {
    if ids.len() > 64 {
        return Err(AppError::InvalidInput("デバイス数が多すぎます".into()));
    }
    ids.iter().try_for_each(|i| device_id(i))
}

/// ウィンドウの背景効果の種類
pub fn window_effect(s: &str) -> AppResult<&'static str> {
    match s {
        "none" => Ok("none"),
        "blur" => Ok("blur"),
        "acrylic" => Ok("acrylic"),
        _ => Err(AppError::InvalidInput("ウィンドウ効果の種類が不正です".into())),
    }
}

/// 音量（0.0〜1.0）
pub fn volume(v: f32) -> AppResult<f32> {
    if !v.is_finite() || !(0.0..=1.0).contains(&v) {
        return Err(AppError::InvalidInput("音量は 0〜1 の範囲で指定してください".into()));
    }
    Ok(v)
}

/// JSON オブジェクト文字列（サイズ上限つき）
pub fn json_object(s: &str) -> AppResult<serde_json::Value> {
    if s.len() > MAX_JSON_BYTES {
        return Err(AppError::InvalidInput("データが大きすぎます".into()));
    }
    let v: serde_json::Value =
        serde_json::from_str(s).map_err(|e| AppError::InvalidInput(format!("JSON が不正です: {e}")))?;
    if !v.is_object() {
        return Err(AppError::InvalidInput("JSON オブジェクトではありません".into()));
    }
    Ok(v)
}

pub fn monitor_name(s: &str) -> AppResult<()> {
    if s.len() > 256 || s.chars().any(|c| c.is_control()) {
        return Err(AppError::InvalidInput("モニター名が不正です".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_real_endpoint_ids() {
        assert!(device_id("{0.0.0.00000000}.{8f0b5c2e-1234-4d6e-9abc-0123456789ab}").is_ok());
        assert!(device_id("{0.0.1.00000000}.{AABBCCDD-0000-1111-2222-333344445555}").is_ok());
    }

    #[test]
    fn window_effect_kinds() {
        assert_eq!(window_effect("blur").unwrap(), "blur");
        assert_eq!(window_effect("acrylic").unwrap(), "acrylic");
        assert_eq!(window_effect("none").unwrap(), "none");
        assert!(window_effect("mica; rm").is_err());
        assert!(window_effect("").is_err());
    }

    #[test]
    fn rejects_bad_ids() {
        assert!(device_id("").is_err());
        assert!(device_id("a b").is_err());
        assert!(device_id("x\"; rm -rf").is_err());
        assert!(device_id(&"a".repeat(600)).is_err());
    }

    #[test]
    fn volume_range() {
        assert!(volume(0.0).is_ok());
        assert!(volume(1.0).is_ok());
        assert!(volume(-0.01).is_err());
        assert!(volume(1.01).is_err());
        assert!(volume(f32::NAN).is_err());
    }

    #[test]
    fn json_validation() {
        assert!(json_object("{\"a\":1}").is_ok());
        assert!(json_object("[1,2]").is_err());
        assert!(json_object("not json").is_err());
    }
}
