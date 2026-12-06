//! 認証情報の保存。Windows では資格情報マネージャー（Credential Manager）に保存し、
//! settings.json やソースコードには書かない。
use crate::error::{AppError, AppResult};

const SERVICE: &str = "TouchDesk";

fn entry(key: &str) -> AppResult<keyring::Entry> {
    keyring::Entry::new(SERVICE, key).map_err(|e| AppError::Os(format!("資格情報マネージャーを利用できません: {e}")))
}

pub fn get(key: &str) -> AppResult<Option<String>> {
    match entry(key)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Os(format!("資格情報を読み取れません: {e}"))),
    }
}

pub fn set(key: &str, value: &str) -> AppResult<()> {
    entry(key)?
        .set_password(value)
        .map_err(|e| AppError::Os(format!("資格情報を保存できません: {e}")))
}

pub fn delete(key: &str) -> AppResult<()> {
    match entry(key)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Os(format!("資格情報を削除できません: {e}"))),
    }
}
