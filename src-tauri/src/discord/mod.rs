//! Discord 連携。
//! 1. キーバインド送信（基本）: ユーザーが Discord に設定したグローバルキーバインドを送る。状態は取得できない。
//! 2. RPC（任意）: ユーザー自身の Discord アプリ（Client ID / Secret）を設定した場合のみ、状態取得と操作を行う。
//! 禁止事項: ユーザートークンの取得、Self-bot、非公式 API、クライアント改変、プロセスへの注入。

#![cfg_attr(not(windows), allow(dead_code))]
pub mod keys;
#[cfg(windows)]
mod rpc;
pub mod state;

use crate::error::{AppError, AppResult};
use crate::{secrets, shell};
use serde::Serialize;
use state::RpcState;
use std::sync::Arc;
use tauri::State;
use std::sync::Mutex;
use tokio::sync::mpsc;

#[cfg(windows)]
use rpc::RpcCmd;
#[cfg(not(windows))]
#[derive(Debug)]
pub enum RpcCmd {
    Reconnect,
    SetMute(bool),
    SetDeaf(bool),
    Disconnect,
}

pub struct DiscordService {
    tx: mpsc::Sender<RpcCmd>,
    state: Arc<Mutex<RpcState>>,
}

impl DiscordService {
    pub fn start(notify: Arc<dyn Fn(&RpcState) + Send + Sync>) -> Self {
        let (tx, rx) = mpsc::channel(16);
        let state = Arc::new(Mutex::new(RpcState::default()));
        #[cfg(windows)]
        {
            let st = state.clone();
            // 状態は常に Rust 側で保持し、discord_status で再取得できるようにする
            let notify2: Arc<dyn Fn(&RpcState) + Send + Sync> = Arc::new(move |s: &RpcState| {
                if let Ok(mut g) = st.lock() {
                    *g = s.clone();
                }
                notify(s);
            });
            tauri::async_runtime::spawn(rpc::run(rx, notify2));
        }
        #[cfg(not(windows))]
        {
            let _ = (rx, notify);
        }
        Self { tx, state }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordStatus {
    /// Discord のプロセスが動いているか（None = 確認できない）
    pub running: Option<bool>,
    pub rpc_configured: bool,
    pub rpc: RpcState,
}

#[cfg(windows)]
fn discord_running() -> Option<bool> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut found = false;
        if Process32FirstW(snap, &mut e).is_ok() {
            loop {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                let name = String::from_utf16_lossy(&e.szExeFile[..len]).to_ascii_lowercase();
                if matches!(name.as_str(), "discord.exe" | "discordptb.exe" | "discordcanary.exe") {
                    found = true;
                    break;
                }
                if Process32NextW(snap, &mut e).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
        Some(found)
    }
}

#[cfg(not(windows))]
fn discord_running() -> Option<bool> {
    None
}

fn rpc_configured() -> bool {
    matches!(secrets::get("discord.client_id"), Ok(Some(_))) && matches!(secrets::get("discord.client_secret"), Ok(Some(_)))
}

#[tauri::command]
pub async fn discord_status(svc: State<'_, DiscordService>) -> AppResult<DiscordStatus> {
    Ok(DiscordStatus { running: discord_running(), rpc_configured: rpc_configured(), rpc: svc.state.lock().map(|g| g.clone()).unwrap_or_default() })
}

/// Discord を起動、または既に起動していれば前面に表示する（discord:// を開く）
#[tauri::command]
pub async fn discord_open() -> AppResult<()> {
    shell::open_url("discord://")
}

/// キーバインドを送信する。状態は変わったかどうか確認できない
#[tauri::command]
pub async fn discord_send_keys(combo: String) -> AppResult<()> {
    let c = keys::parse(&combo)?;
    keys::send(&c)
}

/// キーバインドの形式チェックのみ（設定画面用）
#[tauri::command]
pub fn discord_validate_keys(combo: String) -> AppResult<()> {
    keys::parse(&combo).map(|_| ())
}

#[tauri::command]
pub async fn discord_rpc(svc: State<'_, DiscordService>, action: String, value: Option<bool>) -> AppResult<()> {
    let cmd = match (action.as_str(), value) {
        ("mute", Some(v)) => RpcCmd::SetMute(v),
        ("deafen", Some(v)) => RpcCmd::SetDeaf(v),
        ("disconnect", _) => RpcCmd::Disconnect,
        ("reconnect", _) => RpcCmd::Reconnect,
        _ => return Err(AppError::InvalidInput("不明な操作です".into())),
    };
    svc.tx.send(cmd).await.map_err(|_| AppError::Internal("Discord 連携が停止しています".into()))
}

/// RPC 用の Client ID / Secret を保存（空なら削除して RPC を無効化）
#[tauri::command]
pub async fn discord_set_client(svc: State<'_, DiscordService>, client_id: String, client_secret: String) -> AppResult<()> {
    let (id, secret) = (client_id.trim(), client_secret.trim());
    if id.is_empty() {
        secrets::delete("discord.client_id")?;
        secrets::delete("discord.client_secret")?;
        secrets::delete("discord.refresh_token")?;
    } else {
        if id.len() > 25 || !id.chars().all(|c| c.is_ascii_digit()) {
            return Err(AppError::InvalidInput("Client ID は数字のみです".into()));
        }
        if secret.is_empty() || secret.len() > 100 || !secret.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err(AppError::InvalidInput("Client Secret の形式が正しくありません".into()));
        }
        secrets::set("discord.client_id", id)?;
        secrets::set("discord.client_secret", secret)?;
        secrets::delete("discord.refresh_token")?;
    }
    let _ = svc.tx.send(RpcCmd::Reconnect).await;
    Ok(())
}
