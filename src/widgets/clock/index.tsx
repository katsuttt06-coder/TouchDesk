import { Clock } from "lucide-react";
import { useEffect, useState } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Toggle } from "../../components/ui";

const schema = z.object({ showSeconds: z.boolean(), hour12: z.boolean() });
type S = z.infer<typeof schema>;

function useNow(stepMs: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let t: number;
    // 境界に合わせて更新し、不要な再描画を避ける
    const tick = () => {
      setNow(new Date());
      t = window.setTimeout(tick, stepMs - (Date.now() % stepMs));
    };
    t = window.setTimeout(tick, stepMs - (Date.now() % stepMs));
    return () => window.clearTimeout(t);
  }, [stepMs]);
  return now;
}

export const clockWidget = defineWidget<S>({
  type: "clock",
  displayName: "時計・日付",
  description: "現在の時刻・日付・曜日（Windows のタイムゾーン）",
  icon: Clock,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 1 },
  settingsSchema: schema,
  defaultSettings: { showSeconds: false, hour12: false },
  dataSources: ["clock"],
  Component({ settings }) {
    const now = useNow(settings.showSeconds ? 1000 : 60_000);
    const time = now.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: settings.showSeconds ? "2-digit" : undefined, hour12: settings.hour12 });
    const date = now.toLocaleDateString("ja-JP", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
    return (
      <div className="flex h-full flex-col items-center justify-center @container">
        <div className="font-semibold tabular-nums leading-none tracking-tight" style={{ fontSize: "clamp(1.5rem, 22cqw, 6rem)" }}>{time}</div>
        <div className="mt-2 text-zinc-400" style={{ fontSize: "clamp(0.75rem, 6cqw, 1.5rem)" }}>{date}</div>
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    return (
      <div className="space-y-1">
        <Toggle label="秒を表示" checked={settings.showSeconds} onChange={(v) => onChange({ ...settings, showSeconds: v })} />
        <Toggle label="12 時間表示" checked={settings.hour12} onChange={(v) => onChange({ ...settings, hour12: v })} />
      </div>
    );
  },
});
