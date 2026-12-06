//! 非公開 COM インターフェース IPolicyConfig の定義。
//!
//! Windows には既定のオーディオデバイスを変更する公開 API が無いため、
//! Windows 7〜11 で SoundSwitch / EarTrumpet / AudioDeviceCmdlets などが使用している
//! IPolicyConfig（PolicyConfigClient）を使う。
//! 互換性リスク: 非公開のため将来の Windows で動作しなくなる可能性がある。
//! そのため呼び出し後は必ず GetDefaultAudioEndpoint で結果を検証し、
//! 失敗時は Windows のサウンド設定を開く導線を UI に表示する（TECHNICAL_RESEARCH.md 参照）。
#![allow(non_snake_case, clippy::upper_case_acronyms)]

use std::ffi::c_void;
use windows::Win32::Media::Audio::ERole;
use windows_core::{interface, IUnknown, IUnknown_Vtbl, GUID, HRESULT, PCWSTR};

/// CLSID_PolicyConfigClient
pub const CLSID_POLICY_CONFIG_CLIENT: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

/// vtable の順序が重要。使用するのは SetDefaultEndpoint のみで、他は順序合わせのための定義。
#[interface("f8679f50-850a-41cf-9c72-430f290290c8")]
pub unsafe trait IPolicyConfig: IUnknown {
    pub fn GetMixFormat(&self, device: PCWSTR, format: *mut *mut c_void) -> HRESULT;
    pub fn GetDeviceFormat(&self, device: PCWSTR, default: i32, format: *mut *mut c_void) -> HRESULT;
    pub fn ResetDeviceFormat(&self, device: PCWSTR) -> HRESULT;
    pub fn SetDeviceFormat(&self, device: PCWSTR, endpoint: *mut c_void, mix: *mut c_void) -> HRESULT;
    pub fn GetProcessingPeriod(&self, device: PCWSTR, default: i32, def: *mut i64, min: *mut i64) -> HRESULT;
    pub fn SetProcessingPeriod(&self, device: PCWSTR, period: *mut i64) -> HRESULT;
    pub fn GetShareMode(&self, device: PCWSTR, mode: *mut c_void) -> HRESULT;
    pub fn SetShareMode(&self, device: PCWSTR, mode: *mut c_void) -> HRESULT;
    pub fn GetPropertyValue(&self, device: PCWSTR, key: *const c_void, value: *mut c_void) -> HRESULT;
    pub fn SetPropertyValue(&self, device: PCWSTR, key: *const c_void, value: *mut c_void) -> HRESULT;
    pub fn SetDefaultEndpoint(&self, device: PCWSTR, role: ERole) -> HRESULT;
    pub fn SetEndpointVisibility(&self, device: PCWSTR, visible: i32) -> HRESULT;
}
