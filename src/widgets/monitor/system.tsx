// CPU・GPU・VRAM・メモリをまとめて表示するウィジェット
import { Activity, Cpu, Gpu, MemoryStick, type LucideIcon } from "lucide-react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, Toggle, cx } from "../../components/ui";
import { formatBytes, seriesKey, useSensors } from "../../store/sensors";
import { Bar, Gauge, Sparkline } from "./charts";
import { loadColor } from "./MetricView";
import type { SensorSample } from "../../lib/native";

const schema = z.object({
  layout: z.enum(["rows", "gauges"]),
  cpu: z.boolean(),
  gpu: z.boolean(),
  vram: z.boolean(),
  mem: z.boolean(),
  /** "" = 自動（VRAM 最大の GPU）、"all" = すべて、それ以外は GPU の ID */
  gpuId: z.string().max(64),
  showGraph: z.boolean(),
  showDetails: z.boolean(),
});
type S = z.infer<typeof schema>;

interface Item {
  key: string;
  icon: LucideIcon;
  label: string;
  value: number | null;
  series: string;
  detail: string | null;
}

const temp = (t: number | null) => (t === null ? null : `${t.toFixed(0)}℃`);
const mhz = (v: number | null) => (v === null ? null : v >= 1000 ? `${(v / 1000).toFixed(2)} GHz` : `${Math.round(v)} MHz`);
const join = (...xs: (string | null)[]) => xs.filter(Boolean).join(" ・ ") || null;

export function buildItems(s: SensorSample, st: S): Item[] {
  const items: Item[] = [];
  if (st.cpu) items.push({ key: "cpu", icon: Cpu, label: "CPU", value: s.cpu.usage, series: seriesKey.cpu, detail: join(temp(s.cpu.temperatureC), mhz(s.cpu.clockMhz)) });
  const sorted = [...s.gpus].sort((a, b) => (b.vramTotalBytes ?? 0) - (a.vramTotalBytes ?? 0));
  const gpus = st.gpuId === "all" ? sorted : st.gpuId ? sorted.filter((g) => g.id === st.gpuId) : sorted.slice(0, 1);
  const multi = gpus.length > 1;
  for (const g of gpus) {
    const short = multi ? ` ${g.name.replace(/^(NVIDIA|AMD|Intel\(R\)|Intel)\s+/i, "").slice(0, 18)}` : "";
    if (st.gpu) items.push({ key: `gpu:${g.id}`, icon: Gpu, label: `GPU${short}`, value: g.usage, series: seriesKey.gpu(g.id), detail: join(temp(g.temperatureC), mhz(g.clockMhz)) });
    if (st.vram) {
      const pct = g.vramUsedBytes !== null && g.vramTotalBytes ? (g.vramUsedBytes / g.vramTotalBytes) * 100 : null;
      items.push({ key: `vram:${g.id}`, icon: Gpu, label: `VRAM${short}`, value: pct, series: seriesKey.vram(g.id), detail: g.vramUsedBytes === null ? null : `${formatBytes(g.vramUsedBytes)} / ${formatBytes(g.vramTotalBytes)}` });
    }
  }
  if (st.mem)
    items.push({ key: "mem", icon: MemoryStick, label: "メモリ", value: s.memory.usage, series: seriesKey.mem, detail: s.memory.usedBytes === null ? null : `${formatBytes(s.memory.usedBytes)} / ${formatBytes(s.memory.totalBytes)}` });
  return items;
}

function Row({ item, showGraph, showDetails }: { item: Item; showGraph: boolean; showDetails: boolean }) {
  const hist = useSensors((s) => s.history.series[item.series]) ?? [];
  const color = loadColor(item.value);
  const Icon = item.icon;
  return (
    <div className="flex min-h-0 flex-1 items-center gap-2">
      <Icon size={18} className="shrink-0 text-zinc-400" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-xs font-semibold text-zinc-300">{item.label}</span>
          {showDetails && item.detail && <span className="truncate text-[10px] text-zinc-500">{item.detail}</span>}
        </div>
        <Bar value={item.value} color={color} />
      </div>
      {showGraph && <div className="hidden h-8 w-24 shrink-0 @[22rem]:block"><Sparkline values={hist} color={color} height="100%" /></div>}
      <span className="w-14 shrink-0 text-right text-lg font-semibold tabular-nums" style={{ color: item.value === null ? undefined : color }}>
        {item.value === null ? <span className="text-xs text-zinc-500">取得不可</span> : `${Math.round(item.value)}%`}
      </span>
    </div>
  );
}

