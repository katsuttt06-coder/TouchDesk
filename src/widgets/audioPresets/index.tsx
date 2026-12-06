import { Layers, Loader2, Plus, Settings2 } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, Toggle, cx } from "../../components/ui";
import { useAudio } from "../../store/audio";
import { useSettings } from "../../store/settings";
import { useUi } from "../../store/ui";
import { iconByName } from "../../lib/icons";

const schema = z.object({ columns: z.number().int().min(1).max(6), showLabels: z.boolean() });
type S = z.infer<typeof schema>;

export const audioPresetsWidget = defineWidget<S>({
  type: "audioPresets",
  displayName: "オーディオプリセット",
  description: "入出力デバイス・音量・ミュートをボタン 1 つで切り替え",
  icon: Layers,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 1 },
  settingsSchema: schema,
  defaultSettings: { columns: 2, showLabels: true },
  dataSources: ["audio"],
  actions: [{ id: "applyPreset", label: "プリセット適用" }],
  Component({ settings }) {
    const presets = useSettings((s) => s.settings.audio.presets);
    const applyPreset = useAudio((s) => s.applyPreset);
    const openPanel = useUi((s) => s.openPanel);
    const [busy, setBusy] = useState<string | null>(null);

    if (presets.length === 0)
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center">
          <span className="text-sm text-zinc-400">プリセットがありません</span>
          <Button onClick={() => openPanel("presets")}><Plus size={16} />作成</Button>
        </div>
      );
    return (
      <div className="flex h-full flex-col gap-2 p-3">
        <div className="flex items-center">
          <span className="flex-1 text-xs font-semibold tracking-wide text-zinc-400">プリセット</span>
          <Button variant="ghost" className="!min-h-9 !min-w-9" title="プリセットを編集" onClick={() => openPanel("presets")}><Settings2 size={16} /></Button>
        </div>
        <div className="grid min-h-0 flex-1 auto-rows-fr gap-2 overflow-y-auto" style={{ gridTemplateColumns: `repeat(${settings.columns}, minmax(0, 1fr))` }}>
          {presets.map((p) => {
            const Icon = iconByName(p.icon, Layers);
            return (
              <button
                key={p.id}
                type="button"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy(p.id);
                  try {
                    await applyPreset(p);
                  } finally {
                    setBusy(null);
                  }
                }}
                className={cx("no-drag flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border border-white/5 p-2 active:scale-[0.97]", busy === p.id && "animate-pulse")}
                style={{ background: `${p.accent}26`, color: p.accent }}
              >
                {busy === p.id ? <Loader2 className="animate-spin" size={24} /> : <Icon size={24} />}
                {settings.showLabels && <span className="line-clamp-2 text-center text-xs font-semibold text-zinc-100">{p.name}</span>}
              </button>
            );
          })}
        </div>
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    return (
      <div className="space-y-1">
        <Toggle label="名前を表示" checked={settings.showLabels} onChange={(v) => onChange({ ...settings, showLabels: v })} />
        <div className="flex items-center justify-between px-2 py-1 text-sm">
          <span>列数</span>
          <div className="flex gap-1">
            {[1, 2, 3, 4].map((n) => (
              <Button key={n} active={settings.columns === n} onClick={() => onChange({ ...settings, columns: n })}>{n}</Button>
            ))}
          </div>
        </div>
      </div>
    );
  },
});
