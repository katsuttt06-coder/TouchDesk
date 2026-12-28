//! Claude Code の作業状況。
//! Claude Code のフック（`touchdesk-claude-hook.exe`）が決まったフォルダ
//! `%APPDATA%\com.touchdesk.app\claude-sessions\` にセッションごとの状態ファイルを書き、アプリはそこを読むだけ。
//! フロントからパスは受け取らない。

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const HOOK_EXE: &str = "touchdesk-claude-hook.exe";
/// これより古い状態ファイルは表示せず削除する（セッションが異常終了した場合の掃除）
const STALE_SECS: u64 = 24 * 3600;
const MAX_FILE_BYTES: u64 = 16 * 1024;
const MAX_SESSIONS: usize = 50;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SessionState {
    /// 起動直後・指示待ち
    Idle,
    /// 作業中
    Working,
    /// 許可・質問などの入力待ち
    Waiting,
    /// 応答が終わった（次の指示待ち）
    Done,
    /// エラーで止まった
    Error,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionStatus {
    pub session_id: String,
    /// 作業フォルダ名（フルパスは保存しない）
    pub project: String,
    pub state: SessionState,
    /// ツール名や通知の短い説明
    pub detail: Option<String>,
    /// 最終更新（UNIX ミリ秒）
    pub updated_ms: u64,
}

/// フックの標準入力（必要な項目だけ）
#[derive(Deserialize, Debug, Default)]
pub struct HookInput {
    #[serde(default)]
    pub session_id: String,
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub hook_event_name: String,
    #[serde(default)]
    pub tool_name: Option<String>,
    #[serde(default)]
    pub notification_type: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
}

/// フックの結果: 状態を書く / セッションを消す / 何もしない
#[derive(Debug, PartialEq)]
pub enum HookAction {
    Write(SessionStatus),
    Remove(String),
    Ignore,
}

pub fn valid_session_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn short(s: &str, max: usize) -> String {
    let t: String = s.chars().filter(|c| !c.is_control()).take(max).collect();
    if s.chars().count() > max {
        format!("{t}…")
    } else {
        t
    }
}

fn project_name(cwd: &str) -> String {
    let name = cwd.trim_end_matches(['\\', '/']).rsplit(['\\', '/']).next().unwrap_or("");
    if name.is_empty() {
        "（不明なフォルダ）".into()
    } else {
        short(name, 60)
    }
}

/// フックの入力から状態を決める（純粋関数。単体テストあり）
pub fn interpret(input: &HookInput, now_ms: u64) -> HookAction {
    if !valid_session_id(&input.session_id) {
        return HookAction::Ignore;
    }
    let st = |state: SessionState, detail: Option<String>| {
        HookAction::Write(SessionStatus {
            session_id: input.session_id.clone(),
            project: project_name(&input.cwd),
            state,
            detail,
            updated_ms: now_ms,
        })
    };
    match input.hook_event_name.as_str() {
        "SessionStart" => st(SessionState::Idle, None),
        "UserPromptSubmit" | "PostToolUse" | "PostToolUseFailure" | "SubagentStart" | "PreCompact" => st(SessionState::Working, None),
        "PreToolUse" => st(SessionState::Working, input.tool_name.as_deref().map(|t| short(t, 40))),
        "PermissionRequest" => st(SessionState::Waiting, Some(match input.tool_name.as_deref() {
            Some(t) => format!("{} の許可待ち", short(t, 40)),
            None => "許可待ち".into(),
        })),
        "Notification" => match input.notification_type.as_deref() {
            Some("permission_prompt" | "idle_prompt" | "elicitation_dialog" | "elicitation_url_dialog" | "agent_needs_input") => {
                st(SessionState::Waiting, input.message.as_deref().map(|m| short(m, 80)))
            }
            _ => HookAction::Ignore,
        },
        "Stop" => st(SessionState::Done, None),
        "StopFailure" => st(SessionState::Error, None),
        "SessionEnd" => HookAction::Remove(input.session_id.clone()),
        _ => HookAction::Ignore,
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// 状態ファイルの置き場所（フックとアプリで共通）
pub fn status_dir() -> Option<PathBuf> {
    let base = std::env::var_os("APPDATA").map(PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(base.join("com.touchdesk.app").join("claude-sessions"))
}

/// フックの動作を状態フォルダに反映する
pub fn apply(dir: &Path, action: &HookAction) -> std::io::Result<()> {
    match action {
        HookAction::Write(s) => {
            fs::create_dir_all(dir)?;
            let path = dir.join(format!("{}.json", s.session_id));
            let tmp = dir.join(format!("{}.json.tmp", s.session_id));
            fs::write(&tmp, serde_json::to_vec(s).unwrap_or_default())?;
            fs::rename(&tmp, &path)
        }
        HookAction::Remove(id) => match fs::remove_file(dir.join(format!("{id}.json"))) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        },
        HookAction::Ignore => Ok(()),
    }
}

/// 状態フォルダを読み、新しい順に返す。古いファイルは削除する
pub fn read_all(dir: &Path, now_ms: u64) -> Vec<SessionStatus> {
    let Ok(rd) = fs::read_dir(dir) else { return vec![] };
    let mut out = Vec::new();
    for e in rd.flatten() {
        let p = e.path();
        let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
        if p.extension().and_then(|x| x.to_str()) != Some("json") || !valid_session_id(&stem) {
            continue;
        }
        if e.metadata().map(|m| m.len() > MAX_FILE_BYTES).unwrap_or(true) {
            continue;
        }
        let Some(s) = fs::read(&p).ok().and_then(|b| serde_json::from_slice::<SessionStatus>(&b).ok()) else { continue };
        if s.session_id != stem {
            continue;
        }
        if now_ms.saturating_sub(s.updated_ms) > STALE_SECS * 1000 {
            let _ = fs::remove_file(&p);
            continue;
        }
        out.push(s);
    }
    out.sort_by(|a, b| b.updated_ms.cmp(&a.updated_ms));
    out.truncate(MAX_SESSIONS);
    out
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HookSetup {
    /// フック用プログラムのパス（TouchDesk と同じフォルダ）
    pub hook_path: Option<String>,
    pub hook_exists: bool,
    /// ~/.claude/settings.json に追加する内容
    pub settings_snippet: Option<String>,
}

/// settings.json に追加する "hooks" の JSON（exec 形式なのでシェルを通らない）
pub fn settings_snippet(hook_path: &str) -> String {
    const EVENTS: &[&str] = &["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Notification", "Stop", "StopFailure", "SessionEnd"];
    let handler = serde_json::json!([{ "hooks": [{ "type": "command", "command": hook_path, "args": ["hook"], "timeout": 5 }] }]);
    let mut hooks = serde_json::Map::new();
    for e in EVENTS {
        hooks.insert((*e).to_string(), handler.clone());
    }
    serde_json::to_string_pretty(&serde_json::json!({ "hooks": hooks })).unwrap_or_default()
}

#[tauri::command]
pub async fn claude_sessions() -> AppResult<Vec<SessionStatus>> {
    let dir = status_dir().ok_or_else(|| AppError::Unsupported("保存先フォルダを取得できません".into()))?;
    tauri::async_runtime::spawn_blocking(move || read_all(&dir, now_ms()))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))
}

#[tauri::command]
pub fn claude_hook_setup() -> HookSetup {
    let path = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join(HOOK_EXE)));
    let hook_exists = path.as_ref().map(|p| p.is_file()).unwrap_or(false);
    let s = path.map(|p| p.display().to_string());
    HookSetup { settings_snippet: s.as_deref().map(settings_snippet), hook_path: s, hook_exists }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(event: &str) -> HookInput {
        HookInput { session_id: "abc-123".into(), cwd: "C:\\Users\\u\\Desktop\\TouchDesk".into(), hook_event_name: event.into(), ..Default::default() }
    }
    fn state(a: HookAction) -> Option<(SessionState, Option<String>)> {
        match a {
            HookAction::Write(s) => Some((s.state, s.detail)),
            _ => None,
        }
    }

    #[test]
    fn events() {
        assert_eq!(state(interpret(&input("SessionStart"), 1)), Some((SessionState::Idle, None)));
        assert_eq!(state(interpret(&input("UserPromptSubmit"), 1)), Some((SessionState::Working, None)));
        let mut i = input("PreToolUse");
        i.tool_name = Some("Bash".into());
        assert_eq!(state(interpret(&i, 1)), Some((SessionState::Working, Some("Bash".into()))));
        i.hook_event_name = "PermissionRequest".into();
        assert_eq!(state(interpret(&i, 1)), Some((SessionState::Waiting, Some("Bash の許可待ち".into()))));
        assert_eq!(state(interpret(&input("Stop"), 1)), Some((SessionState::Done, None)));
        assert_eq!(interpret(&input("SessionEnd"), 1), HookAction::Remove("abc-123".into()));
        assert_eq!(interpret(&input("FileChanged"), 1), HookAction::Ignore);
    }

    #[test]
    fn notification_only_for_input() {
        let mut i = input("Notification");
        i.notification_type = Some("permission_prompt".into());
        i.message = Some("Claude needs your permission".into());
        assert_eq!(state(interpret(&i, 1)), Some((SessionState::Waiting, Some("Claude needs your permission".into()))));
        i.notification_type = Some("auth_success".into());
        assert_eq!(interpret(&i, 1), HookAction::Ignore);
    }

    #[test]
    fn rejects_bad_session_id() {
        let mut i = input("Stop");
        i.session_id = "../../evil".into();
        assert_eq!(interpret(&i, 1), HookAction::Ignore);
        i.session_id = String::new();
        assert_eq!(interpret(&i, 1), HookAction::Ignore);
    }

    #[test]
    fn project_names() {
        let HookAction::Write(s) = interpret(&input("Stop"), 1) else { panic!() };
        assert_eq!(s.project, "TouchDesk");
        assert_eq!(project_name("/home/u/repo/"), "repo");
        assert_eq!(project_name(""), "（不明なフォルダ）");
    }

    #[test]
    fn roundtrip_and_cleanup() {
        let dir = std::env::temp_dir().join(format!("td-claude-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let now = 100 * 24 * 3600 * 1000;
        apply(&dir, &interpret(&input("Stop"), now)).unwrap();
        let mut old = input("Stop");
        old.session_id = "old".into();
        apply(&dir, &interpret(&old, 1)).unwrap();
        fs::write(dir.join("junk.txt"), "x").unwrap();
        let all = read_all(&dir, now);
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].session_id, "abc-123");
        assert!(!dir.join("old.json").exists(), "古いファイルは削除");
        apply(&dir, &HookAction::Remove("abc-123".into())).unwrap();
        apply(&dir, &HookAction::Remove("abc-123".into())).unwrap();
        assert!(read_all(&dir, now).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn snippet_is_exec_form() {
        let v: serde_json::Value = serde_json::from_str(&settings_snippet("C:\\Program Files\\TouchDesk\\touchdesk-claude-hook.exe")).unwrap();
        let h = &v["hooks"]["Stop"][0]["hooks"][0];
        assert_eq!(h["command"], "C:\\Program Files\\TouchDesk\\touchdesk-claude-hook.exe");
        assert!(h["args"].is_array());
    }
}
