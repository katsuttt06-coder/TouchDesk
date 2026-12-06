use serde::Serialize;

/// IPC で返すエラー。フロントエンドには日本語メッセージとコードを渡す。
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, thiserror::Error, Serialize)]
#[serde(tag = "code", content = "message", rename_all = "camelCase")]
pub enum AppError {
    #[error("入力が不正です: {0}")]
    InvalidInput(String),
    #[error("この環境では利用できません: {0}")]
    Unsupported(String),
    #[error("デバイスが見つかりません: {0}")]
    NotFound(String),
    #[error("Windows API エラー: {0}")]
    Os(String),
    #[error("ファイル操作に失敗しました: {0}")]
    Io(String),
    #[error("内部エラー: {0}")]
    Internal(String),
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Io(e.to_string())
    }
}

#[cfg(windows)]
impl From<windows_core::Error> for AppError {
    fn from(e: windows_core::Error) -> Self {
        AppError::Os(format!("{} (0x{:08X})", e.message(), e.code().0 as u32))
    }
}

pub type AppResult<T> = Result<T, AppError>;
