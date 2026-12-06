//! Discord RPC（ローカル IPC: \\.\pipe\discord-ipc-N）クライアント。
//! 公式ドキュメント: https://docs.discord.com/developers/topics/rpc
//! - ユーザー自身が Discord Developer Portal で作成したアプリの Client ID / Secret を使う
//! - RPC は「承認済みテスター」のみ利用可能（開発中のアプリでは自分をテスターに登録する必要がある）
//! - トークン・Self-bot・非公式 API は使用しない
#![cfg(windows)]

use super::state::{apply_event, channel_from, RpcState, RpcStatus};
use crate::error::{AppError, AppResult};
use crate::secrets;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt, ReadHalf, WriteHalf};
use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeClient};
use tokio::sync::mpsc;

pub const K_CLIENT_ID: &str = "discord.client_id";
pub const K_CLIENT_SECRET: &str = "discord.client_secret";
const K_REFRESH: &str = "discord.refresh_token";
pub const REDIRECT_URI: &str = "http://localhost";

#[derive(Debug)]
pub enum RpcCmd {
    Reconnect,
    SetMute(bool),
    SetDeaf(bool),
    Disconnect,
}

pub type Notify = Arc<dyn Fn(&RpcState) + Send + Sync>;

async fn connect_pipe() -> Option<NamedPipeClient> {
    for i in 0..10 {
        if let Ok(p) = ClientOptions::new().open(format!(r"\\.\pipe\discord-ipc-{i}")) {
            return Some(p);
        }
    }
    None
}

/// 接続。読み取りは別タスクで行い、フレーム単位でチャネルに流す（select! で読み取りが途中で中断されないように）
pub struct Conn {
    w: WriteHalf<NamedPipeClient>,
    frames: mpsc::Receiver<AppResult<(u32, Value)>>,
    reader: tokio::task::JoinHandle<()>,
}

impl Conn {
    fn new(pipe: NamedPipeClient) -> Self {
        let (mut r, w) = tokio::io::split(pipe);
        let (tx, frames) = mpsc::channel(64);
        let reader = tokio::spawn(async move {
            loop {
                let f = read_raw(&mut r).await;
                let stop = f.is_err();
                if tx.send(f).await.is_err() || stop {
                    break;
                }
            }
        });
        Self { w, frames, reader }
    }
}

impl Drop for Conn {
    fn drop(&mut self) {
        self.reader.abort();
    }
}

async fn read_frame(p: &mut Conn) -> AppResult<(u32, Value)> {
    p.frames.recv().await.unwrap_or_else(|| Err(AppError::Os("Discord との接続が切れました".into())))
}

async fn write_frame(p: &mut Conn, op: u32, v: &Value) -> AppResult<()> {
    let body = serde_json::to_vec(v).map_err(|e| AppError::Internal(e.to_string()))?;
    let mut buf = Vec::with_capacity(8 + body.len());
    buf.extend_from_slice(&op.to_le_bytes());
    buf.extend_from_slice(&(body.len() as u32).to_le_bytes());
    buf.extend_from_slice(&body);
    p.w.write_all(&buf).await.map_err(|e| AppError::Os(e.to_string()))
}

async fn read_raw(p: &mut ReadHalf<NamedPipeClient>) -> AppResult<(u32, Value)> {
    let mut h = [0u8; 8];
    p.read_exact(&mut h).await.map_err(|e| AppError::Os(format!("Discord との接続が切れました: {e}")))?;
    let op = u32::from_le_bytes(h[0..4].try_into().unwrap());
    let len = u32::from_le_bytes(h[4..8].try_into().unwrap()) as usize;
    if len > 4 * 1024 * 1024 {
        return Err(AppError::Os("Discord からの応答が大きすぎます".into()));
    }
    let mut body = vec![0u8; len];
    p.read_exact(&mut body).await.map_err(|e| AppError::Os(e.to_string()))?;
    let v = serde_json::from_slice(&body).map_err(|e| AppError::Os(e.to_string()))?;
    Ok((op, v))
}

