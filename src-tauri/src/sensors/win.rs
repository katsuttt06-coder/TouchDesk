//! Windows のセンサー取得（管理者権限不要の API のみ）。
//! CPU: PDH（% Processor Utility / % Processor Performance）+ レジストリ（名称・基本クロック）
//! メモリ: GlobalMemoryStatusEx
//! GPU: DXGI（名称・総 VRAM・LUID）+ PDH（GPU Engine / GPU Adapter Memory）+ NVML（NVIDIA の温度・クロック）
//! 温度（CPU・NVIDIA 以外の GPU）: LibreHardwareMonitor（任意）
#![allow(non_snake_case)]

use super::lhm::LhmReading;
use super::pdh_parse::{aggregate_engine_usage, luid_key, parse_luid};
use super::{CpuSample, GpuSample, MemorySample, Sampler, SensorSample};
use std::collections::HashMap;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::ERROR_SUCCESS;
use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhGetFormattedCounterValue,
    PdhOpenQueryW, PDH_FMT_COUNTERVALUE, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_FMT, PDH_HCOUNTER,
    PDH_HQUERY,
};
use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

/// 100% で頭打ちにしない（windows クレートに定義が無いため）
const FMT: PDH_FMT = PDH_FMT(PDH_FMT_DOUBLE.0 | 0x8000);

struct Pdh {
    query: PDH_HQUERY,
    cpu_util: Option<PDH_HCOUNTER>,
    cpu_perf: Option<PDH_HCOUNTER>,
    gpu_engine: Option<PDH_HCOUNTER>,
    gpu_mem: Option<PDH_HCOUNTER>,
}

impl Pdh {
    fn new() -> Option<Self> {
        let mut query = PDH_HQUERY::default();
        if unsafe { PdhOpenQueryW(PCWSTR::null(), 0, &mut query) } != ERROR_SUCCESS.0 {
            return None;
        }
        let add = |path: PCWSTR| -> Option<PDH_HCOUNTER> {
            let mut c = PDH_HCOUNTER::default();
            (unsafe { PdhAddEnglishCounterW(query, path, 0, &mut c) } == ERROR_SUCCESS.0).then_some(c)
        };
        let s = Self {
            query,
            cpu_util: add(w!("\\Processor Information(_Total)\\% Processor Utility")),
            cpu_perf: add(w!("\\Processor Information(_Total)\\% Processor Performance")),
            gpu_engine: add(w!("\\GPU Engine(*)\\Utilization Percentage")),
            gpu_mem: add(w!("\\GPU Adapter Memory(*)\\Dedicated Usage")),
        };
        unsafe { PdhCollectQueryData(query) }; // レートカウンター用の初回サンプル
        Some(s)
    }

    fn value(&self, c: Option<PDH_HCOUNTER>) -> Option<f64> {
        let c = c?;
        let mut v = PDH_FMT_COUNTERVALUE::default();
        let r = unsafe { PdhGetFormattedCounterValue(c, FMT, None, &mut v) };
        (r == ERROR_SUCCESS.0 && v.CStatus == 0).then(|| unsafe { v.Anonymous.doubleValue })
    }

    fn array(&self, c: Option<PDH_HCOUNTER>) -> Vec<(String, f64)> {
        let Some(c) = c else { return vec![] };
        let mut size = 0u32;
        let mut count = 0u32;
        unsafe { PdhGetFormattedCounterArrayW(c, FMT, &mut size, &mut count, None) };
        if size == 0 {
            return vec![];
        }
        // PDH_FMT_COUNTERVALUE_ITEM_W の配列 + 文字列領域
        let item = std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>();
        let mut buf: Vec<u64> = vec![0; (size as usize).div_ceil(8) + item / 8 + 1];
        let ptr = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
        let r = unsafe { PdhGetFormattedCounterArrayW(c, FMT, &mut size, &mut count, Some(ptr)) };
        if r != ERROR_SUCCESS.0 {
            return vec![];
        }
        let items = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
        items
            .iter()
            .filter(|i| i.FmtValue.CStatus == 0)
            .filter_map(|i| {
                let name = unsafe { i.szName.to_string() }.ok()?;
                Some((name, unsafe { i.FmtValue.Anonymous.doubleValue }))
            })
            .collect()
    }
}

