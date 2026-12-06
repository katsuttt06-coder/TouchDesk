// ブラウザプレビュー用のデモバックエンド（URL に ?demo=1 を付けた場合のみ）。
// 画面上には常に「デモデータ」と表示し、実測値と誤認させない。
import type { AudioBackend, AudioDevice, AudioEvent, SensorBackend, SensorConfig, SensorSample } from "./native";

export function createDemoAudio(): AudioBackend {
  const devices: AudioDevice[] = [
    { id: "{0.0.0.00000000}.{demo-spk}", name: "スピーカー (Realtek(R) Audio)", flow: "render", isDefault: true, isDefaultCommunications: false, volume: 0.4, muted: false },
    { id: "{0.0.0.00000000}.{demo-hs}", name: "ヘッドセット (USB Gaming Headset)", flow: "render", isDefault: false, isDefaultCommunications: true, volume: 0.7, muted: false },
    { id: "{0.0.0.00000000}.{demo-hdmi}", name: "LG ULTRAGEAR (NVIDIA High Definition Audio)", flow: "render", isDefault: false, isDefaultCommunications: false, volume: 1, muted: false },
    { id: "{0.0.1.00000000}.{demo-mic}", name: "マイク (USB Microphone)", flow: "capture", isDefault: true, isDefaultCommunications: true, volume: 0.8, muted: false },
    { id: "{0.0.1.00000000}.{demo-hsmic}", name: "ヘッドセット マイク (USB Gaming Headset)", flow: "capture", isDefault: false, isDefaultCommunications: false, volume: 0.6, muted: false },
  ];
  const listeners = new Set<(e: AudioEvent) => void>();
  const emit = (e: AudioEvent) => listeners.forEach((l) => l(e));
  const find = (id: string) => {
    const d = devices.find((x) => x.id === id);
    if (!d) throw { code: "notFound", message: "指定したデバイスは接続されていません" };
    return d;
  };
  return {
    kind: "demo",
    snapshot: async () => ({ devices: devices.map((d) => ({ ...d })) }),
    async setDefault(id, role) {
      const d = find(id);
      for (const x of devices.filter((x) => x.flow === d.flow)) {
        if (role !== "communications") x.isDefault = x.id === id;
        if (role !== "console") x.isDefaultCommunications = x.id === id;
      }
      emit({ kind: "devicesChanged" });
      const ok = { ok: true, message: null };
      return { console: role !== "communications" ? ok : null, communications: role !== "console" ? ok : null };
    },
    async setVolume(id, v) {
      const d = find(id);
      d.volume = v;
      return v;
    },
    async setMute(id, m) {
      const d = find(id);
      d.muted = m;
      return m;
    },
    async peaks(ids) {
      const t = Date.now() / 300;
      return ids.map((id, i) => (find(id).muted ? 0 : Math.max(0, Math.sin(t + i) * 0.5 + Math.random() * 0.3)));
    },
    async openSoundSettings() {},
    async subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

/** デモ用センサー（?demo=1 のときのみ。画面に「デモデータ」と表示される） */
export function createDemoSensors(): SensorBackend {
  let cfg: SensorConfig = { active: false, intervalMs: 1000, lhmPort: null };
  let timer: number | undefined;
  const listeners = new Set<(s: SensorSample) => void>();
  let t = 0;
  const gen = (): SensorSample => {
    t++;
    const wave = (p: number, a: number, b: number) => a + (Math.sin(t / p) * 0.5 + 0.5) * b + Math.random() * 4;
    const total = 32 * 1024 ** 3;
    const used = total * (0.45 + Math.sin(t / 40) * 0.05);
    return {
      ts: Date.now(),
      cpu: { name: "デモ CPU 8-Core Processor", usage: wave(7, 5, 40), clockMhz: wave(9, 3600, 900), temperatureC: cfg.lhmPort ? wave(11, 45, 20) : null, temperatureSource: cfg.lhmPort ? "LibreHardwareMonitor" : null },
      memory: { totalBytes: total, usedBytes: used, availableBytes: total - used, usage: (used / total) * 100 },
      gpus: [
        { id: "0x00000000_0x0000D1A5", name: "デモ GPU A", vendor: "nvidia", usage: wave(5, 2, 60), temperatureC: wave(13, 40, 25), temperatureSource: "NVML", clockMhz: wave(6, 1500, 1200), vramUsedBytes: 3.2 * 1024 ** 3, vramTotalBytes: 12 * 1024 ** 3 },
        { id: "0x00000000_0x0000E2B6", name: "デモ GPU B（内蔵）", vendor: "intel", usage: wave(8, 0, 10), temperatureC: null, temperatureSource: null, clockMhz: null, vramUsedBytes: 0.3 * 1024 ** 3, vramTotalBytes: 0.5 * 1024 ** 3 },
      ],
      lhmStatus: cfg.lhmPort ? "接続中" : null,
    };
  };
  const restart = () => {
    window.clearInterval(timer);
    if (cfg.active) timer = window.setInterval(() => { const s = gen(); listeners.forEach((l) => l(s)); }, cfg.intervalMs);
  };
  return {
    kind: "demo",
    async configure(c) { cfg = c; restart(); },
    async latest() { return gen(); },
    async subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
  };
}
