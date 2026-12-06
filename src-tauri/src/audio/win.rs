//! Windows Core Audio 実装。すべての COM 呼び出しはこのファイルの専用スレッド上で行う。
#![allow(non_snake_case)]

use super::policy_config::{IPolicyConfig, CLSID_POLICY_CONFIG_CLIENT};
use super::{AudioDevice, AudioEvent, AudioSnapshot, Flow, Job, Notify, RoleTarget, SetDefaultResult, StepResult};
use crate::error::{AppError, AppResult};
use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc;
use std::time::Duration;

use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::Media::Audio::Endpoints::{
    IAudioEndpointVolume, IAudioEndpointVolumeCallback, IAudioEndpointVolumeCallback_Impl, IAudioMeterInformation,
};
use windows::Win32::Media::Audio::{
    eCapture, eCommunications, eConsole, eMultimedia, eRender, EDataFlow, ERole, IMMDevice, IMMDeviceEnumerator,
    IMMNotificationClient, IMMNotificationClient_Impl, MMDeviceEnumerator, AUDIO_VOLUME_NOTIFICATION_DATA,
    DEVICE_STATE, DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ,
};
use windows_core::{implement, Interface, PCWSTR, PWSTR};

/// Windows の E_NOTFOUND（既定デバイスが存在しない）
const E_NOTFOUND: i32 = 0x80070490u32 as i32;

pub struct Ctx {
    enumerator: IMMDeviceEnumerator,
    notify: Notify,
    _notifier: IMMNotificationClient,
    /// デバイス ID → (エンドポイント音量, 登録済みコールバック)
    volume_cbs: HashMap<String, (IAudioEndpointVolume, IAudioEndpointVolumeCallback)>,
    meters: HashMap<String, IAudioMeterInformation>,
}

pub fn run_thread(
    rx: mpsc::Receiver<Job>,
    _tx: mpsc::Sender<Job>,
    notify: Notify,
    ready: mpsc::Sender<Result<(), String>>,
) {
    unsafe {
        if let Err(e) = CoInitializeEx(None, COINIT_MULTITHREADED).ok() {
            let _ = ready.send(Err(format!("COM の初期化に失敗しました: {e}")));
            return;
        }
    }
    let ctx = Ctx::new(notify.clone());
    let mut ctx = match ctx {
        Ok(c) => {
            let _ = ready.send(Ok(()));
            c
        }
        Err(e) => {
            let _ = ready.send(Err(e.to_string()));
            unsafe { CoUninitialize() };
            return;
        }
    };
    // ジョブ単位でパニックを捕捉し、スレッドを生かし続ける
    while let Ok(job) = rx.recv() {
        if catch_unwind(AssertUnwindSafe(|| job(&mut ctx))).is_err() {
            log::error!("audio job panicked");
        }
    }
    ctx.shutdown();
    drop(ctx);
    unsafe { CoUninitialize() };
}

// ---------- 通知コールバック ----------

#[implement(IMMNotificationClient)]
struct DeviceNotifier {
    notify: Notify,
}

impl IMMNotificationClient_Impl for DeviceNotifier_Impl {
    fn OnDeviceStateChanged(&self, _id: &PCWSTR, _state: DEVICE_STATE) -> windows_core::Result<()> {
        (self.notify)(AudioEvent::DevicesChanged);
        Ok(())
    }
    fn OnDeviceAdded(&self, _id: &PCWSTR) -> windows_core::Result<()> {
        (self.notify)(AudioEvent::DevicesChanged);
        Ok(())
    }
    fn OnDeviceRemoved(&self, _id: &PCWSTR) -> windows_core::Result<()> {
        (self.notify)(AudioEvent::DevicesChanged);
        Ok(())
    }
    fn OnDefaultDeviceChanged(&self, _flow: EDataFlow, role: ERole, _id: &PCWSTR) -> windows_core::Result<()> {
        // eMultimedia は eConsole と同時に通知されるため重複を避ける
        if role != eMultimedia {
            (self.notify)(AudioEvent::DevicesChanged);
        }
        Ok(())
    }
    fn OnPropertyValueChanged(&self, _id: &PCWSTR, key: &PROPERTYKEY) -> windows_core::Result<()> {
        // 表示名の変更のみ反映（その他のプロパティ変更は頻繁なため無視）
        if *key == PKEY_Device_FriendlyName {
            (self.notify)(AudioEvent::DevicesChanged);
        }
        Ok(())
    }
}

#[implement(IAudioEndpointVolumeCallback)]
struct VolumeNotifier {
    id: String,
    notify: Notify,
}

