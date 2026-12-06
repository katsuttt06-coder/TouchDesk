#![cfg_attr(not(windows), allow(dead_code))]
//! PDH のインスタンス名の解析（プラットフォーム非依存・テストあり）
use std::collections::HashMap;

/// "pid_1234_luid_0x00000000_0x0000D1A5_phys_0_eng_0_engtype_3D" → ("0x00000000_0x0000D1A5", "3D")
pub fn parse_engine_instance(name: &str) -> Option<(String, String)> {
    let luid = parse_luid(name)?;
    let engtype = name.split("engtype_").nth(1)?.to_string();
    Some((luid, engtype))
}

/// インスタンス名から LUID 部分を取り出す（大文字に正規化）
pub fn parse_luid(name: &str) -> Option<String> {
    let rest = name.split("luid_").nth(1)?;
    let mut parts = rest.split('_');
    let hi = parts.next()?;
    let lo = parts.next()?;
    if !hi.starts_with("0x") || !lo.starts_with("0x") {
        return None;
    }
    Some(format!("0x{}_0x{}", hi[2..].to_uppercase(), lo[2..].to_uppercase()))
}

pub fn luid_key(high: i32, low: u32) -> String {
    format!("0x{:08X}_0x{:08X}", high as u32, low)
}

/// エンジン別使用率をアダプター単位にまとめる。
/// タスクマネージャーと同様に「エンジン種別ごとに全プロセスを合計 → 種別の最大値」を使用率とする。
pub fn aggregate_engine_usage<'a>(items: impl IntoIterator<Item = (&'a str, f64)>) -> HashMap<String, f32> {
    let mut per_type: HashMap<(String, String), f64> = HashMap::new();
    for (name, v) in items {
        if let Some(key) = parse_engine_instance(name) {
            *per_type.entry(key).or_default() += v.max(0.0);
        }
    }
    let mut out: HashMap<String, f32> = HashMap::new();
    for ((luid, _), v) in per_type {
        let e = out.entry(luid).or_default();
        *e = e.max(v.min(100.0) as f32);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_engine_names() {
        assert_eq!(
            parse_engine_instance("pid_1234_luid_0x00000000_0x0000d1a5_phys_0_eng_0_engtype_3D"),
            Some(("0x00000000_0x0000D1A5".into(), "3D".into()))
        );
        assert_eq!(parse_luid("luid_0x00000000_0x0000D1A5_phys_0"), Some("0x00000000_0x0000D1A5".into()));
        assert_eq!(parse_luid("garbage"), None);
        assert_eq!(luid_key(0, 0xD1A5), "0x00000000_0x0000D1A5");
    }

    #[test]
    fn aggregates_like_task_manager() {
        let items = vec![
            ("pid_1_luid_0x0_0xA_phys_0_eng_0_engtype_3D", 30.0),
            ("pid_2_luid_0x0_0xA_phys_0_eng_0_engtype_3D", 25.0),
            ("pid_2_luid_0x0_0xA_phys_0_eng_5_engtype_VideoDecode", 70.0),
            ("pid_3_luid_0x0_0xB_phys_0_eng_0_engtype_3D", 150.0),
        ];
        let m = aggregate_engine_usage(items);
        assert_eq!(m["0x0_0xA"], 70.0);
        assert_eq!(m["0x0_0xB"], 100.0);
    }
}
