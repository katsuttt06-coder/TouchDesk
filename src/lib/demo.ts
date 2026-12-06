// ブラウザプレビュー用のデモバックエンド（URL に ?demo=1 を付けた場合のみ）。
// 画面上には常に「デモデータ」と表示し、実測値と誤認させない。
import type { AudioBackend, AudioDevice, AudioEvent, CalendarEvent, CalendarInfo, CalendarProvider, DiscordBackend, RpcState, SensorBackend, SensorConfig, SensorSample } from "./native";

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

/** デモ用カレンダー（?demo=1 のときのみ。予定名に「デモ」を含める） */
export function createDemoCalendar(): CalendarProvider {
  let signedIn = true;
  const cals: CalendarInfo[] = [
    { id: "demo-primary", name: "デモ（メイン）", color: "#4f8cff", primary: true },
    { id: "demo-work", name: "デモ（仕事）", color: "#34d399", primary: false },
  ];
  const at = (dayOffset: number, h: number, m = 0) => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, h, m).toISOString();
  };
  const ymd = (dayOffset: number) => {
    const d = new Date();
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  };
  const now = new Date();
  const soon = new Date(now.getTime() + 25 * 60_000);
  const ev = (id: string, title: string, start: string, end: string, cal = cals[0], allDay = false, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendarId: cal.id, title: `【デモ】${title}`, description: null, location: null, start, end, allDay, htmlLink: null, color: cal.color, ...extra,
  });
  return {
    kind: "demo",
    label: "Google カレンダー（デモ）",
    status: async () => ({ clientConfigured: true, signedIn }),
    setClient: async () => {},
    signIn: async () => void (signedIn = true),
    signOut: async () => void (signedIn = false),
    list: async () => cals,
    async events(selected) {
      const ids = new Set(selected.map((c) => c.id));
      const all = [
        ev("1", "定例ミーティング", soon.toISOString(), new Date(soon.getTime() + 3600_000).toISOString(), cals[1], false, { location: "会議室 A", description: "デモの予定です（実際の予定ではありません）" }),
        ev("2", "ランチ", at(0, 12), at(0, 13)),
        ev("3", "誕生日", ymd(1), ymd(2), cals[0], true),
        ev("4", "レビュー", at(1, 15), at(1, 16), cals[1]),
        ev("5", "旅行", ymd(3), ymd(5), cals[0], true),
        ev("6", "歯医者", at(6, 10, 30), at(6, 11, 30)),
      ];
      return { events: all.filter((e) => ids.has(e.calendarId)), fetchedAt: Date.now(), fromCache: false, error: null };
    },
    open: async () => {},
  };
}

/** デモ用 Discord（?demo=1 のときのみ） */
export function createDemoDiscord(): DiscordBackend {
  const listeners = new Set<(s: RpcState) => void>();
  const st: RpcState = {
    status: "connected",
    message: null,
    selfMute: false,
    selfDeaf: false,
    inVoice: true,
    channel: {
      id: "1", name: "デモ VC", guildId: "1", guildName: "デモサーバー",
      participants: [
        { id: "1", name: "デモ ユーザー A", avatarUrl: null, muted: false, deafened: false, speaking: true },
        { id: "2", name: "デモ ユーザー B", avatarUrl: null, muted: true, deafened: false, speaking: false },
      ],
    },
  };
  const emit = () => listeners.forEach((l) => l(structuredClone(st)));
  return {
    kind: "demo",
    status: async () => ({ running: true, rpcConfigured: true, rpc: structuredClone(st) }),
    open: async () => {},
    sendKeys: async () => {},
    validateKeys: async () => {},
    async rpc(action, value) {
      if (action === "mute") st.selfMute = !!value;
      if (action === "deafen") st.selfDeaf = !!value;
      if (action === "disconnect") {
        st.inVoice = false;
        st.channel = null;
      }
      setTimeout(emit, 150);
    },
    setClient: async () => {},
    async subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