impl IAudioEndpointVolumeCallback_Impl for VolumeNotifier_Impl {
    fn OnNotify(&self, data: *mut AUDIO_VOLUME_NOTIFICATION_DATA) -> windows_core::Result<()> {
        if let Some(d) = unsafe { data.as_ref() } {
            (self.notify)(AudioEvent::Volume {
                id: self.id.clone(),
                volume: d.fMasterVolume,
                muted: d.bMuted.as_bool(),
            });
        }
        Ok(())
    }
}

// ---------- ヘルパー ----------

fn pwstr_to_string(p: PWSTR) -> AppResult<String> {
    let s = unsafe { p.to_string() }.map_err(|e| AppError::Internal(e.to_string()));
    unsafe { CoTaskMemFree(Some(p.0 as *const _)) };
    s
}

fn device_id(device: &IMMDevice) -> AppResult<String> {
    pwstr_to_string(unsafe { device.GetId()? })
}

fn friendly_name(device: &IMMDevice) -> String {
    let r: AppResult<String> = (|| unsafe {
        let store = device.OpenPropertyStore(STGM_READ)?;
        let value = store.GetValue(&PKEY_Device_FriendlyName)?;
        Ok(value.to_string())
    })();
    match r {
        Ok(s) if !s.is_empty() => s,
        _ => "（名前を取得できません）".to_string(),
    }
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

impl Ctx {
    fn new(notify: Notify) -> AppResult<Self> {
        let enumerator: IMMDeviceEnumerator = unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)? };
        let notifier: IMMNotificationClient = DeviceNotifier { notify: notify.clone() }.into();
        unsafe { enumerator.RegisterEndpointNotificationCallback(&notifier)? };
        Ok(Self { enumerator, notify, _notifier: notifier, volume_cbs: HashMap::new(), meters: HashMap::new() })
    }

    fn shutdown(&mut self) {
        for (_, (vol, cb)) in self.volume_cbs.drain() {
            let _ = unsafe { vol.UnregisterControlChangeNotify(&cb) };
        }
        let _ = unsafe { self.enumerator.UnregisterEndpointNotificationCallback(&self._notifier) };
    }

    fn default_id(&self, flow: EDataFlow, role: ERole) -> AppResult<Option<String>> {
        match unsafe { self.enumerator.GetDefaultAudioEndpoint(flow, role) } {
            Ok(d) => Ok(Some(device_id(&d)?)),
            Err(e) if e.code().0 == E_NOTFOUND => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    fn get_device(&self, id: &str) -> AppResult<IMMDevice> {
        let wide = to_wide(id);
        let device = unsafe { self.enumerator.GetDevice(PCWSTR(wide.as_ptr())) }
            .map_err(|_| AppError::NotFound("指定したデバイスは接続されていません".into()))?;
        let state = unsafe { device.GetState()? };
        if state != DEVICE_STATE_ACTIVE {
            return Err(AppError::NotFound("指定したデバイスは無効または切断されています".into()));
        }
        Ok(device)
    }

    fn device_flow(device: &IMMDevice) -> AppResult<Flow> {
        let ep: windows::Win32::Media::Audio::IMMEndpoint = device.cast()?;
        let f = unsafe { ep.GetDataFlow()? };
        Ok(if f == eCapture { Flow::Capture } else { Flow::Render })
    }

    fn endpoint_volume(&mut self, id: &str, device: &IMMDevice) -> AppResult<IAudioEndpointVolume> {
        if let Some((v, _)) = self.volume_cbs.get(id) {
            return Ok(v.clone());
        }
        let vol: IAudioEndpointVolume = unsafe { device.Activate(CLSCTX_ALL, None)? };
        let cb: IAudioEndpointVolumeCallback = VolumeNotifier { id: id.to_string(), notify: self.notify.clone() }.into();
        if unsafe { vol.RegisterControlChangeNotify(&cb) }.is_ok() {
            self.volume_cbs.insert(id.to_string(), (vol.clone(), cb));
        }
        Ok(vol)
    }

    pub fn snapshot(&mut self) -> AppResult<AudioSnapshot> {
        let mut devices = Vec::new();
        let mut seen = Vec::new();
        for (flow_e, flow) in [(eRender, Flow::Render), (eCapture, Flow::Capture)] {
            let def = self.default_id(flow_e, eConsole)?;
            let comm = self.default_id(flow_e, eCommunications)?;
            let coll = unsafe { self.enumerator.EnumAudioEndpoints(flow_e, DEVICE_STATE_ACTIVE)? };
            let count = unsafe { coll.GetCount()? };
            for i in 0..count {
                let device = unsafe { coll.Item(i)? };
                let id = device_id(&device)?;
                let (volume, muted) = match self.endpoint_volume(&id, &device) {
                    Ok(v) => unsafe {
                        (v.GetMasterVolumeLevelScalar().ok(), v.GetMute().ok().map(|b| b.as_bool()))
                    },
                    Err(_) => (None, None),
                };
                devices.push(AudioDevice {
                    name: friendly_name(&device),
                    flow,
                    is_default: def.as_deref() == Some(id.as_str()),
                    is_default_communications: comm.as_deref() == Some(id.as_str()),
                    volume,
                    muted,
                    id: id.clone(),
                });
                seen.push(id);
            }
        }
        // 切断されたデバイスのコールバック・メーターを解放
        let stale: Vec<String> = self.volume_cbs.keys().filter(|k| !seen.contains(k)).cloned().collect();
        for k in stale {
            if let Some((v, cb)) = self.volume_cbs.remove(&k) {
                let _ = unsafe { v.UnregisterControlChangeNotify(&cb) };
            }
        }
        self.meters.retain(|k, _| seen.contains(k));
        Ok(AudioSnapshot { devices })
    }

    fn set_role(&self, policy: &IPolicyConfig, id: &str, flow: EDataFlow, roles: &[ERole], verify: ERole) -> StepResult {
        let wide = to_wide(id);
        for role in roles {
            let hr = unsafe { policy.SetDefaultEndpoint(PCWSTR(wide.as_ptr()), *role) };
            if hr.is_err() {
                return StepResult {
                    ok: false,
                    message: Some(format!("Windows が変更を拒否しました (0x{:08X})", hr.0 as u32)),
                };
            }
        }
        // 実際に変わったかを読み直して確認（反映が遅れる場合に備えて数回試す）
        for _ in 0..5 {
            if let Ok(Some(now)) = self.default_id(flow, verify) {
                if now == id {
                    return StepResult { ok: true, message: None };
                }
            }
            std::thread::sleep(Duration::from_millis(40));
        }
        StepResult { ok: false, message: Some("変更を確認できませんでした".into()) }
    }

    pub fn set_default(&mut self, id: &str, target: RoleTarget) -> AppResult<SetDefaultResult> {
        let device = self.get_device(id)?;
        let flow = if Self::device_flow(&device)? == Flow::Capture { eCapture } else { eRender };
        let policy: IPolicyConfig = unsafe { CoCreateInstance(&CLSID_POLICY_CONFIG_CLIENT, None, CLSCTX_ALL) }
            .map_err(|e| AppError::Unsupported(format!("既定デバイス変更機能を利用できません: {}", e.message())))?;
        let console = matches!(target, RoleTarget::Console | RoleTarget::Both)
            .then(|| self.set_role(&policy, id, flow, &[eConsole, eMultimedia], eConsole));
        let communications = matches!(target, RoleTarget::Communications | RoleTarget::Both)
            .then(|| self.set_role(&policy, id, flow, &[eCommunications], eCommunications));
        Ok(SetDefaultResult { console, communications })
    }

    pub fn set_volume(&mut self, id: &str, volume: f32) -> AppResult<f32> {
        let device = self.get_device(id)?;
        let vol = self.endpoint_volume(id, &device)?;
        unsafe {
            vol.SetMasterVolumeLevelScalar(volume, std::ptr::null())?;
            Ok(vol.GetMasterVolumeLevelScalar()?)
        }
    }

    pub fn set_mute(&mut self, id: &str, muted: bool) -> AppResult<bool> {
        let device = self.get_device(id)?;
        let vol = self.endpoint_volume(id, &device)?;
        unsafe {
            vol.SetMute(muted, std::ptr::null())?;
            Ok(vol.GetMute()?.as_bool())
        }
    }

    /// ピークメーター。※録音デバイスは他のアプリが録音中でないと 0 になることがある（Windows の仕様）
    pub fn peaks(&mut self, ids: &[String]) -> Vec<Option<f32>> {
        ids.iter()
            .map(|id| {
                if !self.meters.contains_key(id) {
                    let meter: Option<IAudioMeterInformation> =
                        self.get_device(id).ok().and_then(|d| unsafe { d.Activate(CLSCTX_ALL, None) }.ok());
                    if let Some(m) = meter {
                        self.meters.insert(id.clone(), m);
                    }
                }
                self.meters.get(id).and_then(|m| unsafe { m.GetPeakValue() }.ok())
            })
            .collect()
    }
}
