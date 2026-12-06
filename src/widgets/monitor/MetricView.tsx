import type { LucideIcon } from "lucide-react";
import { Bar, Gauge, Sparkline } from "./charts";
import { z } from "zod";

export const DisplayModeSchema = z.enum(["number", "bar", "gauge", "line", "compact"]);
export type DisplayMode = z.infer<typeof DisplayModeSchema>;
export const DISPLAY_MODES: [DisplayMode, string][] = [
  ["number", "数値"],
  ["bar", "バー"],
  ["gauge", "円形ゲージ"],
  ["line", "折れ線"],
  ["compact", "コンパクト"],
];

export interface Detail {
  label: string;
  /** null = 取得不可 */
  value: string | null;
}

/** 使用率の色（高負荷ほど暖色） */
export function loadColor(v: number | null): string {
  if (v === null) return "var(--accent)";
  if (v >= 90) return "#f87171";
  if (v >= 70) return "#fbbf24";
  return "var(--accent)";
}

const pct = (v: number | null) => (v === null ? "取得不可" : `${Math.round(v)}%`);

export function MetricView({ mode, icon: Icon, title, subtitle, value, history, details, showDetails }: {
  mode: DisplayMode;
  icon: LucideIcon;
  title: string;
  subtitle?: string | null;
  value: number | null;
  history: (number | null)[];
  details: Detail[];
  showDetails: boolean;
}) {
  const color = loadColor(value);
  const detailList = showDetails && (
    <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
      {details.map((d) => (
        <div key={d.label} className="contents">
          <span className="text-zinc-500">{d.label}</span>
          <span className={d.value === null ? "text-zinc-600" : "tabular-nums text-zinc-200"}>{d.value ?? "取得不可"}</span>
        </div>
      ))}
    </div>
  );
  const header = (
    <div className="flex min-w-0 items-center gap-2">
      <Icon size={16} className="shrink-0 text-[var(--accent)]" />
      <span className="text-xs font-semibold tracking-wide text-zinc-400">{title}</span>
      {subtitle && <span className="truncate text-[11px] text-zinc-600">{subtitle}</span>}
    </div>
  );

  if (mode === "compact")
    return (
      <div className="flex h-full items-center gap-3 px-3">
        <Icon size={20} className="shrink-0 text-[var(--accent)]" />
        <span className="text-sm text-zinc-400">{title}</span>
        <span className="flex-1" />
        <span className="text-2xl font-semibold tabular-nums" style={{ color: value === null ? undefined : color }}>{pct(value)}</span>
        {showDetails && details[0] && <span className="text-xs tabular-nums text-zinc-500">{details[0].value ?? "取得不可"}</span>}
      </div>
    );

  if (mode === "gauge")
    return (
      <div className="flex h-full flex-col gap-1 p-3">
        {header}
        <div className="flex min-h-0 flex-1 items-center gap-3">
          <div className="h-full min-w-0 flex-1"><Gauge value={value} label={title} color={color} /></div>
          {showDetails && <div className="shrink-0">{detailList}</div>}
        </div>
      </div>
    );

  if (mode === "line")
    return (
      <div className="flex h-full flex-col gap-1 p-3">
        <div className="flex items-baseline gap-2">
          {header}
          <span className="flex-1" />
          <span className="text-2xl font-semibold tabular-nums" style={{ color: value === null ? undefined : color }}>{pct(value)}</span>
        </div>
        <div className="min-h-0 flex-1"><Sparkline values={history} color={color} /></div>
        {detailList}
      </div>
    );

  if (mode === "bar")
    return (
      <div className="flex h-full flex-col justify-center gap-2 p-3">
        <div className="flex items-baseline gap-2">
          {header}
          <span className="flex-1" />
          <span className="text-2xl font-semibold tabular-nums">{pct(value)}</span>
        </div>
        <Bar value={value} color={color} />
        {detailList}
      </div>
    );

  return (
    <div className="flex h-full flex-col gap-1 p-3">
      {header}
      <div className="flex flex-1 items-center">
        <span className="font-semibold tabular-nums leading-none" style={{ fontSize: "clamp(1.75rem, 4.5vw, 4rem)", color: value === null ? undefined : color }}>{pct(value)}</span>
      </div>
      {detailList}
    </div>
  );
}
