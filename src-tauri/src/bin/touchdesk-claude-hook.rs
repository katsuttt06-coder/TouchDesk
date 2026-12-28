//! Claude Code のフック用プログラム。標準入力の JSON から状態を決め、
//! `%APPDATA%\com.touchdesk.app\claude-sessions\<session_id>.json` に書く。
//! Claude Code の動作を妨げないよう、何があっても終了コード 0 で、標準出力には何も書かない。
use std::io::Read;
use touchdesk_lib::claude_status::{apply, interpret, now_ms, status_dir, HookInput};

fn main() {
    let mut buf = String::new();
    if std::io::stdin().take(1024 * 1024).read_to_string(&mut buf).is_err() {
        return;
    }
    let Ok(input) = serde_json::from_str::<HookInput>(&buf) else { return };
    if let Some(dir) = status_dir() {
        let _ = apply(&dir, &interpret(&input, now_ms()));
    }
}
