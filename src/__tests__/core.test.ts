import { describe, expect, it, beforeEach } from "vitest";
import { clampToGrid, findFreeSpot, overlaps } from "../lib/layout";
import { createDefaultSettings, gridForViewport } from "../store/defaults";
import { SettingsSchema, LayoutExportSchema } from "../lib/schema";
import { describeSetDefault, sortDevices, useAudio } from "../store/audio";
import { useUi } from "../store/ui";
import { createDemoAudio } from "../lib/demo";
import { getWidgetDef, listWidgetDefs, resolveSettings } from "../widgets/registry";

describe("layout", () => {
  it("detects overlap", () => {
    expect(overlaps({ x: 0, y: 0, w: 2, h: 2 }, { x: 1, y: 1, w: 2, h: 2 })).toBe(true);
    expect(overlaps({ x: 0, y: 0, w: 2, h: 2 }, { x: 2, y: 0, w: 2, h: 2 })).toBe(false);
  });
  it("finds a free spot or null", () => {
    const grid = { cols: 4, rows: 2, gap: 0 };
    expect(findFreeSpot([{ layout: { x: 0, y: 0, w: 2, h: 2 } }], grid, 2, 2)).toEqual({ x: 2, y: 0, w: 2, h: 2 });
    expect(findFreeSpot([{ layout: { x: 0, y: 0, w: 4, h: 2 } }], grid, 1, 1)).toBeNull();
  });
  it("clamps into a smaller grid", () => {
    expect(clampToGrid({ x: 10, y: 5, w: 4, h: 3 }, { cols: 8, rows: 4, gap: 0 }, { w: 1, h: 1 })).toEqual({ x: 4, y: 1, w: 4, h: 3 });
  });
});

describe("default settings", () => {
  it.each([
    [2560, 720],
    [1920, 480],
    [1920, 1080],
    [1280, 800],
    [720, 1280],
  ])("are valid and fit the grid for %ix%i", (w, h) => {
    const s = createDefaultSettings(w, h);
    expect(SettingsSchema.safeParse(s).success).toBe(true);
    const g = gridForViewport(w, h);
    for (const wd of s.dashboard.pages[0].widgets) {
      expect(wd.layout.x + wd.layout.w).toBeLessThanOrEqual(g.cols);
      expect(wd.layout.y + wd.layout.h).toBeLessThanOrEqual(g.rows);
      expect(getWidgetDef(wd.type)).toBeDefined();
    }
    const ws = s.dashboard.pages[0].widgets;
    for (let i = 0; i < ws.length; i++) for (let j = i + 1; j < ws.length; j++) expect(overlaps(ws[i].layout, ws[j].layout)).toBe(false);
  });
  it("rejects a malformed import", () => {
    expect(LayoutExportSchema.safeParse({ kind: "touchdesk-layout", version: 1, dashboard: { pages: [] } }).success).toBe(false);
  });
});

describe("widget registry", () => {
  it("default settings satisfy each schema", () => {
    for (const d of listWidgetDefs()) expect(d.settingsSchema.safeParse(d.defaultSettings).success).toBe(true);
  });
  it("falls back to defaults for invalid stored settings", () => {
    const d = getWidgetDef("clock")!;
    expect(resolveSettings(d, { showSeconds: "yes" })).toEqual(d.defaultSettings);
  });
});

describe("audio results", () => {
  it("reports partial success", () => {
    const r = describeSetDefault({ console: { ok: true, message: null }, communications: { ok: false, message: "拒否" } });
    expect(r.ok).toBe(false);
    expect(r.partial).toBe(true);
    expect(r.lines).toHaveLength(2);
  });
  it("sorts favorites first, then order", () => {
    const base = { flow: "render" as const, isDefault: false, isDefaultCommunications: false, volume: 1, muted: false };
    const ds = [{ ...base, id: "a", name: "A" }, { ...base, id: "b", name: "B" }, { ...base, id: "c", name: "C" }];
    expect(sortDevices(ds, { c: { favorite: true }, b: { order: 0 }, a: { order: 1 } }).map((d) => d.id)).toEqual(["c", "b", "a"]);
  });
});

describe("preset application (demo backend)", () => {
  beforeEach(() => {
    useAudio.setState({ backend: createDemoAudio(), devices: [], error: null });
    useUi.setState({ toasts: [] });
  });

  it("never switches to an unrelated device when the target is missing", async () => {
    await useAudio.getState().refresh();
    const before = useAudio.getState().devices.find((d) => d.flow === "render" && d.isDefault)!.id;
    await useAudio.getState().applyPreset({ id: "p", name: "ゲーム", icon: "gamepad", accent: "#38bdf8", output: { id: "{missing}", name: "外したヘッドセット" }, outputVolume: 0.7 });
    const after = useAudio.getState().devices.find((d) => d.flow === "render" && d.isDefault)!.id;
    expect(after).toBe(before);
    const t = useUi.getState().toasts.at(-1)!;
    expect(t.kind).toBe("warning"); // 音量は成功・デバイスは失敗 → 一部のみ
    expect(t.lines?.some((l) => l.startsWith("✗ 出力デバイス"))).toBe(true);
  });

  it("applies all steps and reports success", async () => {
    await useAudio.getState().refresh();
    await useAudio.getState().applyPreset({
      id: "p", name: "ゲーム", icon: "gamepad", accent: "#38bdf8",
      output: { id: "{0.0.0.00000000}.{demo-hs}", name: "HS" }, outputVolume: 0.7, inputMuted: false,
    });
    const out = useAudio.getState().devices.find((d) => d.flow === "render" && d.isDefault)!;
    expect(out.id).toBe("{0.0.0.00000000}.{demo-hs}");
    expect(out.volume).toBeCloseTo(0.7);
    expect(useUi.getState().toasts.at(-1)!.kind).toBe("success");
  });
});