impl Drop for Pdh {
    fn drop(&mut self) {
        unsafe { PdhCloseQuery(self.query) };
    }
}

struct Adapter {
    id: String,
    name: String,
    vendor: String,
    vram_total: u64,
}

fn list_adapters() -> Vec<Adapter> {
    let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else { return vec![] };
    let mut out = Vec::new();
    let mut i = 0;
    while let Ok(a) = unsafe { factory.EnumAdapters1(i) } {
        i += 1;
        let Ok(d) = (unsafe { a.GetDesc1() }) else { continue };
        if d.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
            continue; // Microsoft Basic Render Driver など
        }
        let len = d.Description.iter().position(|&c| c == 0).unwrap_or(d.Description.len());
        let name = String::from_utf16_lossy(&d.Description[..len]).trim().to_string();
        let vendor = match d.VendorId {
            0x10DE => "nvidia",
            0x1002 | 0x1022 => "amd",
            0x8086 => "intel",
            _ => "other",
        }
        .to_string();
        let id = luid_key(d.AdapterLuid.HighPart, d.AdapterLuid.LowPart);
        if out.iter().any(|x: &Adapter| x.id == id) {
            continue;
        }
        out.push(Adapter { id, name, vendor, vram_total: d.DedicatedVideoMemory as u64 });
    }
    out
}

fn reg_string(subkey: PCWSTR, value: PCWSTR) -> Option<String> {
    let mut buf = [0u16; 256];
    let mut size = (buf.len() * 2) as u32;
    let r = unsafe {
        RegGetValueW(HKEY_LOCAL_MACHINE, subkey, value, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as *mut _), Some(&mut size))
    };
    if r.is_err() {
        return None;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(0);
    Some(String::from_utf16_lossy(&buf[..len]).trim().to_string())
}

fn reg_dword(subkey: PCWSTR, value: PCWSTR) -> Option<u32> {
    let mut v = 0u32;
    let mut size = 4u32;
    let r = unsafe {
        RegGetValueW(HKEY_LOCAL_MACHINE, subkey, value, RRF_RT_REG_DWORD, None, Some(&mut v as *mut u32 as *mut _), Some(&mut size))
    };
    r.is_ok().then_some(v)
}

struct Nvidia {
    nvml: nvml_wrapper::Nvml,
}

impl Nvidia {
    fn read(&self, name: &str) -> (Option<f32>, Option<f32>) {
        use nvml_wrapper::enum_wrappers::device::{Clock, TemperatureSensor};
        let Ok(n) = self.nvml.device_count() else { return (None, None) };
        for i in 0..n {
            let Ok(d) = self.nvml.device_by_index(i) else { continue };
            let Ok(dn) = d.name() else { continue };
            if dn.eq_ignore_ascii_case(name) || name.contains(&dn) || dn.contains(name) {
                let t = d.temperature(TemperatureSensor::Gpu).ok().map(|v| v as f32);
                let c = d.clock_info(Clock::Graphics).ok().map(|v| v as f32);
                return (t, c);
            }
        }
        (None, None)
    }
}

pub struct WinSampler {
    pdh: Option<Pdh>,
    cpu_name: Option<String>,
    base_mhz: Option<u32>,
    adapters: Vec<Adapter>,
    nvidia: Option<Nvidia>,
    samples: u64,
}

impl WinSampler {
    pub fn new() -> Self {
        let cpu_key = w!("HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0");
        let adapters = list_adapters();
        // NVML はドライバ同梱の nvml.dll。無ければ（NVIDIA 以外）何もしない
        let nvidia = adapters
            .iter()
            .any(|a| a.vendor == "nvidia")
            .then(|| nvml_wrapper::Nvml::init().ok().map(|nvml| Nvidia { nvml }))
            .flatten();
        Self {
            pdh: Pdh::new(),
            cpu_name: reg_string(cpu_key, w!("ProcessorNameString")),
            base_mhz: reg_dword(cpu_key, w!("~MHz")),
            adapters,
            nvidia,
            samples: 0,
        }
    }
}

