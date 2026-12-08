// 永続化される設定（ダッシュボード・オーディオ・表示）
import { create } from "zustand";
import {
  LayoutExportSchema,
  SettingsSchema,
  type Appearance,
  type DeviceMeta,
  type GridSettings,
  type Preset,
  type Settings,
  type SwitchTarget,
  type WidgetInstance,
} from "../lib/schema";
import { createDefaultSettings } from "./defaults";
import { clampToGrid, findFreeSpot } from "../lib/layout";
import { newId } from "../lib/id";
import { errorMessage, native } from "../lib/native";
import { getWidgetDef } from "../widgets/registry";
import { toast } from "./ui";

const LOCAL_KEY = "touchdesk.settings.v1";

interface SettingsState {
  loaded: boolean;
  settings: Settings;
  load(): Promise<void>;
  // ダッシュボード
  activePage(): Settings["dashboard"]["pages"][number];
  setActivePage(id: string): void;
  addPage(): void;
  removePage(id: string): void;
  renamePage(id: string, name: string): void;
  addWidget(type: string): string | null;
  removeWidget(id: string): void;
  duplicateWidget(id: string): string | null;
  updateWidget(id: string, patch: Partial<Pick<WidgetInstance, "title" | "settings">>): void;
  updateAppearance(id: string, patch: Partial<Appearance>): void;
  applyLayouts(layouts: { i: string; x: number; y: number; w: number; h: number }[]): void;
  setGrid(grid: GridSettings): void;
  setBackground(color: string): void;
  exportLayout(): Promise<void>;
  importLayout(): Promise<void>;
  // オーディオ
  setSwitchTarget(t: SwitchTarget): void;
  updateDeviceMeta(id: string, patch: Partial<DeviceMeta>): void;
  moveDevice(id: string, orderedIds: string[], dir: -1 | 1): void;
  savePreset(p: Preset): void;
  removePreset(id: string): void;
  duplicatePreset(id: string): void;
  // 表示
  updateDisplay(patch: Partial<Settings["display"]>): void;
  // モニタリング
  updateSensors(patch: Partial<Settings["sensors"]>): void;
  // カレンダー / Discord
  updateCalendar(patch: Partial<Settings["calendar"]>): void;
  updateDiscordKeys(patch: Partial<Settings["discord"]["keys"]>): void;
  // デザイン
  updateTheme(patch: Partial<Settings["theme"]>): void;
}

function mutatePage(s: Settings, fn: (widgets: WidgetInstance[]) => WidgetInstance[]): Settings {
  return {
    ...s,
    dashboard: {
      ...s.dashboard,
      pages: s.dashboard.pages.map((p) => (p.id === s.dashboard.activePageId ? { ...p, widgets: fn(p.widgets) } : p)),
    },
  };
}

