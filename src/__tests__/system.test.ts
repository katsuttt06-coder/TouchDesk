import { describe, expect, it } from "vitest";
import { buildItems } from "../widgets/monitor/system";
import type { SensorSample } from "../lib/native";

const g = (id: string, name: string, vram: number) => ({ id, name, vendor: "x", usage: 10, temperatureC: null, temperatureSource: null, clockMhz: null, vramUsedBytes: vram / 2, vramTotalBytes: vram });
const s: SensorSample = {
  ts: 0,
  cpu: { name: "cpu", usage: 12, clockMhz: 4500, temperatureC: null, temperatureSource: null },
  memory: { totalBytes: 100, usedBytes: 40, availableBytes: 60, usage: 40 },
  gpus: [g("igpu", "AMD Radeon(TM) Graphics", 512), g("dgpu", "AMD Radeon RX 9070 XT", 16384)],
  lhmStatus: null,
};
const base = { layout: "rows" as const, cpu: true, gpu: true, vram: false, mem: true, gpuId: "", showGraph: true, showDetails: true };

describe("PC 使用率まとめ", () => {
  it("自動では VRAM が最大の GPU だけ", () => {
    expect(buildItems(s, base).map((i) => i.key)).toEqual(["cpu", "gpu:dgpu", "mem"]);
  });
  it("すべての GPU と VRAM", () => {
    const items = buildItems(s, { ...base, gpuId: "all", vram: true });
    expect(items.map((i) => i.key)).toEqual(["cpu", "gpu:dgpu", "vram:dgpu", "gpu:igpu", "vram:igpu", "mem"]);
    expect(items[2].value).toBe(50);
  });
  it("取得不可は null のまま", () => {
    const items = buildItems({ ...s, cpu: { ...s.cpu, usage: null } }, base);
    expect(items[0].value).toBeNull();
  });
});
