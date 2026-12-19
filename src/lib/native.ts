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
  focusForInput: () => invoke<void>("display_focus_for_input"),
  /** タッチ後のカーソル復帰。戻り値: フックが動いているか */
  setCursorGuard: (enabled: boolean) => invoke<boolean>("display_set_cursor_guard", { enabled }),
  restoreCursor: () => invoke<void>("display_restore_cursor"),
};

// ---------- ネットワーク ----------
export interface InterfaceCounters {
  id: string;
  name: string;
  description: string;
  kind: "ethernet" | "wifi" | "other";
  rxBytes: number;
  txBytes: number;
  linkBps: number | null;
}
export interface NetworkSnapshot {
  ts: number;
  interfaces: InterfaceCounters[];
}
export interface PingResult {
  ok: boolean;
  rttMs: number | null;
  message: string | null;
}
export const nativeNetwork = {
  snapshot: () => invoke<NetworkSnapshot>("network_snapshot"),
  ping: (target: string, timeoutMs: number) => invoke<PingResult>("network_ping", { target, timeoutMs }),
};

// ---------- カレンダー（Google。将来 Outlook / ICS を同じ形で追加） ----------
export interface CalendarStatus {
  clientConfigured: boolean;
  signedIn: boolean;
}
export interface CalendarInfo {
  id: string;
  name: string;
  color: string;
  primary: boolean;
}
export interface CalendarEvent {
  id: string;
  calendarId: string;
  title: string;
  description: string | null;
  location: string | null;
  /** 時刻指定: RFC3339 / 終日: YYYY-MM-DD（終了日は翌日・排他的） */
  start: string;
  end: string;
  allDay: boolean;
  htmlLink: string | null;
  color: string;
}
export interface CalendarResult {
  events: CalendarEvent[];
  fetchedAt: number;
  fromCache: boolean;
  error: string | null;
}
export interface CalendarProvider {
  readonly kind: "native" | "demo" | "unavailable";
  /** 表示名（例: Google カレンダー） */
  readonly label: string;
  status(): Promise<CalendarStatus>;
  setClient(clientId: string, clientSecret: string): Promise<void>;
  signIn(): Promise<void>;
  signOut(forgetClient: boolean): Promise<void>;
  list(): Promise<CalendarInfo[]>;
  events(calendars: CalendarInfo[], timeMin: string, timeMax: string): Promise<CalendarResult>;
  open(url?: string | null): Promise<void>;
}

export const googleCalendar: CalendarProvider = {
  kind: "native",
  label: "Google カレンダー",
  status: () => invoke("calendar_status"),
  setClient: (clientId, clientSecret) => invoke("calendar_set_client", { clientId, clientSecret }),
  signIn: () => invoke("calendar_sign_in"),
  signOut: (forgetClient) => invoke("calendar_sign_out", { forgetClient }),
  list: () => invoke("calendar_list"),
  events: (calendars, timeMin, timeMax) => invoke("calendar_events", { calendars, timeMin, timeMax }),
  open: (url) => invoke("calendar_open", { url: url ?? null }),
};

const unsupported = () => Promise.reject({ code: "unsupported", message: "ブラウザプレビューでは利用できません" });
export const unavailableCalendar: CalendarProvider = {
  kind: "unavailable",
  label: "Google カレンダー",
  status: async () => ({ clientConfigured: false, signedIn: false }),
  setClient: unsupported,
  signIn: unsupported,
  signOut: unsupported,
  list: unsupported,
  events: unsupported,
  open: async () => {},
};

