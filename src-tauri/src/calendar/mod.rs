//! Google カレンダー連携（読み取り専用）。
//! - OAuth 2.0 インストール型アプリフロー（ループバック 127.0.0.1 + PKCE）
//! - Client ID / Secret はユーザーが自分の Google Cloud プロジェクトで作成し、設定画面から入力（ソースには含めない）
//! - リフレッシュトークンは資格情報マネージャーに保存
//! - 取得した予定はキャッシュし、オフライン時は最後の予定を返す
//! 将来の Outlook / ICS 対応は、フロントエンドの CalendarProvider で切り替える想定。

pub mod model;

use crate::error::{AppError, AppResult};
use crate::{secrets, shell};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use model::{CalendarInfo, CalendarResult, CalendarStatus, Event};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Runtime, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex;

const K_CLIENT_ID: &str = "google.client_id";
const K_CLIENT_SECRET: &str = "google.client_secret";
const K_REFRESH: &str = "google.refresh_token";
const SCOPE: &str = "https://www.googleapis.com/auth/calendar.readonly";
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const API: &str = "https://www.googleapis.com/calendar/v3";

#[derive(Default)]
pub struct CalendarState {
    token: Mutex<Option<(String, Instant)>>,
    sign_in_running: Mutex<bool>,
}

fn http() -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("TouchDesk")
        .build()
        .map_err(|e| AppError::Internal(e.to_string()))
}

fn random_b64(n: usize) -> AppResult<String> {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(URL_SAFE_NO_PAD.encode(b))
}

pub fn pkce_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn validate_client(id: &str, secret: &str) -> AppResult<()> {
    let ok_chars = |s: &str| s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if id.len() > 200 || !id.ends_with(".apps.googleusercontent.com") || !ok_chars(id) {
        return Err(AppError::InvalidInput("Client ID の形式が正しくありません（…apps.googleusercontent.com）".into()));
    }
    if secret.is_empty() || secret.len() > 100 || !ok_chars(secret) {
        return Err(AppError::InvalidInput("Client Secret の形式が正しくありません".into()));
    }
    Ok(())
}

fn client() -> AppResult<(String, String)> {
    match (secrets::get(K_CLIENT_ID)?, secrets::get(K_CLIENT_SECRET)?) {
        (Some(i), Some(s)) => Ok((i, s)),
        _ => Err(AppError::Unsupported("Google カレンダーの Client ID が設定されていません".into())),
    }
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
}

#[derive(Deserialize)]
struct TokenError {
    error: String,
}

async fn post_token(form: &[(&str, &str)]) -> AppResult<TokenResponse> {
    let res = http()?
        .post(TOKEN_URL)
        .form(form)
        .send()
        .await
        .map_err(|e| AppError::Os(format!("Google に接続できません: {e}")))?;
    let status = res.status();
    let body = res.text().await.unwrap_or_default();
    if !status.is_success() {
        let code = serde_json::from_str::<TokenError>(&body).map(|e| e.error).unwrap_or_default();
        if code == "invalid_grant" {
            let _ = secrets::delete(K_REFRESH);
            return Err(AppError::Unsupported(
                "Google の認証が期限切れです。もう一度ログインしてください（テスト中の OAuth アプリは 7 日で失効します）".into(),
            ));
        }
        return Err(AppError::Os(format!("トークンを取得できません（{status} {code}）")));
    }
    serde_json::from_str(&body).map_err(|e| AppError::Internal(e.to_string()))
}

async fn access_token(state: &CalendarState) -> AppResult<String> {
    let mut guard = state.token.lock().await;
    if let Some((t, exp)) = guard.as_ref() {
        if Instant::now() + Duration::from_secs(60) < *exp {
            return Ok(t.clone());
        }
    }
    let (id, secret) = client()?;
    let refresh = secrets::get(K_REFRESH)?.ok_or_else(|| AppError::Unsupported("Google にログインしていません".into()))?;
    let t = post_token(&[
        ("client_id", &id),
        ("client_secret", &secret),
        ("refresh_token", &refresh),
        ("grant_type", "refresh_token"),
    ])
    .await?;
    *guard = Some((t.access_token.clone(), Instant::now() + Duration::from_secs(t.expires_in.unwrap_or(3600))));
    Ok(t.access_token)
}

async fn api_get(state: &CalendarState, url: url::Url) -> AppResult<serde_json::Value> {
    let token = access_token(state).await?;
    let res = http()?
        .get(url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| AppError::Os(format!("Google に接続できません: {e}")))?;
    let status = res.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        *state.token.lock().await = None;
    }
    if !status.is_success() {
        return Err(AppError::Os(format!("Google Calendar API エラー（{status}）")));
    }
    res.json().await.map_err(|e| AppError::Internal(e.to_string()))
}