impl Sampler for WinSampler {
    fn sample(&mut self, lhm: Option<&LhmReading>) -> SensorSample {
        self.samples += 1;
        // GPU の抜き差し（eGPU など）に備えて定期的に再列挙
        if self.samples % 60 == 0 {
            self.adapters = list_adapters();
        }
        let mut cpu = CpuSample { name: self.cpu_name.clone(), ..Default::default() };
        let mut gpus: Vec<GpuSample> = Vec::new();

        if let Some(pdh) = &self.pdh {
            let collected = unsafe { PdhCollectQueryData(pdh.query) } == ERROR_SUCCESS.0;
            if collected {
                cpu.usage = pdh.value(pdh.cpu_util).map(|v| v.clamp(0.0, 100.0) as f32);
                if let (Some(perf), Some(base)) = (pdh.value(pdh.cpu_perf), self.base_mhz) {
                    cpu.clock_mhz = Some((perf / 100.0 * base as f64) as f32);
                }
                let usage = aggregate_engine_usage(pdh.array(pdh.gpu_engine).iter().map(|(n, v)| (n.as_str(), *v)));
                let mem: HashMap<String, u64> = pdh
                    .array(pdh.gpu_mem)
                    .into_iter()
                    .filter_map(|(n, v)| Some((parse_luid(&n)?, v.max(0.0) as u64)))
                    .fold(HashMap::new(), |mut m, (k, v)| {
                        *m.entry(k).or_default() += v;
                        m
                    });
                for a in &self.adapters {
                    gpus.push(GpuSample {
                        id: a.id.clone(),
                        name: a.name.clone(),
                        vendor: a.vendor.clone(),
                        usage: usage.get(&a.id).copied().or(Some(0.0).filter(|_| pdh.gpu_engine.is_some())),
                        vram_used_bytes: mem.get(&a.id).copied(),
                        vram_total_bytes: (a.vram_total > 0).then_some(a.vram_total),
                        ..Default::default()
                    });
                }
            }
        }
        if gpus.is_empty() {
            gpus = self
                .adapters
                .iter()
                .map(|a| GpuSample {
                    id: a.id.clone(),
                    name: a.name.clone(),
                    vendor: a.vendor.clone(),
                    vram_total_bytes: (a.vram_total > 0).then_some(a.vram_total),
                    ..Default::default()
                })
                .collect();
        }
        for g in &mut gpus {
            if g.vendor == "nvidia" {
                if let Some(nv) = &self.nvidia {
                    let (t, c) = nv.read(&g.name);
                    if t.is_some() {
                        g.temperature_c = t;
                        g.temperature_source = Some("NVML".into());
                    }
                    g.clock_mhz = c;
                }
            }
            if g.temperature_c.is_none() {
                if let Some(t) = lhm.and_then(|r| r.gpu_temperature(&g.name)) {
                    g.temperature_c = Some(t);
                    g.temperature_source = Some("LibreHardwareMonitor".into());
                }
            }
        }
        if let Some(t) = lhm.and_then(|r| r.cpu_temperature()) {
            cpu.temperature_c = Some(t);
            cpu.temperature_source = Some("LibreHardwareMonitor".into());
        }

        let mut ms = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        let memory = if unsafe { GlobalMemoryStatusEx(&mut ms) }.is_ok() {
            let used = ms.ullTotalPhys.saturating_sub(ms.ullAvailPhys);
            MemorySample {
                total_bytes: Some(ms.ullTotalPhys),
                used_bytes: Some(used),
                available_bytes: Some(ms.ullAvailPhys),
                usage: Some((used as f64 / ms.ullTotalPhys.max(1) as f64 * 100.0) as f32),
            }
        } else {
            MemorySample::default()
        };

        SensorSample { ts: 0, cpu, memory, gpus, lhm_status: None }
    }
}