export const systemWidget = defineWidget<S>({
  type: "system",
  displayName: "PC 使用率（まとめ）",
  description: "CPU・GPU・VRAM・メモリの使用率を 1 つにまとめて表示",
  icon: Activity,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 2 },
  settingsSchema: schema,
  defaultSettings: { layout: "rows", cpu: true, gpu: true, vram: false, mem: true, gpuId: "", showGraph: true, showDetails: true },
  dataSources: ["sensors"],
  Component({ settings }) {
    const latest = useSensors((s) => s.latest);
    const kind = useSensors((s) => s.backend.kind);
    if (!latest)
      return <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-400">{kind === "unavailable" ? "ブラウザプレビューでは取得できません" : "データ取得中…"}</div>;
    const items = buildItems(latest, settings);
    if (!items.length) return <div className="flex h-full items-center justify-center p-3 text-sm text-zinc-400">表示する項目を選んでください</div>;
    if (settings.layout === "gauges")
      return (
        <div className="grid h-full gap-1 p-2" style={{ gridTemplateColumns: `repeat(${Math.min(items.length, 4)}, minmax(0, 1fr))` }}>
          {items.map((it) => (
            <div key={it.key} className="flex min-h-0 flex-col items-center justify-center">
              <div className="min-h-0 w-full flex-1"><Gauge value={it.value} label={it.label} color={loadColor(it.value)} /></div>
              {settings.showDetails && it.detail && <span className="truncate text-center text-[10px] text-zinc-500">{it.detail}</span>}
            </div>
          ))}
        </div>
      );
    return (
      <div className="@container flex h-full flex-col justify-center gap-1 px-3 py-2">
        {items.map((it) => <Row key={it.key} item={it} showGraph={settings.showGraph} showDetails={settings.showDetails} />)}
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    const gpus = useSensors((s) => s.latest?.gpus) ?? [];
    const set = (p: Partial<S>) => onChange({ ...settings, ...p });
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-1">
          <Button active={settings.layout === "rows"} onClick={() => set({ layout: "rows" })}>バー（一覧）</Button>
          <Button active={settings.layout === "gauges"} onClick={() => set({ layout: "gauges" })}>円形ゲージ</Button>
        </div>
        <div>
          <span className="px-2 text-xs text-zinc-400">表示する項目</span>
          <Toggle label="CPU" checked={settings.cpu} onChange={(cpu) => set({ cpu })} />
          <Toggle label="GPU" checked={settings.gpu} onChange={(gpu) => set({ gpu })} />
          <Toggle label="VRAM" checked={settings.vram} onChange={(vram) => set({ vram })} />
          <Toggle label="メモリ" checked={settings.mem} onChange={(mem) => set({ mem })} />
        </div>
        {(settings.gpu || settings.vram) && (
          <div className="space-y-1">
            <span className="px-2 text-xs text-zinc-400">GPU</span>
            {[["", "自動（VRAM が最大の GPU）"], ["all", "すべての GPU"], ...gpus.map((g) => [g.id, g.name])].map(([id, name]) => (
              <button key={id} type="button" onClick={() => set({ gpuId: id })} className={cx("flex min-h-11 w-full items-center rounded-xl border px-3 text-left text-sm", settings.gpuId === id ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-white/10")}>{name}</button>
            ))}
          </div>
        )}
        <Toggle label="グラフ（幅に余裕があるとき）" checked={settings.showGraph} onChange={(showGraph) => set({ showGraph })} />
        <Toggle label="詳細（温度・クロック・容量）" checked={settings.showDetails} onChange={(showDetails) => set({ showDetails })} />
      </div>
    );
  },
});