fn nonce() -> String {
    let mut b = [0u8; 8];
    let _ = getrandom::getrandom(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

async fn request(p: &mut Conn, cmd: &str, args: Value) -> AppResult<String> {
    let n = nonce();
    write_frame(p, 1, &json!({"cmd": cmd, "args": args, "nonce": n})).await?;
    Ok(n)
}

/// 指定した nonce の応答が来るまで読む（途中のイベントは state に反映）
async fn await_response(p: &mut Conn, n: &str, st: &mut RpcState) -> AppResult<Value> {
    loop {
        let (op, v) = tokio::time::timeout(Duration::from_secs(120), read_frame(p))
            .await
            .map_err(|_| AppError::Os("Discord から応答がありません".into()))??;
        if op == 2 {
            return Err(AppError::Os("Discord が接続を閉じました".into()));
        }
        if v.get("nonce").and_then(|x| x.as_str()) == Some(n) {
            if v.get("evt").and_then(|x| x.as_str()) == Some("ERROR") {
                let msg = v.pointer("/data/message").and_then(|m| m.as_str()).unwrap_or("不明なエラー");
                return Err(AppError::Os(format!("Discord RPC エラー: {msg}")));
            }
            return Ok(v.get("data").cloned().unwrap_or(Value::Null));
        }
        if let (Some("DISPATCH"), Some(evt)) = (v.get("cmd").and_then(|x| x.as_str()), v.get("evt").and_then(|x| x.as_str())) {
            apply_event(st, evt, v.get("data").unwrap_or(&Value::Null));
        }
    }
}

async fn token_request(form: &[(&str, &str)]) -> AppResult<(String, Option<String>)> {
    let res = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| AppError::Internal(e.to_string()))?
        .post("https://discord.com/api/oauth2/token")
        .form(form)
        .send()
        .await
        .map_err(|e| AppError::Os(format!("Discord に接続できません: {e}")))?;
    let status = res.status();
    let v: Value = res.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        if v.get("error").and_then(|e| e.as_str()) == Some("invalid_grant") {
            let _ = secrets::delete(K_REFRESH);
        }
        return Err(AppError::Os(format!("Discord の認証に失敗しました（{status}）")));
    }
    let at = v.get("access_token").and_then(|x| x.as_str()).ok_or_else(|| AppError::Os("トークンがありません".into()))?;
    Ok((at.to_string(), v.get("refresh_token").and_then(|x| x.as_str()).map(String::from)))
}

/// ハンドシェイクと認証（初回は Discord 上で許可ダイアログが出る）
async fn authenticate(p: &mut Conn, st: &mut RpcState, notify: &Notify) -> AppResult<()> {
    let id = secrets::get(K_CLIENT_ID)?.ok_or_else(|| AppError::Unsupported("Client ID 未設定".into()))?;
    let secret = secrets::get(K_CLIENT_SECRET)?.ok_or_else(|| AppError::Unsupported("Client Secret 未設定".into()))?;
    write_frame(p, 0, &json!({"v": 1, "client_id": id})).await?;
    let (_, ready) = read_frame(p).await?;
    if ready.get("evt").and_then(|x| x.as_str()) != Some("READY") {
        return Err(AppError::Os("Discord との接続を確立できませんでした".into()));
    }
    let mut token = None;
    if let Some(rt) = secrets::get(K_REFRESH)? {
        if let Ok((at, new_rt)) = token_request(&[
            ("client_id", &id),
            ("client_secret", &secret),
            ("grant_type", "refresh_token"),
            ("refresh_token", &rt),
        ])
        .await
        {
            if let Some(r) = new_rt {
                secrets::set(K_REFRESH, &r)?;
            }
            token = Some(at);
        }
    }
    let token = match token {
        Some(t) => t,
        None => {
            st.status = RpcStatus::Authorizing;
            st.message = Some("Discord の画面で TouchDesk の接続を許可してください".into());
            notify(st);
            let n = request(p, "AUTHORIZE", json!({"client_id": id, "scopes": ["rpc", "rpc.voice.read", "rpc.voice.write"]})).await?;
            let data = await_response(p, &n, st).await?;
            let code = data.get("code").and_then(|c| c.as_str()).ok_or_else(|| AppError::Os("認可コードがありません".into()))?;
            let (at, rt) = token_request(&[
                ("client_id", &id),
                ("client_secret", &secret),
                ("grant_type", "authorization_code"),
                ("code", code),
                ("redirect_uri", REDIRECT_URI),
            ])
            .await?;
            if let Some(r) = rt {
                secrets::set(K_REFRESH, &r)?;
            }
            at
        }
    };
    let n = request(p, "AUTHENTICATE", json!({"access_token": token})).await?;
    await_response(p, &n, st).await?;
    Ok(())
}

async fn subscribe(p: &mut Conn, evt: &str, args: Value) -> AppResult<()> {
    let n = nonce();
    write_frame(p, 1, &json!({"cmd": "SUBSCRIBE", "evt": evt, "args": args, "nonce": n})).await
}

async fn unsubscribe(p: &mut Conn, evt: &str, args: Value) -> AppResult<()> {
    let n = nonce();
    write_frame(p, 1, &json!({"cmd": "UNSUBSCRIBE", "evt": evt, "args": args, "nonce": n})).await
}

const CHANNEL_EVENTS: [&str; 5] = ["VOICE_STATE_CREATE", "VOICE_STATE_UPDATE", "VOICE_STATE_DELETE", "SPEAKING_START", "SPEAKING_STOP"];

