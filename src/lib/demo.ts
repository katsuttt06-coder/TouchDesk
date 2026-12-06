// ブラウザプレビュー用のデモバックエンド（URL に ?demo=1 を付けた場合のみ）。
// 画面上には常に「デモデータ」と表示し、実測値と誤認させない。
import type { AudioBackend, AudioDevice, AudioEvent } from "./native";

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
