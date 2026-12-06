//! フロントエンドに公開するオーディオコマンド。引数はすべてここで検証する。
use super::{AudioService, AudioSnapshot, RoleTarget, SetDefaultResult};
use crate::error::AppResult;
use crate::validate;
use tauri::State;

#[tauri::command(async)]
pub fn audio_snapshot(svc: State<'_, AudioService>) -> AppResult<AudioSnapshot> {
    svc.call(|ctx| ctx.snapshot())
}

#[tauri::command(async)]
pub fn audio_set_default(svc: State<'_, AudioService>, id: String, role: RoleTarget) -> AppResult<SetDefaultResult> {
    validate::device_id(&id)?;
    svc.call(move |ctx| ctx.set_default(&id, role))
}

/// 戻り値: 設定後に読み直した実際の音量
#[tauri::command(async)]
pub fn audio_set_volume(svc: State<'_, AudioService>, id: String, volume: f32) -> AppResult<f32> {
    validate::device_id(&id)?;
    let v = validate::volume(volume)?;
    svc.call(move |ctx| ctx.set_volume(&id, v))
}

/// 戻り値: 設定後に読み直した実際のミュート状態
#[tauri::command(async)]
pub fn audio_set_mute(svc: State<'_, AudioService>, id: String, muted: bool) -> AppResult<bool> {
    validate::device_id(&id)?;
    svc.call(move |ctx| ctx.set_mute(&id, muted))
}

/// 入力/出力レベル（ピーク値 0〜1）。取得できないデバイスは None
#[tauri::command(async)]
pub fn audio_peaks(svc: State<'_, AudioService>, ids: Vec<String>) -> AppResult<Vec<Option<f32>>> {
    validate::device_ids(&ids)?;
    svc.call(move |ctx| Ok(ctx.peaks(&ids)))
}

/// Windows のサウンド設定を開く（既定デバイス変更に失敗した場合のフォールバック）。
/// 開く URI は固定で、任意コマンドは実行しない。
#[tauri::command(async)]
pub fn audio_open_sound_settings() -> AppResult<()> {
    #[cfg(windows)]
    {
        use windows::core::w;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let r = unsafe { ShellExecuteW(None, w!("open"), w!("ms-settings:sound"), None, None, SW_SHOWNORMAL) };
        if (r.0 as isize) <= 32 {
            return Err(crate::error::AppError::Os("サウンド設定を開けませんでした".into()));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err(crate::error::AppError::Unsupported("Windows 以外では利用できません".into()))
    }
}

#[cfg(not(windows))]
impl super::Ctx {
    fn unsupported<T>() -> AppResult<T> {
        Err(crate::error::AppError::Unsupported("Windows 以外では利用できません".into()))
    }
    pub fn snapshot(&mut self) -> AppResult<AudioSnapshot> { Self::unsupported() }
    pub fn set_default(&mut self, _: &str, _: RoleTarget) -> AppResult<SetDefaultResult> { Self::unsupported() }
    pub fn set_volume(&mut self, _: &str, _: f32) -> AppResult<f32> { Self::unsupported() }
    pub fn set_mute(&mut self, _: &str, _: bool) -> AppResult<bool> { Self::unsupported() }
    pub fn peaks(&mut self, ids: &[String]) -> Vec<Option<f32>> { vec![None; ids.len()] }
}
