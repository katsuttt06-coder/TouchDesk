import { DEFAULT_CALENDAR_SETTINGS, DEFAULT_DISCORD_SETTINGS, DEFAULT_SENSOR_SETTINGS, DEFAULT_THEME_SETTINGS, type GridSettings, type Settings, type WidgetInstance } from "../lib/schema";
import { newId } from "../lib/id";

/** 画面比率からグリッドの列・行数を決める（横長 2560x720 / 縦長 / 16:9 など） */
export function gridForViewport(width: number, height: number): GridSettings {
  const ratio = width / Math.max(1, height);
  if (ratio >= 2.6) return { cols: 16, rows: 4, gap: 10 }; // 2560x720, 1920x480 など超横長
  if (ratio >= 1.4) return { cols: 12, rows: 6, gap: 10 }; // 16:9, 16:10
  if (ratio >= 0.9) return { cols: 8, rows: 8, gap: 10 }; // 正方形に近い
  return { cols: 6, rows: 12, gap: 10 }; // 縦長
}

function w(type: string, x: number, y: number, wd: number, h: number, settings: Record<string, unknown> = {}): WidgetInstance {
  return { id: newId(), type, layout: { x, y, w: wd, h }, settings, appearance: {} };
}

function defaultWidgets(grid: GridSettings): WidgetInstance[] {
  if (grid.rows <= 4) {
    return [
      w("clock", 0, 0, 4, 2),
      w("audioPresets", 0, 2, 4, 2),
      w("audioOutput", 4, 0, 6, 4),
      w("audioInput", 10, 0, 6, 4),
    ];
  }
  if (grid.cols >= 12) {
    return [
      w("clock", 0, 0, 4, 2),
      w("audioPresets", 0, 2, 4, 4),
      w("audioOutput", 4, 0, 4, 6),
      w("audioInput", 8, 0, 4, 6),
    ];
  }
  return [
    w("clock", 0, 0, grid.cols, 2),
    w("audioOutput", 0, 2, grid.cols, 4),
    w("audioInput", 0, 6, grid.cols, 3),
    w("audioPresets", 0, 9, grid.cols, 3),
  ];
}

export function createDefaultSettings(width: number, height: number): Settings {
  const grid = gridForViewport(width, height);
  const pageId = newId("p");
  return {
    version: 1,
    dashboard: {
      pages: [{ id: pageId, name: "メイン", widgets: defaultWidgets(grid) }],
      activePageId: pageId,
      grid,
      background: { color: "#0b0c0f" },
    },
    audio: {
      switchTarget: "both",
      devices: {},
      presets: [],
    },
    display: { fullscreen: false, alwaysOnTop: false, noActivate: true },
    sensors: { ...DEFAULT_SENSOR_SETTINGS },
    calendar: { ...DEFAULT_CALENDAR_SETTINGS, calendars: [] },
    discord: { keys: { ...DEFAULT_DISCORD_SETTINGS.keys } },
    theme: { ...DEFAULT_THEME_SETTINGS },
  };
}
