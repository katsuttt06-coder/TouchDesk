// 設定ファイル（settings.json）のスキーマ。読み込み・インポート時に必ず検証する。
import { z } from "zod";

const id = z.string().min(1).max(64);
const color = z.string().max(32).regex(/^(#[0-9a-fA-F]{3,8}|transparent)$/, "色の形式が不正です");
const deviceId = z.string().min(1).max(512);

export const AppearanceSchema = z.object({
  bg: color.optional(),
  fg: color.optional(),
  accent: color.optional(),
  opacity: z.number().min(0.1).max(1).optional(),
  radius: z.number().min(0).max(48).optional(),
  fontScale: z.number().min(0.6).max(2).optional(),
  border: z.boolean().optional(),
  icon: z.string().max(40).optional(),
});

export const WidgetInstanceSchema = z.object({
  id,
  type: z.string().min(1).max(64),
  title: z.string().max(80).optional(),
  layout: z.object({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    w: z.number().int().min(1),
    h: z.number().int().min(1),
  }),
  settings: z.record(z.string(), z.unknown()),
  appearance: AppearanceSchema,
});

export const PageSchema = z.object({
  id,
  name: z.string().max(40),
  widgets: z.array(WidgetInstanceSchema).max(100),
});

export const GridSchema = z.object({
  cols: z.number().int().min(2).max(48),
  rows: z.number().int().min(2).max(24),
  gap: z.number().int().min(0).max(32),
});

export const DashboardSchema = z.object({
  pages: z.array(PageSchema).min(1).max(20),
  activePageId: id,
  grid: GridSchema,
  background: z.object({ color }),
});

export const DeviceMetaSchema = z.object({
  alias: z.string().max(60).optional(),
  icon: z.string().max(40).optional(),
  favorite: z.boolean().optional(),
  order: z.number().int().optional(),
  hidden: z.boolean().optional(),
});

const DeviceRef = z.object({ id: deviceId, name: z.string().max(200) });

export const PresetSchema = z.object({
  id,
  name: z.string().min(1).max(40),
  icon: z.string().max(40),
  accent: color,
  output: DeviceRef.optional(),
  input: DeviceRef.optional(),
  commOutput: DeviceRef.optional(),
  commInput: DeviceRef.optional(),
  outputVolume: z.number().min(0).max(1).optional(),
  inputVolume: z.number().min(0).max(1).optional(),
  outputMuted: z.boolean().optional(),
  inputMuted: z.boolean().optional(),
});

export const SwitchTargetSchema = z.enum(["console", "communications", "both"]);

export const AudioSettingsSchema = z.object({
  switchTarget: SwitchTargetSchema,
  devices: z.record(deviceId, DeviceMetaSchema),
  presets: z.array(PresetSchema).max(50),
});

export const DisplaySettingsSchema = z.object({
  monitorName: z.string().max(256).optional(),
  fullscreen: z.boolean(),
  alwaysOnTop: z.boolean(),
  noActivate: z.boolean(),
});

export const SensorSettingsSchema = z.object({
  /** 更新間隔（ms） */
  intervalMs: z.number().int().min(250).max(60_000),
  /** グラフ履歴の保持時間（秒） */
  historySec: z.number().int().min(10).max(3600),
  /** LibreHardwareMonitor の Web サーバーのポート（127.0.0.1 固定）。未設定で無効 */
  lhmPort: z.number().int().min(1).max(65535).optional(),
});

export const DEFAULT_SENSOR_SETTINGS = { intervalMs: 1000, historySec: 60 };

export const CalendarRefSchema = z.object({
  id: z.string().min(1).max(256),
  name: z.string().max(200),
  color: z.string().max(16),
  primary: z.boolean(),
});

export const CalendarSettingsSchema = z.object({
  /** 表示するカレンダー（最大 30） */
  calendars: z.array(CalendarRefSchema).max(30),
  /** 自動更新間隔（分） */
  refreshMin: z.number().int().min(5).max(240),
});

export const DEFAULT_CALENDAR_SETTINGS = { calendars: [], refreshMin: 15 };

const combo = z.string().max(40).optional();
export const DiscordSettingsSchema = z.object({
  /** Discord 側で設定したグローバルキーバインド（例: Ctrl+Shift+M） */
  keys: z.object({ mute: combo, deafen: combo, disconnect: combo }),
});

export const DEFAULT_DISCORD_SETTINGS = { keys: {} };

/** デザインテーマ。classic = 従来の黒基調、liquidGlass = すりガラス風 */
export const ThemeIdSchema = z.enum(["classic", "liquidGlass"]);
/**
 * リキッドガラスの背景。aurora などはアプリ内のグラデーション、
 * solid はダッシュボードの背景色、desktopBlur / desktopAcrylic は Windows のウィンドウ効果でデスクトップを透かす
 */
export const WallpaperSchema = z.enum(["aurora", "sunset", "ocean", "graphite", "solid", "desktopBlur", "desktopAcrylic"]);
export const ThemeSettingsSchema = z.object({
  id: ThemeIdSchema,
  wallpaper: WallpaperSchema,
  /** ガラスの濃さ（0 = 透明に近い、1 = 不透明に近い） */
  tint: z.number().min(0).max(1),
  /** ぼかしの強さ（px） */
  blur: z.number().int().min(0).max(60),
});

export const DEFAULT_THEME_SETTINGS = { id: "classic", wallpaper: "aurora", tint: 0.35, blur: 24 } as const;

export const SettingsSchema = z.object({
  version: z.literal(1),
  dashboard: DashboardSchema,
  audio: AudioSettingsSchema,
  display: DisplaySettingsSchema,
  sensors: SensorSettingsSchema.default(DEFAULT_SENSOR_SETTINGS),
  calendar: CalendarSettingsSchema.default(DEFAULT_CALENDAR_SETTINGS),
  discord: DiscordSettingsSchema.default(DEFAULT_DISCORD_SETTINGS),
  theme: ThemeSettingsSchema.default(DEFAULT_THEME_SETTINGS),
});

/** レイアウトのエクスポート形式（オーディオのデバイス ID などは含めない） */
export const LayoutExportSchema = z.object({
  kind: z.literal("touchdesk-layout"),
  version: z.literal(1),
  dashboard: DashboardSchema,
});

export type Appearance = z.infer<typeof AppearanceSchema>;
export type WidgetInstance = z.infer<typeof WidgetInstanceSchema>;
export type Page = z.infer<typeof PageSchema>;
export type GridSettings = z.infer<typeof GridSchema>;
export type Dashboard = z.infer<typeof DashboardSchema>;
export type DeviceMeta = z.infer<typeof DeviceMetaSchema>;
export type Preset = z.infer<typeof PresetSchema>;
export type SwitchTarget = z.infer<typeof SwitchTargetSchema>;
export type AudioSettings = z.infer<typeof AudioSettingsSchema>;
export type DisplaySettings = z.infer<typeof DisplaySettingsSchema>;
export type Settings = z.infer<typeof SettingsSchema>;
export type SensorSettings = z.infer<typeof SensorSettingsSchema>;
export type CalendarSettings = z.infer<typeof CalendarSettingsSchema>;
export type DiscordSettings = z.infer<typeof DiscordSettingsSchema>;
export type ThemeSettings = z.infer<typeof ThemeSettingsSchema>;
export type ThemeId = z.infer<typeof ThemeIdSchema>;
export type Wallpaper = z.infer<typeof WallpaperSchema>;
