//! PC モニタリング（CPU・メモリ・GPU）。
//! 取得処理は専用スレッド 1 本に集約し、表示中のウィジェットがある間だけサンプリングする。
//! 取得できない値は None（UI で「取得不可」）とし、推測値は返さない。

pub mod lhm;
pub mod pdh_parse;
#[cfg(windows)]
mod win;

use crate::error::AppResult;
use serde::{Deserialize, Serialize};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::State;

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct CpuSample {
    pub name: Option<String>,
    /// 0〜100（%）
    pub usage: Option<f32>,
    pub clock_mhz: Option<f32>,
    pub temperature_c: Option<f32>,
    /// 温度の取得元（例: "LibreHardwareMonitor"）
    pub temperature_source: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MemorySample {
    pub total_bytes: Option<u64>,
    pub used_bytes: Option<u64>,
    pub available_bytes: Option<u64>,
    pub usage: Option<f32>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GpuSample {
    /// アダプター LUID（"0x00000000_0x0000D1A5" 形式）。複数 GPU の選択に使う
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub usage: Option<f32>,
    pub temperature_c: Option<f32>,
    pub temperature_source: Option<String>,
    pub clock_mhz: Option<f32>,
    pub vram_used_bytes: Option<u64>,
    pub vram_total_bytes: Option<u64>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SensorSample {
    /// UNIX 時刻（ms）
    pub ts: u64,
    pub cpu: CpuSample,
    pub memory: MemorySample,
    pub gpus: Vec<GpuSample>,
    /// LibreHardwareMonitor 連携の状態（未設定なら None）
    pub lhm_status: Option<String>,
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SensorConfig {
    pub active: bool,
    pub interval_ms: u64,
    /// LibreHardwareMonitor の Web サーバーのポート（127.0.0.1 固定）。None で無効
    pub lhm_port: Option<u16>,
}

impl SensorConfig {
    pub fn validated(mut self) -> AppResult<Self> {
        self.interval_ms = self.interval_ms.clamp(250, 60_000);
        if self.lhm_port == Some(0) {
            return Err(crate::error::AppError::InvalidInput("ポート番号が不正です".into()));
        }
        Ok(self)
    }
}

pub type Emit = Arc<dyn Fn(&SensorSample) + Send + Sync>;

/// プラットフォームごとのサンプラー
pub trait Sampler {
    fn sample(&mut self, lhm: Option<&lhm::LhmReading>) -> SensorSample;
}

pub struct SensorService {
    tx: mpsc::Sender<SensorConfig>,
    latest: Arc<Mutex<Option<SensorSample>>>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl SensorService {
    pub fn start(emit: Emit) -> Self {
        let (tx, rx) = mpsc::channel::<SensorConfig>();
        let latest = Arc::new(Mutex::new(None));
        let latest2 = latest.clone();
        let _ = std::thread::Builder::new().name("touchdesk-sensors".into()).spawn(move || {
            #[cfg(windows)]
            let mut sampler: Box<dyn Sampler> = Box::new(win::WinSampler::new());
            #[cfg(not(windows))]
            let mut sampler: Box<dyn Sampler> = Box::new(NullSampler);
            let mut cfg = SensorConfig { active: false, interval_ms: 1000, lhm_port: None };
            let mut lhm_cache: Option<(Instant, Result<lhm::LhmReading, String>)> = None;
            loop {
                // 非アクティブ時は設定変更が来るまで完全に待機（ポーリングしない）
                let msg = if cfg.active {
                    rx.recv_timeout(Duration::from_millis(cfg.interval_ms))
                } else {
                    rx.recv().map_err(|_| mpsc::RecvTimeoutError::Disconnected)
                };
                match msg {
                    Ok(next) => {
                        if next.lhm_port != cfg.lhm_port {
                            lhm_cache = None;
                        }
                        cfg = next;
                        if !cfg.active {
                            continue;
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
                // LHM は重いので最短 2 秒間隔
                let mut lhm_status = None;
                if let Some(port) = cfg.lhm_port {
                    let stale = lhm_cache.as_ref().map(|(t, _)| t.elapsed() > Duration::from_secs(2)).unwrap_or(true);
                    if stale {
                        lhm_cache = Some((Instant::now(), lhm::fetch(port)));
                    }
                    lhm_status = Some(match &lhm_cache.as_ref().unwrap().1 {
                        Ok(_) => "接続中".to_string(),
                        Err(e) => e.clone(),
                    });
                }
                let reading = lhm_cache.as_ref().and_then(|(_, r)| r.as_ref().ok());
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| sampler.sample(reading)));
                if let Ok(mut s) = result {
                    s.ts = now_ms();
                    s.lhm_status = lhm_status;
                    emit(&s);
                    if let Ok(mut l) = latest2.lock() {
                        *l = Some(s);
                    }
                }
            }
        });
        Self { tx, latest }
    }
}

#[cfg(not(windows))]
struct NullSampler;
#[cfg(not(windows))]
impl Sampler for NullSampler {
    fn sample(&mut self, lhm: Option<&lhm::LhmReading>) -> SensorSample {
        let mut s = SensorSample::default();
        if let Some(r) = lhm {
            s.cpu.temperature_c = r.cpu_temperature();
        }
        s
    }
}

#[tauri::command]
pub fn sensors_configure(svc: State<'_, SensorService>, config: SensorConfig) -> AppResult<()> {
    let cfg = config.validated()?;
    svc.tx
        .send(cfg)
        .map_err(|_| crate::error::AppError::Internal("センサースレッドが停止しています".into()))
}

/// 直近のサンプル（ウィジェット追加直後の表示用）
#[tauri::command]
pub fn sensors_latest(svc: State<'_, SensorService>) -> Option<SensorSample> {
    svc.latest.lock().ok().and_then(|l| l.clone())
}

/// 開発用: n 回サンプリングして返す（`cargo run --bin sensors-probe` で実機の値を確認するため）
pub fn probe(n: usize, interval_ms: u64, lhm_port: Option<u16>) -> Vec<SensorSample> {
    #[cfg(windows)]
    let mut sampler: Box<dyn Sampler> = Box::new(win::WinSampler::new());
    #[cfg(not(windows))]
    let mut sampler: Box<dyn Sampler> = Box::new(NullSampler);
    let mut out = Vec::new();
    for i in 0..n {
        if i > 0 {
            std::thread::sleep(Duration::from_millis(interval_ms));
        }
        let lhm = lhm_port.map(lhm::fetch);
        let reading = lhm.as_ref().and_then(|r| r.as_ref().ok());
        let mut s = sampler.sample(reading);
        s.ts = now_ms();
        s.lhm_status = lhm.map(|r| r.map(|_| "接続中".to_string()).unwrap_or_else(|e| e));
        out.push(s);
    }
    out
}
