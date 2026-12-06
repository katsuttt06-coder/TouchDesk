import { Cpu, Gpu, MemoryStick } from "lucide-react";
import { z } from "zod";
import { defineWidget, type WidgetSettingsProps } from "../types";
import { Button, Toggle, cx } from "../../components/ui";
import { formatBytes, seriesKey, useSensors } from "../../store/sensors";
import { DISPLAY_MODES, DisplayModeSchema, MetricView } from "./MetricView";
import type { GpuSample } from "../../lib/native";

const base = z.object({ display: DisplayModeSchema, showDetails: z.boolean() });
type BaseS = z.infer<typeof base>;
const gpuSchema = base.extend({ gpuId: z.string().max(64), metric: z.enum(["usage", "vram"]) });
type GpuS = z.infer<typeof gpuSchema>;

const temp = (t: number | null, src: string | null) => (t === null ? null : `${t.toFixed(0)}℃${src ? `（${src}）` : ""}`);
const mhz = (v: number | null) => (v === null ? null : v >= 1000 ? `${(v / 1000).toFixed(2)} GHz` : `${Math.round(v)} MHz`);

function NoData({ label }: { label: string }) {
  const kind = useSensors((s) => s.backend.kind);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 p-3 text-center">
      <span className="text-sm text-zinc-400">{label}</span>
      <span className="text-xs text-zinc-600">{kind === "unavailable" ? "ブラウザプレビューでは取得できません" : "データ取得中…"}</span>
    </div>
  );
}

function ModePicker<S extends BaseS>({ settings, onChange }: WidgetSettingsProps<S>) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-1">
        {DISPLAY_MODES.map(([m, l]) => (
          <Button key={m} active={settings.display === m} onClick={() => onChange({ ...settings, display: m })}>{l}</Button>
        ))}
      </div>
      <Toggle label="詳細（温度・クロック・容量など）を表示" checked={settings.showDetails} onChange={(v) => onChange({ ...settings, showDetails: v })} />
    </div>
  );
}

export const cpuWidget = defineWidget<BaseS>({
  type: "cpu",
  displayName: "CPU",
  description: "CPU 使用率・温度・クロック・名称・グラフ",
  icon: Cpu,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 1 },
  settingsSchema: base,
  defaultSettings: { display: "line", showDetails: true },
  dataSources: ["sensors"],
  Component({ settings }) {
    const cpu = useSensors((s) => s.latest?.cpu);
    const hist = useSensors((s) => s.history.series[seriesKey.cpu]) ?? [];
    if (!cpu) return <NoData label="CPU" />;
    return (
      <MetricView
        mode={settings.display}
        icon={Cpu}
        title="CPU"
        subtitle={cpu.name}
        value={cpu.usage}
        history={hist}
        showDetails={settings.showDetails}
        details={[
          { label: "温度", value: temp(cpu.temperatureC, cpu.temperatureSource) },
          { label: "クロック", value: mhz(cpu.clockMhz) },
        ]}
      />
    );
  },
  SettingsComponent: ModePicker,
});

export const memoryWidget = defineWidget<BaseS>({
  type: "memory",
  displayName: "メモリ",
  description: "メモリ使用率・使用量・空き容量・グラフ",
  icon: MemoryStick,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 1 },
  settingsSchema: base,
  defaultSettings: { display: "bar", showDetails: true },
  dataSources: ["sensors"],
  Component({ settings }) {
    const m = useSensors((s) => s.latest?.memory);
    const hist = useSensors((s) => s.history.series[seriesKey.mem]) ?? [];
    if (!m) return <NoData label="メモリ" />;
    return (
      <MetricView
        mode={settings.display}
        icon={MemoryStick}
        title="メモリ"
        value={m.usage}
        history={hist}
        showDetails={settings.showDetails}
        details={[
          { label: "使用中", value: m.usedBytes === null ? null : formatBytes(m.usedBytes) },
          { label: "空き", value: m.availableBytes === null ? null : formatBytes(m.availableBytes) },
          { label: "合計", value: m.totalBytes === null ? null : formatBytes(m.totalBytes) },
        ]}
      />
    );
  },
  SettingsComponent: ModePicker,
});