// ---------- コマンド ----------

#[tauri::command]
pub async fn calendar_status() -> AppResult<CalendarStatus> {
    Ok(CalendarStatus {
        client_configured: client().is_ok(),
        signed_in: secrets::get(K_REFRESH)?.is_some(),
    })
}

#[tauri::command]
pub async fn calendar_set_client(client_id: String, client_secret: String) -> AppResult<()> {
    let (id, secret) = (client_id.trim(), client_secret.trim());
    validate_client(id, secret)?;
    secrets::set(K_CLIENT_ID, id)?;
    secrets::set(K_CLIENT_SECRET, secret)?;
    secrets::delete(K_REFRESH)?; // クライアントが変わったらトークンは無効
    Ok(())
}

/// ログアウト（トークンの失効を試み、保存した情報を削除）。forget_client で Client ID も削除
#[tauri::command]
pub async fn calendar_sign_out(state: State<'_, CalendarState>, forget_client: bool) -> AppResult<()> {
    if let Ok(Some(rt)) = secrets::get(K_REFRESH) {
        if let Ok(c) = http() {
            let _ = c.post("https://oauth2.googleapis.com/revoke").form(&[("token", rt.as_str())]).send().await;
        }
    }
    secrets::delete(K_REFRESH)?;
    *state.token.lock().await = None;
    if forget_client {
        secrets::delete(K_CLIENT_ID)?;
        secrets::delete(K_CLIENT_SECRET)?;
    }
    Ok(())
}

/// ブラウザで Google のログイン画面を開き、127.0.0.1 のループバックで認可コードを受け取る（最大 5 分待機）
#[tauri::command]
pub async fn calendar_sign_in(state: State<'_, CalendarState>) -> AppResult<()> {
    {
        let mut running = state.sign_in_running.lock().await;
        if *running {
            return Err(AppError::InvalidInput("ログイン処理が進行中です。ブラウザを確認してください".into()));
        }
        *running = true;
    }
    let result = sign_in_flow(&state).await;
    *state.sign_in_running.lock().await = false;
    result
}

async fn sign_in_flow(state: &CalendarState) -> AppResult<()> {
    let (id, secret) = client()?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let verifier = random_b64(48)?;
    let csrf = random_b64(16)?;
    let mut auth = url::Url::parse(AUTH_URL).map_err(|e| AppError::Internal(e.to_string()))?;
    auth.query_pairs_mut()
        .append_pair("client_id", &id)
        .append_pair("redirect_uri", &redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", &pkce_challenge(&verifier))
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &csrf)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");
    shell::open_url(auth.as_str())?;

    let code = tokio::time::timeout(Duration::from_secs(300), async {
        loop {
            let (mut sock, _) = listener.accept().await?;
            let mut buf = vec![0u8; 8192];
            let n = sock.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let parsed = parse_callback(&req, &csrf);
            let (title, body) = match &parsed {
                Some(Ok(_)) => ("ログインしました", "TouchDesk に戻ってください。このタブは閉じてかまいません。"),
                Some(Err(_)) => ("ログインできませんでした", "TouchDesk に戻って、もう一度お試しください。"),
                None => ("", ""),
            };
            if parsed.is_none() {
                let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                continue; // favicon などは無視
            }
            let html = format!(
                "<!doctype html><meta charset=utf-8><title>TouchDesk</title><body style=\"font-family:sans-serif;background:#0b0c0f;color:#eee;padding:3em\"><h1>{title}</h1><p>{body}</p>"
            );
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
                html.len()
            );
            let _ = sock.write_all(resp.as_bytes()).await;
            return parsed.unwrap();
        }
    })
    .await
    .map_err(|_| AppError::Internal("ログインがタイムアウトしました（5 分）".into()))??;

    let t = post_token(&[
        ("client_id", &id),
        ("client_secret", &secret),
        ("code", &code),
        ("code_verifier", &verifier),
        ("grant_type", "authorization_code"),
        ("redirect_uri", &redirect),
    ])
    .await?;
    let refresh = t
        .refresh_token
        .ok_or_else(|| AppError::Os("リフレッシュトークンが返されませんでした".into()))?;
    secrets::set(K_REFRESH, &refresh)?;
    *state.token.lock().await = Some((t.access_token, Instant::now() + Duration::from_secs(t.expires_in.unwrap_or(3600))));
    Ok(())
}

