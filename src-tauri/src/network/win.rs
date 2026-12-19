//! Windows 実装（IP Helper API）。unsafe はこのファイルに閉じ込める。

use super::{kind_of, InterfaceCounters, PingResult};
use crate::error::{AppError, AppResult};
use std::net::Ipv4Addr;
use windows::Win32::Foundation::{ERROR_SUCCESS, HANDLE};
use windows::Win32::NetworkManagement::IpHelper::{
    FreeMibTable, GetIfTable2, IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY, IP_SUCCESS, MIB_IF_ROW2,
    MIB_IF_TABLE2,
};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;

fn wide(buf: &[u16]) -> String {
    let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..n])
}

/// InterfaceAndOperStatusFlags: bit0 = HardwareInterface, bit1 = FilterInterface
fn is_physical(row: &MIB_IF_ROW2) -> bool {
    let f = row.InterfaceAndOperStatusFlags._bitfield;
    (f & 0b01) != 0 && (f & 0b10) == 0
}

pub fn interfaces() -> AppResult<Vec<InterfaceCounters>> {
    let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
    let r = unsafe { GetIfTable2(&mut table) };
    if r != ERROR_SUCCESS || table.is_null() {
        return Err(AppError::Os(format!("GetIfTable2 が失敗しました ({})", r.0)));
    }
    let mut out = Vec::new();
    unsafe {
        let n = (*table).NumEntries as usize;
        let rows = std::slice::from_raw_parts((*table).Table.as_ptr(), n);
        for row in rows {
            if row.OperStatus != IfOperStatusUp || !is_physical(row) || row.Type == 24 {
                continue;
            }
            let speed = row.ReceiveLinkSpeed.max(row.TransmitLinkSpeed);
            out.push(InterfaceCounters {
                id: format!("{:016X}", row.InterfaceLuid.Value),
                name: wide(&row.Alias),
                description: wide(&row.Description),
                kind: kind_of(row.Type).to_string(),
                rx_bytes: row.InOctets,
                tx_bytes: row.OutOctets,
                link_bps: (speed > 0 && speed != u64::MAX).then_some(speed),
            });
        }
        FreeMibTable(table as *const _);
    }
    Ok(out)
}

struct Icmp(HANDLE);
impl Drop for Icmp {
    fn drop(&mut self) {
        let _ = unsafe { IcmpCloseHandle(self.0) };
    }
}

pub fn ping(ip: Ipv4Addr, timeout_ms: u32) -> AppResult<PingResult> {
    let h = Icmp(unsafe { IcmpCreateFile() }?);
    let data = *b"touchdesk-ping00";
    // 応答バッファ: ICMP_ECHO_REPLY + データ + ICMP エラー用の余白 8 バイト
    let mut reply = vec![0u8; std::mem::size_of::<ICMP_ECHO_REPLY>() + data.len() + 8 + 64];
    // IPv4 アドレスはネットワークバイト順（メモリ上の並びがオクテット順）
    let addr = u32::from_ne_bytes(ip.octets());
    let n = unsafe {
        IcmpSendEcho(
            h.0,
            addr,
            data.as_ptr() as *const _,
            data.len() as u16,
            None,
            reply.as_mut_ptr() as *mut _,
            reply.len() as u32,
            timeout_ms,
        )
    };
    if n == 0 {
        return Ok(PingResult { ok: false, rtt_ms: None, message: Some("応答なし（タイムアウト）".into()) });
    }
    let r: ICMP_ECHO_REPLY = unsafe { std::ptr::read_unaligned(reply.as_ptr() as *const ICMP_ECHO_REPLY) };
    if r.Status == IP_SUCCESS {
        Ok(PingResult { ok: true, rtt_ms: Some(r.RoundTripTime), message: None })
    } else {
        Ok(PingResult { ok: false, rtt_ms: None, message: Some(format!("到達できません（状態 {}）", r.Status)) })
    }
}
