//! オーディオデバイス管理。
//! Windows では Core Audio API を専用スレッド（COM MTA）で扱う。
//! フロントエンドとは `commands` の型付きコマンドと "audio://event" イベントでやり取りする。

pub mod commands;
#[cfg(windows)]
mod policy_config;
#[cfg(windows)]
mod win;

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::sync::{mpsc, Arc};
use std::time::Duration;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Flow {
    Render,
    Capture,
}

/// 切り替え対象（通常の既定 / 既定の通信デバイス / 両方）
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RoleTarget {
    Console,
    Communications,
    Both,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AudioDevice {
    /// Windows のエンドポイント ID（識別にはこれを使う）
    pub id: String,
    pub name: String,
    pub flow: Flow,
    pub is_default: bool,
    pub is_default_communications: bool,
    /// 取得できなかった場合は None（UI で「取得不可」）
    pub volume: Option<f32>,
    pub muted: Option<bool>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AudioSnapshot {
    pub devices: Vec<AudioDevice>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StepResult {
    pub ok: bool,
    pub message: Option<String>,
}

/// 既定デバイス変更の結果。変更後に Windows から読み直して照合した結果を返す。
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SetDefaultResult {
    pub console: Option<StepResult>,
    pub communications: Option<StepResult>,
}

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AudioEvent {
    /// デバイスの追加・削除・状態変化・既定変更
    DevicesChanged,
    /// 音量・ミュートの変更（Windows 側の操作も含む）
    #[serde(rename_all = "camelCase")]
    Volume { id: String, volume: f32, muted: bool },
}

pub type Notify = Arc<dyn Fn(AudioEvent) + Send + Sync>;

#[cfg(windows)]
type Ctx = win::Ctx;
#[cfg(not(windows))]
pub struct Ctx;

type Job = Box<dyn FnOnce(&mut Ctx) + Send>;

/// オーディオ専用スレッドへのハンドル
pub struct AudioService {
    tx: Option<mpsc::Sender<Job>>,
    init_error: Option<String>,
}

const CALL_TIMEOUT: Duration = Duration::from_secs(5);

impl AudioService {
    pub fn start(notify: Notify) -> Self {
        #[cfg(windows)]
        {
            let (tx, rx) = mpsc::channel::<Job>();
            let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
            let tx_for_thread = tx.clone();
            let spawn = std::thread::Builder::new()
                .name("touchdesk-audio".into())
                .spawn(move || win::run_thread(rx, tx_for_thread, notify, ready_tx));
            if let Err(e) = spawn {
                return Self { tx: None, init_error: Some(e.to_string()) };
            }
            match ready_rx.recv_timeout(CALL_TIMEOUT) {
                Ok(Ok(())) => Self { tx: Some(tx), init_error: None },
                Ok(Err(e)) => Self { tx: None, init_error: Some(e) },
                Err(_) => Self { tx: None, init_error: Some("オーディオ初期化がタイムアウトしました".into()) },
            }
        }
        #[cfg(not(windows))]
        {
            let _ = notify;
            Self { tx: None, init_error: Some("Windows 以外ではオーディオ機能は利用できません".into()) }
        }
    }

    /// オーディオスレッド上で処理を実行し、結果を待つ
    pub fn call<R, F>(&self, f: F) -> AppResult<R>
    where
        R: Send + 'static,
        F: FnOnce(&mut Ctx) -> AppResult<R> + Send + 'static,
    {
        let Some(tx) = &self.tx else {
            return Err(AppError::Unsupported(
                self.init_error.clone().unwrap_or_else(|| "オーディオ機能が初期化されていません".into()),
            ));
        };
        let (rtx, rrx) = mpsc::channel();
        tx.send(Box::new(move |ctx: &mut Ctx| {
            let _ = rtx.send(f(ctx));
        }))
        .map_err(|_| AppError::Internal("オーディオスレッドが停止しています".into()))?;
        rrx.recv_timeout(CALL_TIMEOUT)
            .map_err(|_| AppError::Internal("オーディオ処理がタイムアウトしました".into()))?
    }
}