/// ループバックへのリクエスト行から code を取り出す。None = 対象外のリクエスト
pub fn parse_callback(req: &str, expected_state: &str) -> Option<AppResult<String>> {
    let line = req.lines().next()?;
    let path = line.strip_prefix("GET ")?.split(' ').next()?;
    if !path.starts_with("/?") {
        return None;
    }
    let u = url::Url::parse(&format!("http://127.0.0.1{path}")).ok()?;
    let get = |k: &str| u.query_pairs().find(|(kk, _)| kk == k).map(|(_, v)| v.to_string());
    if get("state").as_deref() != Some(expected_state) {
        return Some(Err(AppError::InvalidInput("state が一致しません".into())));
    }
    if let Some(e) = get("error") {
        return Some(Err(AppError::Unsupported(format!("ログインが拒否されました（{e}）"))));
    }
    Some(get("code").filter(|c| !c.is_empty() && c.len() < 2048).ok_or_else(|| AppError::InvalidInput("認可コードがありません".into())))
}

#[tauri::command]
pub async fn calendar_list(state: State<'_, CalendarState>) -> AppResult<Vec<CalendarInfo>> {
    let url = url::Url::parse(&format!("{API}/users/me/calendarList?minAccessRole=reader&maxResults=250"))
        .map_err(|e| AppError::Internal(e.to_string()))?;
    let v = api_get(&state, url).await?;
    Ok(model::parse_calendar_list(&v))
}

fn cache_path<R: Runtime>(app: &AppHandle<R>) -> AppResult<std::path::PathBuf> {
    let dir = app.path().app_cache_dir().map_err(|e| AppError::Internal(e.to_string()))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("calendar-cache.json"))
}

fn valid_time(s: &str) -> bool {
    s.len() <= 40 && s.chars().all(|c| c.is_ascii_digit() || matches!(c, '-' | ':' | 'T' | 'Z' | '+' | '.'))
}

/// 予定を取得。失敗した場合はキャッシュを返し、error に理由を入れる
#[tauri::command]
pub async fn calendar_events<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, CalendarState>,
    calendars: Vec<CalendarInfo>,
    time_min: String,
    time_max: String,
) -> AppResult<CalendarResult> {
    if calendars.len() > 30 || calendars.iter().any(|c| c.id.is_empty() || c.id.len() > 256 || c.color.len() > 16) {
        return Err(AppError::InvalidInput("カレンダーの指定が不正です".into()));
    }
    if !valid_time(&time_min) || !valid_time(&time_max) {
        return Err(AppError::InvalidInput("期間の指定が不正です".into()));
    }
    let fetch = async {
        let mut events: Vec<Event> = Vec::new();
        for c in &calendars {
            let mut url = url::Url::parse(API).map_err(|e| AppError::Internal(e.to_string()))?;
            url.path_segments_mut()
                .map_err(|_| AppError::Internal("URL".into()))?
                .extend(["calendars", &c.id, "events"]);
            url.query_pairs_mut()
                .append_pair("singleEvents", "true")
                .append_pair("orderBy", "startTime")
                .append_pair("maxResults", "250")
                .append_pair("timeMin", &time_min)
                .append_pair("timeMax", &time_max);
            let v = api_get(&state, url).await?;
            events.extend(model::parse_events(&v, &c.id, &c.color));
        }
        Ok::<_, AppError>(events)
    };
    let path = cache_path(&app)?;
    match fetch.await {
        Ok(events) => {
            let r = CalendarResult { events, fetched_at: model::now_ms(), from_cache: false, error: None };
            if let Ok(j) = serde_json::to_string(&r) {
                let _ = crate::settings::write_atomic(&path, &j);
            }
            Ok(r)
        }
        Err(e) => {
            let cached = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str::<CalendarResult>(&t).ok());
            match cached {
                Some(mut c) => {
                    c.from_cache = true;
                    c.error = Some(e.to_string());
                    Ok(c)
                }
                None => Err(e),
            }
        }
    }
}

/// Google カレンダー（または予定）をブラウザで開く
#[tauri::command]
pub async fn calendar_open(url: Option<String>) -> AppResult<()> {
    shell::open_url(url.as_deref().unwrap_or("https://calendar.google.com/calendar/r"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_matches_rfc7636_example() {
        assert_eq!(pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn callback_parsing() {
        let ok = parse_callback("GET /?state=abc&code=4%2F0AX&scope=x HTTP/1.1\r\nHost: x\r\n", "abc");
        assert_eq!(ok.unwrap().unwrap(), "4/0AX");
        assert!(parse_callback("GET /?state=zzz&code=1 HTTP/1.1", "abc").unwrap().is_err());
        assert!(parse_callback("GET /?state=abc&error=access_denied HTTP/1.1", "abc").unwrap().is_err());
        assert!(parse_callback("GET /favicon.ico HTTP/1.1", "abc").is_none());
    }

    #[test]
    fn client_validation() {
        assert!(validate_client("123-abc.apps.googleusercontent.com", "GOCSPX-abc_123").is_ok());
        assert!(validate_client("evil.example.com", "x").is_err());
        assert!(validate_client("1.apps.googleusercontent.com", "bad secret").is_err());
    }
}
