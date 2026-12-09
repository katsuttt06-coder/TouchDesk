//! 電源操作（スリープ・再起動・シャットダウン・ロック）。管理者権限は不要。
//! 確認は UI 側で必ず行う。強制終了（保存していないアプリを閉じる）はしない。
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum PowerOp {
    Sleep,
    Restart,
    Shutdown,
    Lock,
}

pub fn parse(s: &str) -> AppResult<PowerOp> {
    Ok(match s {
        "sleep" => PowerOp::Sleep,
        "restart" => PowerOp::Restart,
        "shutdown" => PowerOp::Shutdown,
        "lock" => PowerOp::Lock,
        _ => return Err(AppError::InvalidInput("不明な電源操作です".into())),
    })
}

#[tauri::command]
pub async fn power_action(op: String) -> AppResult<()> {
    let op = parse(&op)?;
    #[cfg(windows)]
    {
        win::run(op)
    }
    #[cfg(not(windows))]
    {
        let _ = op;
        Err(AppError::Unsupported("Windows 以外では利用できません".into()))
    }
}

#[cfg(windows)]
mod win {
    use super::PowerOp;
    use crate::error::{AppError, AppResult};
    use windows::core::w;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, LUID};
    use windows::Win32::Security::{
        AdjustTokenPrivileges, LookupPrivilegeValueW, SE_PRIVILEGE_ENABLED, TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows::Win32::System::Power::SetSuspendState;
    use windows::Win32::System::Shutdown::{
        ExitWindowsEx, LockWorkStation, EWX_POWEROFF, EWX_REBOOT, EWX_SHUTDOWN, SHTDN_REASON_FLAG_PLANNED, SHTDN_REASON_MAJOR_OTHER,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    /// 通常ユーザーも持っている SeShutdownPrivilege を有効化する（既定で無効になっているため）
    fn enable_shutdown_privilege() -> AppResult<()> {
        unsafe {
            let mut token = HANDLE::default();
            OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut token).map_err(|e| AppError::Os(e.to_string()))?;
            let mut luid = LUID::default();
            let r = LookupPrivilegeValueW(None, w!("SeShutdownPrivilege"), &mut luid).and_then(|_| {
                let tp = TOKEN_PRIVILEGES {
                    PrivilegeCount: 1,
                    Privileges: [windows::Win32::Security::LUID_AND_ATTRIBUTES { Luid: luid, Attributes: SE_PRIVILEGE_ENABLED }],
                };
                AdjustTokenPrivileges(token, false, Some(&tp), 0, None, None)
            });
            let _ = CloseHandle(token);
            r.map_err(|e| AppError::Os(format!("シャットダウンの権限を取得できませんでした: {e}")))
        }
    }

    pub fn run(op: PowerOp) -> AppResult<()> {
        let reason = SHTDN_REASON_MAJOR_OTHER | SHTDN_REASON_FLAG_PLANNED;
        unsafe {
            match op {
                PowerOp::Lock => LockWorkStation().map_err(|e| AppError::Os(e.to_string())),
                PowerOp::Sleep => {
                    // 休止状態ではなくスリープ。失敗時は false が返る
                    if SetSuspendState(false, false, false) {
                        Ok(())
                    } else {
                        Err(AppError::Os("スリープできませんでした（PC の電源設定でスリープが無効な可能性があります）".into()))
                    }
                }
                PowerOp::Restart | PowerOp::Shutdown => {
                    enable_shutdown_privilege()?;
                    let flags = if op == PowerOp::Restart { EWX_REBOOT } else { EWX_SHUTDOWN | EWX_POWEROFF };
                    ExitWindowsEx(flags, reason).map_err(|e| AppError::Os(format!("実行できませんでした: {e}")))
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses() {
        assert_eq!(parse("sleep").unwrap(), PowerOp::Sleep);
        assert_eq!(parse("shutdown").unwrap(), PowerOp::Shutdown);
        assert!(parse("format c:").is_err());
    }
}
