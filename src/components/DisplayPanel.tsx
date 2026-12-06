import { Monitor, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, NumberStepper, Sheet, Toggle, cx } from "./ui";
import { useSettings } from "../store/settings";
import { applyDisplaySettings } from "../lib/display";
import { errorMessage, native, type MonitorInfo } from "../lib/native";
import { toast } from "../store/ui";

export function DisplayPanel({ onClose }: { onClose(): void }) {
  const { settings, updateDisplay, setGrid } = useSettings();
  const display = settings.display;
  const grid = settings.dashboard.grid;
  const [monitors, setMonitors] = useState<MonitorInfo[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const available = native.available();

  const load = async () => {
    if (!available) return;
    try {
      setMonitors(await native.listMonitors());
      setErr(null);
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const apply = async (patch: Partial<typeof display>) => {
    updateDisplay(patch);
    await applyDisplaySettings({ ...display, ...patch });
  };

  return (
    <Sheet title="表示設定" onClose={onClose}>
      <div className="space-y-5">
        <section className="space-y-2">
          <div className="flex items-center">
            <h3 className="flex-1 text-xs text-zinc-400">表示するモニター</h3>
            {available && <Button variant="ghost" title="再取得" onClick={() => void load()}><RefreshCw size={16} /></Button>}
          </div>
          {!available && <p className="text-sm text-zinc-500">ブラウザプレビューではモニター選択は利用できません。</p>}
          {err && <p className="text-sm text-red-300">{err}</p>}
          {monitors?.map((m) => (
            <button
              key={m.name}
              type="button"
              onClick={() => void apply({ monitorName: m.name })}
              className={cx("flex min-h-14 w-full items-center gap-3 rounded-xl border px-3 text-left", display.monitorName === m.name ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-white/10")}
            >
              <Monitor size={20} />
              <span className="flex-1">
                <span className="block text-sm">{m.name}{m.isPrimary && "（メイン）"}</span>
                <span className="block text-xs text-zinc-500">{m.width}×{m.height}・拡大率 {Math.round(m.scaleFactor * 100)}%・位置 ({m.x}, {m.y})</span>
              </span>
            </button>
          ))}
        </section>

        <section className="space-y-1">
          <Toggle label="ボーダーレス全画面" description="通常モードでも画面右下のメニューから解除できます" checked={display.fullscreen} onChange={(v) => void apply({ fullscreen: v })} />
          <Toggle label="常に最前面に表示" checked={display.alwaysOnTop} onChange={(v) => void apply({ alwaysOnTop: v })} />
          <Toggle
            label="タッチしてもフォーカスを奪わない"
            description="メインモニターのゲームからフォーカスを移さないようにします（通常モードのみ。実機での効果は未検証）"
            checked={display.noActivate}
            onChange={(v) => void apply({ noActivate: v })}
          />
        </section>

        <section className="space-y-3">
          <h3 className="text-xs text-zinc-400">グリッド（はみ出すウィジェットは自動で収めます）</h3>
          <div className="flex items-center justify-between"><span className="text-sm">列数</span><NumberStepper value={grid.cols} min={2} max={48} onChange={(cols) => setGrid({ ...grid, cols })} /></div>
          <div className="flex items-center justify-between"><span className="text-sm">行数</span><NumberStepper value={grid.rows} min={2} max={24} onChange={(rows) => setGrid({ ...grid, rows })} /></div>
          <div className="flex items-center justify-between"><span className="text-sm">間隔</span><NumberStepper value={grid.gap} min={0} max={32} step={2} format={(v) => `${v}px`} onChange={(gap) => setGrid({ ...grid, gap })} /></div>
        </section>
        <Button className="w-full" onClick={() => { void applyDisplaySettings(display); toast({ kind: "info", title: "表示設定を再適用しました" }); }}>表示設定を再適用</Button>
      </div>
    </Sheet>
  );
}
