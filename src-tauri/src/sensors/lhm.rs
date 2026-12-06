#![cfg_attr(not(windows), allow(dead_code))]
//! LibreHardwareMonitor（任意）の Web サーバー（/data.json）から温度を読む。
//! CPU 温度の取得にはカーネルドライバと管理者権限が必要なため、TouchDesk 本体では行わず、
//! ユーザーが LibreHardwareMonitor を起動して「Remote Web Server」を有効にした場合のみ利用する。
//! 接続先は 127.0.0.1 に固定（外部へは送信しない）。

use serde_json::Value;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq)]
pub struct LhmSensor {
    pub hardware: String,
    pub sensor_id: String,
    pub name: String,
    pub value: f32,
}

#[derive(Debug, Clone, Default)]
pub struct LhmReading {
    pub temperatures: Vec<LhmSensor>,
}

fn parse_number(s: &str) -> Option<f32> {
    let t: String = s.trim().chars().take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',' || *c == '-').collect();
    t.replace(',', ".").parse().ok()
}

fn walk(node: &Value, path: &mut Vec<String>, out: &mut Vec<LhmSensor>) {
    let text = node.get("Text").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let sensor_id = node.get("SensorId").and_then(|v| v.as_str());
    let typ = node.get("Type").and_then(|v| v.as_str());
    if let Some(id) = sensor_id {
        let is_temp = typ == Some("Temperature") || id.contains("/temperature/");
        if is_temp {
            if let Some(v) = node.get("Value").and_then(|v| v.as_str()).and_then(parse_number) {
                // 階層: ... > ハードウェア > グループ（Temperatures）> センサー
                let hardware = path.iter().rev().nth(1).cloned().unwrap_or_default();
                out.push(LhmSensor { hardware, sensor_id: id.to_string(), name: text.clone(), value: v });
            }
        }
    }
    if let Some(children) = node.get("Children").and_then(|c| c.as_array()) {
        path.push(text);
        for c in children {
            walk(c, path, out);
        }
        path.pop();
    }
}

pub fn parse(json: &str) -> Result<LhmReading, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("応答を解析できません: {e}"))?;
    let mut temps = Vec::new();
    walk(&v, &mut Vec::new(), &mut temps);
    Ok(LhmReading { temperatures: temps })
}

impl LhmReading {
    /// CPU パッケージ温度（無ければ CPU 系温度の最大値）
    pub fn cpu_temperature(&self) -> Option<f32> {
        let cpu: Vec<&LhmSensor> = self
            .temperatures
            .iter()
            .filter(|s| s.sensor_id.starts_with("/intelcpu") || s.sensor_id.starts_with("/amdcpu") || s.sensor_id.starts_with("/cpu"))
            .collect();
        let preferred = ["CPU Package", "Core (Tctl/Tdie)", "Package", "Core (Tctl)", "Core Average", "CPU Total"];
        for p in preferred {
            if let Some(s) = cpu.iter().find(|s| s.name == p) {
                return Some(s.value);
            }
        }
        cpu.iter().map(|s| s.value).fold(None, |m: Option<f32>, v| Some(m.map_or(v, |m| m.max(v))))
    }

    /// GPU 名に一致するハードウェアの GPU コア温度
    pub fn gpu_temperature(&self, gpu_name: &str) -> Option<f32> {
        let norm = |s: &str| s.to_lowercase().replace(['(', ')', '®', '™'], "");
        let target = norm(gpu_name);
        let gpu: Vec<&LhmSensor> = self
            .temperatures
            .iter()
            .filter(|s| s.sensor_id.starts_with("/gpu"))
            .filter(|s| {
                let h = norm(&s.hardware);
                !h.is_empty() && (h.contains(&target) || target.contains(&h))
            })
            .collect();
        gpu.iter()
            .find(|s| s.name == "GPU Core")
            .or_else(|| gpu.first())
            .map(|s| s.value)
    }
}

/// 127.0.0.1:<port>/data.json を取得（タイムアウト 400ms）
pub fn fetch(port: u16) -> Result<LhmReading, String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_millis(400))
        .map_err(|_| "LibreHardwareMonitor に接続できません（Web サーバーが無効か、起動していません）".to_string())?;
    s.set_read_timeout(Some(Duration::from_millis(800))).ok();
    s.set_write_timeout(Some(Duration::from_millis(400))).ok();
    s.write_all(format!("GET /data.json HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").as_bytes())
        .map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    s.take(8 * 1024 * 1024).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&buf);
    let (head, body) = text.split_once("\r\n\r\n").ok_or("HTTP 応答が不正です")?;
    if !head.starts_with("HTTP/1.") || !head.split_whitespace().nth(1).is_some_and(|c| c == "200") {
        return Err("LibreHardwareMonitor がエラーを返しました".into());
    }
    parse(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{"id":0,"Text":"Sensor","Children":[{"id":1,"Text":"DESKTOP","Children":[
      {"id":2,"Text":"AMD Ryzen 7 5800X","ImageURL":"images_icon/cpu.png","Children":[
        {"id":3,"Text":"Temperatures","Children":[
          {"id":4,"Text":"Core (Tctl/Tdie)","Value":"52,3 °C","SensorId":"/amdcpu/0/temperature/2","Type":"Temperature","Children":[]},
          {"id":5,"Text":"CCD1 (Tdie)","Value":"49.0 °C","SensorId":"/amdcpu/0/temperature/3","Type":"Temperature","Children":[]}]}]},
      {"id":6,"Text":"NVIDIA GeForce RTX 4070","Children":[
        {"id":7,"Text":"Temperatures","Children":[
          {"id":8,"Text":"GPU Core","Value":"41.0 °C","SensorId":"/gpu-nvidia/0/temperature/0","Type":"Temperature","Children":[]}]},
        {"id":9,"Text":"Load","Children":[
          {"id":10,"Text":"GPU Core","Value":"12.0 %","SensorId":"/gpu-nvidia/0/load/0","Type":"Load","Children":[]}]}]}]}]}"#;

    #[test]
    fn parses_cpu_and_gpu_temps() {
        let r = parse(SAMPLE).unwrap();
        assert_eq!(r.temperatures.len(), 3);
        assert_eq!(r.cpu_temperature(), Some(52.3));
        assert_eq!(r.gpu_temperature("NVIDIA GeForce RTX 4070"), Some(41.0));
        assert_eq!(r.gpu_temperature("AMD Radeon RX 7800 XT"), None);
    }

    #[test]
    fn rejects_garbage() {
        assert!(parse("not json").is_err());
        assert_eq!(parse("{}").unwrap().cpu_temperature(), None);
    }

    #[test]
    fn unreachable_port_is_an_error_not_a_value() {
        // 使われていない可能性が高いポート。接続できなければエラーになること
        assert!(fetch(1).is_err());
    }
}
