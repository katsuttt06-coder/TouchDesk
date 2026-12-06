import { describe, expect, it } from "vitest";
import { appendHistory, extractSeries, formatBytes, seriesKey } from "../store/sensors";
import { SettingsSchema } from "../lib/schema";
import { createDefaultSettings } from "../store/defaults";
import type { SensorSample } from "../lib/native";

const sample = (cpu: number | null, gpuUsage: number | null = 10): SensorSample => ({
  ts: Date.now(),
  cpu: { name: "x", usage: cpu, clockMhz: null, temperatureC: null, temperatureSource: null },
  memory: { totalBytes: 100, usedBytes: 50, availableBytes: 50, usage: 50 },
  gpus: [{ id: "g1", name: "G", vendor: "nvidia", usage: gpuUsage, temperatureC: null, temperatureSource: null, clockMhz: null, vramUsedBytes: 25, vramTotalBytes: 100 }],
  lhmStatus: null,
});

describe("sensor history", () => {
  it("extracts series and keeps null for unavailable values", () => {
    const s = extractSeries(sample(null));
    expect(s[seriesKey.cpu]).toBeNull();
    expect(s[seriesKey.mem]).toBe(50);
    expect(s[seriesKey.vram("g1")]).toBe(25);
  });
  it("caps the history length", () => {
    let h = { ts: [] as number[], series: {} as Record<string, (number | null)[]> };
    for (let i = 0; i < 10; i++) h = appendHistory(h, sample(i), 4);
    expect(h.ts).toHaveLength(4);
    expect(h.series[seriesKey.cpu]).toEqual([6, 7, 8, 9]);
  });
  it("pads a GPU that appears later so series stay aligned", () => {
    let h = appendHistory({ ts: [], series: {} }, { ...sample(1), gpus: [] }, 10);
    h = appendHistory(h, sample(2), 10);
    expect(h.series[seriesKey.gpu("g1")]).toEqual([null, 10]);
  });
  it("formats bytes", () => {
    expect(formatBytes(null)).toBe("取得不可");
    expect(formatBytes(16 * 1024 ** 3)).toBe("16.0 GB");
  });
});

describe("settings migration", () => {
  it("adds default sensor settings to Phase 1 settings files", () => {
    const old = createDefaultSettings(1920, 1080) as Record<string, unknown>;
    delete old.sensors;
    const r = SettingsSchema.safeParse(old);
    expect(r.success).toBe(true);
    expect(r.success && r.data.sensors.intervalMs).toBe(1000);
  });
});
