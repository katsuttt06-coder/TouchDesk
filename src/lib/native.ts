// ネイティブ層（Tauri）への唯一の窓口。ここ以外から invoke しないこと。
import type { SwitchTarget } from "./schema";

export type Flow = "render" | "capture";

export interface AudioDevice {
  id: string;
  name: string;
  flow: Flow;
  isDefault: boolean;
  isDefaultCommunications: boolean;
  /** null = 取得不可 */
  volume: number | null;
  muted: boolean | null;
}

export interface AudioSnapshot {
  devices: AudioDevice[];
}

export interface StepResult {
  ok: boolean;
  message: string | null;
}

export interface SetDefaultResult {
  console: StepResult | null;
  communications: StepResult | null;
}

export type AudioEvent =
  | { kind: "devicesChanged" }
  | { kind: "volume"; id: string; volume: number; muted: boolean };

export interface MonitorInfo {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  isPrimary: boolean;
}

export interface DisplayResult {
  monitor: MonitorInfo | null;
  fellBack: boolean;
  fullscreen: boolean;
  alwaysOnTop: boolean;
}

export interface LoadResult {
  json: string | null;
  recoveredFromCorrupt: string | null;
  path: string;
}

/** Rust 側 AppError のシリアライズ形式 */
export interface NativeError {
  code: "invalidInput" | "unsupported" | "notFound" | "os" | "io" | "internal";
  message: string;
}

export function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as NativeError).message);
  return String(e);
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export interface AudioBackend {
  readonly kind: "native" | "demo" | "unavailable";
  snapshot(): Promise<AudioSnapshot>;
  setDefault(id: string, role: SwitchTarget): Promise<SetDefaultResult>;
  setVolume(id: string, volume: number): Promise<number>;
  setMute(id: string, muted: boolean): Promise<boolean>;
  peaks(ids: string[]): Promise<(number | null)[]>;
  openSoundSettings(): Promise<void>;
  subscribe(cb: (e: AudioEvent) => void): Promise<() => void>;
}

export const nativeAudio: AudioBackend = {
  kind: "native",
  snapshot: () => invoke("audio_snapshot"),
  setDefault: (id, role) => invoke("audio_set_default", { id, role }),
  setVolume: (id, volume) => invoke("audio_set_volume", { id, volume }),
  setMute: (id, muted) => invoke("audio_set_mute", { id, muted }),
  peaks: (ids) => invoke("audio_peaks", { ids }),
  openSoundSettings: () => invoke("audio_open_sound_settings"),
  async subscribe(cb) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<AudioEvent>("audio://event", (e) => cb(e.payload));
  },
};

export const unavailableAudio: AudioBackend = {
  kind: "unavailable",
  snapshot: () => Promise.reject({ code: "unsupported", message: "ブラウザプレビューではオーディオ機能を利用できません" }),
  setDefault: () => Promise.reject({ code: "unsupported", message: "利用できません" }),
  setVolume: () => Promise.reject({ code: "unsupported", message: "利用できません" }),
  setMute: () => Promise.reject({ code: "unsupported", message: "利用できません" }),
  peaks: (ids) => Promise.resolve(ids.map(() => null)),
  openSoundSettings: () => Promise.resolve(),
  subscribe: () => Promise.resolve(() => {}),
};

// ---------- センサー ----------
export interface CpuSample {
  name: string | null;
  usage: number | null;
  clockMhz: number | null;
  temperatureC: number | null;
  temperatureSource: string | null;
}
export interface MemorySample {
  totalBytes: number | null;
  usedBytes: number | null;
  availableBytes: number | null;
  usage: number | null;
}
export interface GpuSample {
  id: string;
  name: string;
  vendor: string;
  usage: number | null;
  temperatureC: number | null;
  temperatureSource: string | null;
  clockMhz: number | null;
  vramUsedBytes: number | null;
  vramTotalBytes: number | null;
}
export interface SensorSample {
  ts: number;
  cpu: CpuSample;
  memory: MemorySample;
  gpus: GpuSample[];
  lhmStatus: string | null;
}
export interface SensorConfig {
  active: boolean;
  intervalMs: number;
  lhmPort: number | null;
}
export interface SensorBackend {
  readonly kind: "native" | "demo" | "unavailable";
  configure(c: SensorConfig): Promise<void>;
  latest(): Promise<SensorSample | null>;
  subscribe(cb: (s: SensorSample) => void): Promise<() => void>;
}

export const nativeSensors: SensorBackend = {
  kind: "native",
  configure: (config) => invoke("sensors_configure", { config }),
  latest: () => invoke("sensors_latest"),
  async subscribe(cb) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<SensorSample>("sensors://sample", (e) => cb(e.payload));
  },
};

export const unavailableSensors: SensorBackend = {
  kind: "unavailable",
  configure: async () => {},
  latest: async () => null,
  subscribe: async () => () => {},
};

export const native = {
  available: isTauri,
  settingsLoad: () => invoke<LoadResult>("settings_load"),
  settingsSave: (json: string) => invoke<void>("settings_save", { json }),
  layoutExport: (json: string) => invoke<boolean>("layout_export", { json }),
  layoutImport: () => invoke<string | null>("layout_import"),
  listMonitors: () => invoke<MonitorInfo[]>("display_list_monitors"),
  applyDisplay: (req: { monitorName?: string; fullscreen: boolean; alwaysOnTop: boolean }) =>
    invoke<DisplayResult>("display_apply", { req }),
  setNoActivate: (enabled: boolean) => invoke<boolean>("display_set_no_activate", { enabled }),
};