function pickGpu(gpus: GpuSample[] | undefined, id: string): GpuSample | undefined {
  if (!gpus?.length) return undefined;
  if (id) return gpus.find((g) => g.id === id);
  // 未指定時は VRAM が最も大きい GPU（通常は外部 GPU）
  return [...gpus].sort((a, b) => (b.vramTotalBytes ?? 0) - (a.vramTotalBytes ?? 0))[0];
}

export const gpuWidget = defineWidget<GpuS>({
  type: "gpu",
  displayName: "GPU",
  description: "GPU 使用率・温度・クロック・VRAM（NVIDIA / AMD / Intel、複数 GPU 対応）",
  icon: Gpu,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 1 },
  settingsSchema: gpuSchema,
  defaultSettings: { display: "line", showDetails: true, gpuId: "", metric: "usage" },
  dataSources: ["sensors"],
  Component({ settings }) {
    const gpus = useSensors((s) => s.latest?.gpus);
    const g = pickGpu(gpus, settings.gpuId);
    const key = g ? (settings.metric === "vram" ? seriesKey.vram(g.id) : seriesKey.gpu(g.id)) : "";
    const hist = useSensors((s) => s.history.series[key]) ?? [];
    if (!gpus) return <NoData label="GPU" />;
    if (!g) return <NoData label={settings.gpuId ? "選択した GPU が見つかりません" : "GPU が見つかりません"} />;
    const vramPct = g.vramUsedBytes !== null && g.vramTotalBytes ? (g.vramUsedBytes / g.vramTotalBytes) * 100 : null;
    return (
      <MetricView
        mode={settings.display}
        icon={Gpu}
        title={settings.metric === "vram" ? "VRAM" : "GPU"}
        subtitle={g.name}
        value={settings.metric === "vram" ? vramPct : g.usage}
        history={hist}
        showDetails={settings.showDetails}
        details={[
          { label: "温度", value: temp(g.temperatureC, g.temperatureSource) },
          { label: "クロック", value: mhz(g.clockMhz) },
          {
            label: "VRAM",
            value: g.vramUsedBytes === null ? null : `${formatBytes(g.vramUsedBytes)} / ${formatBytes(g.vramTotalBytes)}${vramPct === null ? "" : `（${Math.round(vramPct)}%）`}`,
          },
        ]}
      />
    );
  },
  SettingsComponent(props) {
    const { settings, onChange } = props;
    const gpus = useSensors((s) => s.latest?.gpus) ?? [];
    return (
      <div className="space-y-3">
        <div className="space-y-1">
          <span className="text-xs text-zinc-400">表示する GPU</span>
          <button type="button" onClick={() => onChange({ ...settings, gpuId: "" })} className={cx("flex min-h-11 w-full items-center rounded-xl border px-3 text-left text-sm", !settings.gpuId ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-white/10")}>自動（VRAM が最大の GPU）</button>
          {gpus.map((g) => (
            <button key={g.id} type="button" onClick={() => onChange({ ...settings, gpuId: g.id })} className={cx("flex min-h-11 w-full items-center rounded-xl border px-3 text-left text-sm", settings.gpuId === g.id ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-white/10")}>{g.name}</button>
          ))}
        </div>
        <div className="flex gap-1">
          <Button className="flex-1" active={settings.metric === "usage"} onClick={() => onChange({ ...settings, metric: "usage" })}>使用率</Button>
          <Button className="flex-1" active={settings.metric === "vram"} onClick={() => onChange({ ...settings, metric: "vram" })}>VRAM 使用率</Button>
        </div>
        <ModePicker {...props} />
      </div>
    );
  },
});