export const useSettings = create<SettingsState>((set, get) => {
  const update = (fn: (s: Settings) => Settings) => set((st) => ({ settings: fn(st.settings) }));

  return {
    loaded: false,
    settings: createDefaultSettings(window.innerWidth, window.innerHeight),

    async load() {
      let raw: string | null = null;
      try {
        if (native.available()) {
          const r = await native.settingsLoad();
          raw = r.json;
          if (r.recoveredFromCorrupt) {
            toast({ kind: "warning", title: "設定ファイルが破損していたため初期設定で起動しました", lines: [`退避先: ${r.recoveredFromCorrupt}`] });
          }
        } else {
          raw = localStorage.getItem(LOCAL_KEY);
        }
      } catch (e) {
        toast({ kind: "error", title: "設定の読み込みに失敗しました", lines: [errorMessage(e)] });
      }
      if (raw) {
        try {
          const parsed = SettingsSchema.safeParse(JSON.parse(raw));
          if (parsed.success) {
            set({ settings: parsed.data, loaded: true });
            return;
          }
          toast({ kind: "warning", title: "設定の形式が不正なため初期設定を使用します", lines: [parsed.error.issues[0]?.message ?? ""] });
        } catch {
          toast({ kind: "warning", title: "設定を解析できないため初期設定を使用します" });
        }
      }
      // 初回起動（または破損からの復旧）時も既定値を書き出しておく
      set({ loaded: true });
      await persistNow();
    },

    activePage() {
      const d = get().settings.dashboard;
      return d.pages.find((p) => p.id === d.activePageId) ?? d.pages[0];
    },
    setActivePage: (id) => update((s) => ({ ...s, dashboard: { ...s.dashboard, activePageId: id } })),
    addPage() {
      const id = newId("p");
      update((s) => {
        if (s.dashboard.pages.length >= 20) return s;
        const name = `ページ ${s.dashboard.pages.length + 1}`;
        return { ...s, dashboard: { ...s.dashboard, pages: [...s.dashboard.pages, { id, name, widgets: [] }], activePageId: id } };
      });
    },
    removePage(id) {
      update((s) => {
        if (s.dashboard.pages.length <= 1) return s;
        const pages = s.dashboard.pages.filter((p) => p.id !== id);
        const activePageId = s.dashboard.activePageId === id ? pages[0].id : s.dashboard.activePageId;
        return { ...s, dashboard: { ...s.dashboard, pages, activePageId } };
      });
    },
    renamePage: (id, name) =>
      update((s) => ({
        ...s,
        dashboard: { ...s.dashboard, pages: s.dashboard.pages.map((p) => (p.id === id ? { ...p, name: name.slice(0, 40) } : p)) },
      })),

    addWidget(type) {
      const def = getWidgetDef(type);
      if (!def) return null;
      const s = get().settings;
      const spot = findFreeSpot(get().activePage().widgets, s.dashboard.grid, def.defaultSize.w, def.defaultSize.h)
        ?? findFreeSpot(get().activePage().widgets, s.dashboard.grid, def.minSize.w, def.minSize.h);
      if (!spot) {
        toast({ kind: "warning", title: "空きスペースがありません", lines: ["既存のウィジェットを縮小するか、新しいページに追加してください。"] });
        return null;
      }
      const id = newId();
      update((st) => mutatePage(st, (ws) => [...ws, { id, type, layout: spot, settings: structuredClone(def.defaultSettings) as Record<string, unknown>, appearance: {} }]));
      return id;
    },
    removeWidget: (id) => update((s) => mutatePage(s, (ws) => ws.filter((w) => w.id !== id))),
    duplicateWidget(id) {
      const src = get().activePage().widgets.find((w) => w.id === id);
      if (!src) return null;
      const spot = findFreeSpot(get().activePage().widgets, get().settings.dashboard.grid, src.layout.w, src.layout.h);
      if (!spot) {
        toast({ kind: "warning", title: "複製する空きスペースがありません" });
        return null;
      }
      const nid = newId();
      update((s) => mutatePage(s, (ws) => [...ws, { ...structuredClone(src), id: nid, layout: spot }]));
      return nid;
    },
    updateWidget: (id, patch) => update((s) => mutatePage(s, (ws) => ws.map((w) => (w.id === id ? { ...w, ...patch } : w)))),
    updateAppearance: (id, patch) =>
      update((s) => mutatePage(s, (ws) => ws.map((w) => (w.id === id ? { ...w, appearance: { ...w.appearance, ...patch } } : w)))),
    applyLayouts(layouts) {
      update((s) =>
        mutatePage(s, (ws) =>
          ws.map((w) => {
            const l = layouts.find((x) => x.i === w.id);
            return l ? { ...w, layout: { x: l.x, y: l.y, w: l.w, h: l.h } } : w;
          }),
        ),
      );
    },
    setGrid(grid) {
      update((s) => ({
        ...s,
        dashboard: {
          ...s.dashboard,
          grid,
          pages: s.dashboard.pages.map((p) => ({
            ...p,
            widgets: p.widgets.map((w) => ({ ...w, layout: clampToGrid(w.layout, grid, getWidgetDef(w.type)?.minSize ?? { w: 1, h: 1 }) })),
          })),
        },
      }));
    },
    setBackground: (color) => update((s) => ({ ...s, dashboard: { ...s.dashboard, background: { color } } })),

    async exportLayout() {
      const data = { kind: "touchdesk-layout", version: 1, dashboard: get().settings.dashboard };
      const json = JSON.stringify(data, null, 2);
      try {
        if (native.available()) {
          if (await native.layoutExport(json)) toast({ kind: "success", title: "レイアウトをエクスポートしました" });
        } else {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
          a.download = "touchdesk-layout.json";
          a.click();
          URL.revokeObjectURL(a.href);
        }
      } catch (e) {
        toast({ kind: "error", title: "エクスポートに失敗しました", lines: [errorMessage(e)] });
      }
    },
    async importLayout() {
      try {
        let text: string | null = null;
        if (native.available()) {
          text = await native.layoutImport();
        } else {
          text = await new Promise<string | null>((resolve) => {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "application/json,.json";
            input.onchange = async () => resolve(input.files?.[0] ? await input.files[0].text() : null);
            input.click();
          });
        }
        if (!text) return;
        const parsed = LayoutExportSchema.safeParse(JSON.parse(text));
        if (!parsed.success) {
          toast({ kind: "error", title: "TouchDesk のレイアウトファイルではありません", lines: [parsed.error.issues[0]?.message ?? ""] });
          return;
        }
        const unknownTypes = new Set<string>();
        for (const p of parsed.data.dashboard.pages) for (const w of p.widgets) if (!getWidgetDef(w.type)) unknownTypes.add(w.type);
        update((s) => ({ ...s, dashboard: parsed.data.dashboard }));
        toast({
          kind: unknownTypes.size ? "warning" : "success",
          title: "レイアウトをインポートしました",
          lines: unknownTypes.size ? [`未対応のウィジェット: ${[...unknownTypes].join(", ")}`] : undefined,
        });
      } catch (e) {
        toast({ kind: "error", title: "インポートに失敗しました", lines: [errorMessage(e)] });
      }
    },

    setSwitchTarget: (t) => update((s) => ({ ...s, audio: { ...s.audio, switchTarget: t } })),
    updateDeviceMeta: (id, patch) =>
      update((s) => ({ ...s, audio: { ...s.audio, devices: { ...s.audio.devices, [id]: { ...s.audio.devices[id], ...patch } } } })),
    moveDevice(id, orderedIds, dir) {
      const idx = orderedIds.indexOf(id);
      const j = idx + dir;
      if (idx < 0 || j < 0 || j >= orderedIds.length) return;
      const ids = [...orderedIds];
      [ids[idx], ids[j]] = [ids[j], ids[idx]];
      update((s) => {
        const devices = { ...s.audio.devices };
        ids.forEach((d, i) => (devices[d] = { ...devices[d], order: i }));
        return { ...s, audio: { ...s.audio, devices } };
      });
    },
    savePreset: (p) =>
      update((s) => {
        const exists = s.audio.presets.some((x) => x.id === p.id);
        return { ...s, audio: { ...s.audio, presets: exists ? s.audio.presets.map((x) => (x.id === p.id ? p : x)) : [...s.audio.presets, p] } };
      }),
    removePreset: (id) => update((s) => ({ ...s, audio: { ...s.audio, presets: s.audio.presets.filter((p) => p.id !== id) } })),
    duplicatePreset: (id) =>
      update((s) => {
        const src = s.audio.presets.find((p) => p.id === id);
        if (!src) return s;
        return { ...s, audio: { ...s.audio, presets: [...s.audio.presets, { ...structuredClone(src), id: newId("ps"), name: `${src.name} のコピー`.slice(0, 40) }] } };
      }),

    updateDisplay: (patch) => update((s) => ({ ...s, display: { ...s.display, ...patch } })),
    updateSensors: (patch) => update((s) => ({ ...s, sensors: { ...s.sensors, ...patch } })),
    updateCalendar: (patch) => update((s) => ({ ...s, calendar: { ...s.calendar, ...patch } })),
    updateDiscordKeys: (patch) => update((s) => ({ ...s, discord: { ...s.discord, keys: { ...s.discord.keys, ...patch } } })),
    updateTheme: (patch) => update((s) => ({ ...s, theme: { ...s.theme, ...patch } })),
  };
});

async function persistNow(): Promise<void> {
  const json = JSON.stringify(useSettings.getState().settings);
  try {
    if (native.available()) await native.settingsSave(json);
    else localStorage.setItem(LOCAL_KEY, json);
  } catch (e) {
    toast({ kind: "error", title: "設定の保存に失敗しました", lines: [errorMessage(e)] });
  }
}

// 変更を 500ms まとめて保存（アトミック書き込みは Rust 側）
let saveTimer: number | undefined;
useSettings.subscribe((st, prev) => {
  if (!st.loaded || st.settings === prev.settings) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void persistNow(), 500);
});