// ---------- Discord ----------
export type RpcStatus = "disabled" | "connecting" | "notRunning" | "authorizing" | "connected" | "error";
export interface DiscordParticipant {
  id: string;
  name: string;
  avatarUrl: string | null;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
}
export interface DiscordVoiceChannel {
  id: string;
  name: string;
  guildId: string | null;
  guildName: string | null;
  participants: DiscordParticipant[];
}
export interface RpcState {
  status: RpcStatus;
  message: string | null;
  /** null = 状態不明 */
  selfMute: boolean | null;
  selfDeaf: boolean | null;
  inVoice: boolean | null;
  channel: DiscordVoiceChannel | null;
}
export interface DiscordStatus {
  /** null = 確認できない */
  running: boolean | null;
  rpcConfigured: boolean;
  rpc: RpcState;
}
export type DiscordRpcAction = "mute" | "deafen" | "disconnect" | "reconnect";
export interface DiscordBackend {
  readonly kind: "native" | "demo" | "unavailable";
  status(): Promise<DiscordStatus>;
  open(): Promise<void>;
  sendKeys(combo: string): Promise<void>;
  validateKeys(combo: string): Promise<void>;
  rpc(action: DiscordRpcAction, value?: boolean): Promise<void>;
  setClient(clientId: string, clientSecret: string): Promise<void>;
  subscribe(cb: (s: RpcState) => void): Promise<() => void>;
}

export const nativeDiscord: DiscordBackend = {
  kind: "native",
  status: () => invoke("discord_status"),
  open: () => invoke("discord_open"),
  sendKeys: (combo) => invoke("discord_send_keys", { combo }),
  validateKeys: (combo) => invoke("discord_validate_keys", { combo }),
  rpc: (action, value) => invoke("discord_rpc", { action, value: value ?? null }),
  setClient: (clientId, clientSecret) => invoke("discord_set_client", { clientId, clientSecret }),
  async subscribe(cb) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<RpcState>("discord://state", (e) => cb(e.payload));
  },
};

export const EMPTY_RPC: RpcState = { status: "disabled", message: null, selfMute: null, selfDeaf: null, inVoice: null, channel: null };

export const unavailableDiscord: DiscordBackend = {
  kind: "unavailable",
  status: async () => ({ running: null, rpcConfigured: false, rpc: EMPTY_RPC }),
  open: unsupported,
  sendKeys: unsupported,
  validateKeys: async () => {},
  rpc: unsupported,
  setClient: unsupported,
  subscribe: async () => () => {},
};

// ---------- ボタン操作・アプリ起動・動画ウィンドウ ----------
export interface LaunchTarget {
  id: string;
  name: string;
  path: string;
}

export const nativeActions = {
  openUrl: (url: string) => invoke<void>("action_open_url", { url }),
  sendKeys: (combo: string) => invoke<void>("action_send_keys", { combo }),
  validateKeys: (combo: string) => invoke<void>("action_validate_keys", { combo }),
  launcherList: () => invoke<LaunchTarget[]>("launcher_list"),
  launcherAdd: () => invoke<LaunchTarget | null>("launcher_add"),
  launcherRemove: (id: string) => invoke<void>("launcher_remove", { id }),
  launcherRun: (id: string) => invoke<void>("launcher_run", { id }),
  power: (op: "sleep" | "restart" | "shutdown" | "lock") => invoke<void>("power_action", { op }),
  videoOpenWindow: (url: string, title: string, alwaysOnTop: boolean) => invoke<void>("video_open_window", { url, title, alwaysOnTop }),
};

// ---------- 埋め込みブラウザ（子 Webview） ----------
export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface BrowserEvent {
  id: string;
  url: string | null;
  title: string | null;
  loading: boolean | null;
}
export const nativeBrowser = {
  open: (id: string, url: string, bounds: BrowserBounds, visible: boolean) => invoke<void>("browser_open", { id, url, bounds, visible }),
  setBounds: (id: string, bounds: BrowserBounds, visible: boolean) => invoke<void>("browser_set_bounds", { id, bounds, visible }),
  command: (id: string, command: "back" | "forward" | "reload" | "navigate" | "focus", url?: string) => invoke<void>("browser_command", { id, command, url: url ?? null }),
  close: (id: string) => invoke<void>("browser_close", { id }),
  setZoom: (id: string, zoom: number) => invoke<void>("browser_set_zoom", { id, zoom }),
  async subscribe(cb: (e: BrowserEvent) => void) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<BrowserEvent>("browser://event", (e) => cb(e.payload));
  },
};
