// 軽量な SVG グラフ部品（外部ライブラリなし）
import { memo } from "react";

/** 0〜100 の折れ線。null の点では線を途切れさせる */
export const Sparkline = memo(function Sparkline({ values, color = "var(--accent)", height = "100%" }: { values: (number | null)[]; color?: string; height?: string | number }) {
  const n = values.length;
  if (n < 2) return <div className="flex h-full items-center justify-center text-xs text-zinc-600">データ収集中…</div>;
  const W = 100;
  const H = 40;
  const x = (i: number) => (i / (n - 1)) * W;
  const y = (v: number) => H - (Math.min(100, Math.max(0, v)) / 100) * H;
  let line = "";
  let area = "";
  let segStart: number | null = null;
  values.forEach((v, i) => {
    if (v === null) {
      if (segStart !== null) area += `L${x(i - 1)},${H}Z`;
      segStart = null;
      return;
    }
    if (segStart === null) {
      line += `M${x(i)},${y(v)}`;
      area += `M${x(i)},${H}L${x(i)},${y(v)}`;
      segStart = i;
    } else {
      line += `L${x(i)},${y(v)}`;
      area += `L${x(i)},${y(v)}`;
    }
  });
  if (segStart !== null) area += `L${x(n - 1)},${H}Z`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full" style={{ height }} aria-hidden>
      {[25, 50, 75].map((g) => <line key={g} x1="0" x2={W} y1={H - (g / 100) * H} y2={H - (g / 100) * H} stroke="white" strokeOpacity="0.06" strokeWidth="0.3" vectorEffect="non-scaling-stroke" />)}
      <path d={area} fill={color} fillOpacity="0.15" />
      <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
});

export function Gauge({ value, label, color = "var(--accent)" }: { value: number | null; label: string; color?: string }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const arc = 0.75; // 270°
  const v = value === null ? 0 : Math.min(100, Math.max(0, value)) / 100;
  return (
    <svg viewBox="0 0 100 100" className="h-full max-h-full w-full" role="img" aria-label={`${label} ${value === null ? "取得不可" : Math.round(value) + "%"}`}>
      <g transform="rotate(135 50 50)">
        <circle cx="50" cy="50" r={r} fill="none" stroke="white" strokeOpacity="0.08" strokeWidth="9" strokeDasharray={`${c * arc} ${c}`} strokeLinecap="round" />
        {value !== null && <circle cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth="9" strokeDasharray={`${c * arc * v} ${c}`} strokeLinecap="round" />}
      </g>
      <text x="50" y="52" textAnchor="middle" dominantBaseline="middle" fill="currentColor" fontSize={value === null ? 11 : 22} fontWeight="600">
        {value === null ? "取得不可" : `${Math.round(value)}%`}
      </text>
      <text x="50" y="74" textAnchor="middle" fill="currentColor" fillOpacity="0.5" fontSize="9">{label}</text>
    </svg>
  );
}

export function Bar({ value, color = "var(--accent)" }: { value: number | null; color?: string }) {
  return (
    <div className="h-3 w-full overflow-hidden rounded-full bg-white/8">
      {value !== null && <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: color }} />}
    </div>
  );
}