/// 現在のボイスチャンネルを取得し、チャンネル単位のイベントを購読し直す
async fn refresh_channel(p: &mut Conn, st: &mut RpcState) -> AppResult<()> {
    if let Some(old) = st.channel.as_ref().map(|c| c.id.clone()) {
        for e in CHANNEL_EVENTS {
            unsubscribe(p, e, json!({"channel_id": old})).await?;
        }
    }
    let n = request(p, "GET_SELECTED_VOICE_CHANNEL", json!({})).await?;
    let data = await_response(p, &n, st).await?;
    let mut ch = channel_from(&data);
    if let Some(c) = ch.as_mut() {
        if let Some(gid) = c.guild_id.clone() {
            let n = request(p, "GET_GUILD", json!({"guild_id": gid, "timeout": 5})).await?;
            if let Ok(g) = await_response(p, &n, st).await {
                c.guild_name = g.get("name").and_then(|x| x.as_str()).map(String::from);
            }
        }
        for e in CHANNEL_EVENTS {
            subscribe(p, e, json!({"channel_id": c.id})).await?;
        }
    }
    st.in_voice = Some(ch.is_some());
    st.channel = ch;
    Ok(())
}

async fn session(p: &mut Conn, st: &mut RpcState, notify: &Notify, rx: &mut mpsc::Receiver<RpcCmd>) -> AppResult<()> {
    authenticate(p, st, notify).await?;
    let n = request(p, "GET_VOICE_SETTINGS", json!({})).await?;
    let vs = await_response(p, &n, st).await?;
    apply_event(st, "VOICE_SETTINGS_UPDATE", &vs);
    subscribe(p, "VOICE_SETTINGS_UPDATE", json!({})).await?;
    subscribe(p, "VOICE_CHANNEL_SELECT", json!({})).await?;
    refresh_channel(p, st).await?;
    st.status = RpcStatus::Connected;
    st.message = None;
    notify(st);

    loop {
        tokio::select! {
            frame = read_frame(p) => {
                let (op, v) = frame?;
                if op == 2 { return Err(AppError::Os("Discord が接続を閉じました".into())); }
                if op == 3 { write_frame(p, 4, &v).await?; continue; } // PING → PONG
                let cmd = v.get("cmd").and_then(|x| x.as_str());
                let evt = v.get("evt").and_then(|x| x.as_str()).unwrap_or("");
                if cmd == Some("DISPATCH") {
                    if evt == "VOICE_CHANNEL_SELECT" {
                        refresh_channel(p, st).await?;
                        notify(st);
                    } else if apply_event(st, evt, v.get("data").unwrap_or(&Value::Null)) {
                        notify(st);
                    }
                } else if evt == "ERROR" {
                    st.message = v.pointer("/data/message").and_then(|m| m.as_str()).map(|m| format!("Discord RPC エラー: {m}"));
                    notify(st);
                }
            }
            cmd = rx.recv() => {
                match cmd {
                    None => return Ok(()),
                    Some(RpcCmd::Reconnect) => return Ok(()),
                    Some(RpcCmd::SetMute(m)) => { request(p, "SET_VOICE_SETTINGS", json!({"mute": m})).await?; }
                    Some(RpcCmd::SetDeaf(d)) => { request(p, "SET_VOICE_SETTINGS", json!({"deaf": d})).await?; }
                    Some(RpcCmd::Disconnect) => { request(p, "SELECT_VOICE_CHANNEL", json!({"channel_id": null})).await?; }
                }
                // 結果は VOICE_SETTINGS_UPDATE / VOICE_CHANNEL_SELECT イベントで反映（成功を仮定して UI を変えない）
            }
        }
    }
}

/// 接続を維持するループ。Client ID 未設定・Discord 未起動のときは待機する
pub async fn run(mut rx: mpsc::Receiver<RpcCmd>, notify: Notify) {
    loop {
        let configured = matches!(secrets::get(K_CLIENT_ID), Ok(Some(_))) && matches!(secrets::get(K_CLIENT_SECRET), Ok(Some(_)));
        let mut st = RpcState::default();
        let wait;
        if !configured {
            st.status = RpcStatus::Disabled;
            wait = Duration::from_secs(3600);
        } else {
            st.status = RpcStatus::Connecting;
            notify(&st);
            match connect_pipe().await {
                None => {
                    st.status = RpcStatus::NotRunning;
                    st.message = Some("Discord が起動していないか、接続できません".into());
                    wait = Duration::from_secs(10);
                }
                Some(pipe) => {
                    let mut conn = Conn::new(pipe);
                    let r = session(&mut conn, &mut st, &notify, &mut rx).await;
                    st = RpcState {
                        status: if r.is_ok() { RpcStatus::Connecting } else { RpcStatus::Error },
                        message: r.err().map(|e| e.to_string()),
                        ..Default::default()
                    };
                    wait = Duration::from_secs(5);
                }
            }
        }
        notify(&st);
        // 待機中も再接続要求は受け付ける（それ以外の操作は状態不明のため無視）
        match tokio::time::timeout(wait, rx.recv()).await {
            Ok(None) => return,
            _ => continue,
        }
    }
}
