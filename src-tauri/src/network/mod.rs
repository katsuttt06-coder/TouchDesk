//! ネットワーク（送受信量・ping）。
//! 状態を持たない 2 つのコマンドだけを公開し、速度の計算と更新間隔はフロント側（表示中のウィジェット）が持つ。
//! 取得できない値は None（UI で「取得不可」）とし、推測値は返さない。

#[cfg(windows)]
mod win;

use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::net::Ipv4Addr;

/// 物理ネットワークアダプター 1 つ分の累積カウンター
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InterfaceCounters {
    /// インターフェース LUID（安定した識別子）
    pub id: String,
    /// 「イーサネット」「Wi-Fi」など Windows 上の名前
    pub name: String,
    pub description: String,
    /// "ethernet" | "wifi" | "other"
    pub kind: String,
    /// 起動以降の累積受信バイト数
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    /// リンク速度（bps）。不明なら None
    pub link_bps: Option<u64>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetworkSnapshot {
    /// UNIX 時刻（ms）
    pub ts: u64,
    pub interfaces: Vec<InterfaceCounters>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PingResult {
    pub ok: bool,
    /// 往復時間（ms）。失敗時は None
    pub rtt_ms: Option<u32>,
    /// 失敗理由（日本語）
    pub message: Option<String>,
}

/// ping の宛先を検証する。IPv4 アドレスのみ（名前解決はしない）。
/// 未指定・ブロードキャスト・マルチキャストは拒否。
pub fn validate_target(s: &str) -> AppResult<Ipv4Addr> {
    let s = s.trim();
    if s.is_empty() || s.len() > 15 || !s.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return Err(AppError::InvalidInput("宛先は IPv4 アドレス（例: 1.1.1.1）で指定してください".into()));
    }
    let ip: Ipv4Addr = s
        .parse()
        .map_err(|_| AppError::InvalidInput("宛先は IPv4 アドレス（例: 1.1.1.1）で指定してください".into()))?;
    if ip.is_unspecified() || ip.is_broadcast() || ip.is_multicast() {
        return Err(AppError::InvalidInput("この宛先には ping できません".into()));
    }
    Ok(ip)
}

/// タイムアウト（ms）を 200〜5000 に丸める
pub fn clamp_timeout(ms: u32) -> u32 {
    ms.clamp(200, 5000)
}

/// MIB_IF_ROW2.Type（IANA ifType）から種類を決める
pub fn kind_of(if_type: u32) -> &'static str {
    match if_type {
        6 => "ethernet",
        71 => "wifi",
        _ => "other",
    }
}

fn now_ms() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// 接続中の物理アダプターの累積カウンター
#[tauri::command]
pub fn network_snapshot() -> AppResult<NetworkSnapshot> {
    #[cfg(windows)]
    {
        let interfaces = win::interfaces()?;
        Ok(NetworkSnapshot { ts: now_ms(), interfaces })
    }
    #[cfg(not(windows))]
    {
        let _ = now_ms;
        Err(AppError::Unsupported("ネットワーク情報は Windows でのみ取得できます".into()))
    }
}

/// ICMP エコー 1 回（管理者権限不要の IcmpSendEcho を使用）
#[tauri::command]
pub async fn network_ping(target: String, timeout_ms: u32) -> AppResult<PingResult> {
    let ip = validate_target(&target)?;
    let timeout = clamp_timeout(timeout_ms);
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || win::ping(ip, timeout))
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
    }
    #[cfg(not(windows))]
    {
        let _ = (ip, timeout);
        Err(AppError::Unsupported("ping は Windows でのみ利用できます".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_accepts_ipv4() {
        assert_eq!(validate_target("1.1.1.1").unwrap(), Ipv4Addr::new(1, 1, 1, 1));
        assert_eq!(validate_target(" 192.168.0.1 ").unwrap(), Ipv4Addr::new(192, 168, 0, 1));
    }

    #[test]
    fn target_rejects_others() {
        for s in ["", "0.0.0.0", "255.255.255.255", "224.0.0.1", "example.com", "1.1.1", "1.1.1.1.1", "300.1.1.1", "::1", "1.1.1.1; calc", "1234567890123456"] {
            assert!(validate_target(s).is_err(), "{s}");
        }
    }

    #[test]
    fn timeout_is_clamped() {
        assert_eq!(clamp_timeout(0), 200);
        assert_eq!(clamp_timeout(1000), 1000);
        assert_eq!(clamp_timeout(60_000), 5000);
    }

    #[test]
    fn kinds() {
        assert_eq!(kind_of(6), "ethernet");
        assert_eq!(kind_of(71), "wifi");
        assert_eq!(kind_of(24), "other");
    }
}
