import { Info, Loader2, Mic, MicOff, Settings2, Speaker, Volume2, VolumeX } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { defineWidget, type WidgetProps } from "../types";
import { Button, Slider, Toggle, cx } from "../../components/ui";
import { displayName, sortDevices, useAudio } from "../../store/audio";
import { useSettings } from "../../store/settings";
import { useUi } from "../../store/ui";
import { guessDeviceIcon, iconByName } from "../../lib/icons";
import type { Flow } from "../../lib/native";
import { usePeak } from "./usePeak";

const schema = z.object({
  showVolume: z.boolean(),
  showMeter: z.boolean(),
  favoritesOnly: z.boolean(),
  columns: z.number().int().min(1).max(4),
});
type S = z.infer<typeof schema>;

const TARGET_LABEL = { console: "既定", communications: "通信", both: "既定＋通信" } as const;

function LevelMeter({ value }: { value: number | null }) {
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-white/8" aria-label="入力レベル">
        <div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-emerald-400 via-lime-300 to-amber-400 transition-[width] duration-75" style={{ width: `${Math.min(1, Math.sqrt(value ?? 0)) * 100}%` }} />
      </div>
      {value === null && <span className="text-[11px] text-zinc-500">取得不可</span>}
    </div>
  );
}

function DeviceWidget({ settings, flow }: WidgetProps<S> & { flow: Flow }) {
  const { devices, error, loading, pending, setDefault, setVolume, setMute, backend } = useAudio();
  const meta = useSettings((s) => s.settings.audio.devices);
  const target = useSettings((s) => s.settings.audio.switchTarget);
  const openPanel = useUi((s) => s.openPanel);
  const [note, setNote] = useState(false);

  const list = sortDevices(devices.filter((d) => d.flow === flow && !meta[d.id]?.hidden), meta).filter((d) => !settings.favoritesOnly || meta[d.id]?.favorite);
  const current = devices.find((d) => d.flow === flow && d.isDefault);
  const peak = usePeak(current?.id, flow === "capture" && settings.showMeter);
  const isOut = flow === "render";
  const MuteIcon = isOut ? (current?.muted ? VolumeX : Volume2) : current?.muted ? MicOff : Mic;

  if (error)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center">
        <span className="text-sm text-zinc-300">{isOut ? "出力デバイス" : "入力デバイス"}を取得できません</span>
        <span className="text-xs text-zinc-500">{error}</span>
        {backend.kind === "native" && <Button onClick={() => void useAudio.getState().refresh()}>再試行</Button>}
      </div>
    );

  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold tracking-wide text-zinc-400">{isOut ? "出力" : "入力"}</span>
        <span className="rounded-md bg-white/8 px-1.5 py-0.5 text-[10px] text-zinc-400">切替先: {TARGET_LABEL[target]}</span>
        <span className="flex-1" />
        <Button variant="ghost" className="!min-h-9 !min-w-9" title="注意事項" onClick={() => setNote(!note)}><Info size={16} /></Button>
        <Button variant="ghost" className="!min-h-9 !min-w-9" title="デバイス設定" onClick={() => openPanel("devices")}><Settings2 size={16} /></Button>
      </div>

      {note && (
        <div className="rounded-xl bg-amber-500/10 p-2 text-xs leading-relaxed text-amber-200">
          Discord・ゲーム・OBS などでデバイスを個別に指定している場合、Windows の既定デバイスを変更しても反映されません。各アプリ側で「既定（Default）」を選んでください。
          {!isOut && " 入力レベルは、他のアプリがマイクを使用していないと 0 のままになることがあります（Windows の仕様）。"}
        </div>
      )}

      {settings.showVolume && (
        <div className="flex items-center gap-2">
          <Slider label={current ? displayName(current, meta[current.id]) : "既定デバイスなし"} value={current?.volume ?? null} disabled={!current} onChange={(v) => current && void setVolume(current.id, v)} />
          <Button
            className={cx("!h-12 !w-12 shrink-0", current?.muted && "!bg-red-500/25 !text-red-300")}
            disabled={!current || current.muted === null}
            title={current?.muted ? "ミュート解除" : "ミュート"}
            onClick={() => current && void setMute(current.id, !current.muted)}
          >
            <MuteIcon size={22} />
          </Button>
        </div>
      )}
      {!isOut && settings.showMeter && <LevelMeter value={current ? peak : null} />}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex h-full items-center justify-center text-zinc-500"><Loader2 className="animate-spin" /></div>
        ) : list.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-zinc-500">{settings.favoritesOnly ? "お気に入りのデバイスがありません" : "デバイスが見つかりません"}</div>
        ) : (
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${settings.columns}, minmax(0, 1fr))` }}>
            {list.map((d) => {
              const m = meta[d.id] ?? {};
              const Icon = iconByName(m.icon, guessDeviceIcon(d.name, !isOut));
              const active = d.isDefault;
              return (
                <button
                  key={d.id}
                  type="button"
                  disabled={pending[d.id]}
                  onClick={() => void setDefault(d.id)}
                  className={cx(
                    "no-drag flex min-h-14 items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors active:scale-[0.98]",
                    active ? "border-[var(--accent)] bg-[var(--accent)]/15" : "border-white/5 bg-white/5 active:bg-white/10",
                  )}
                >
                  <Icon size={22} className={active ? "text-[var(--accent)]" : "text-zinc-400"} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{displayName(d, m)}</span>
                    <span className="flex gap-1 text-[10px]">
                      {d.isDefault && <span className="rounded bg-[var(--accent)]/25 px-1 text-[var(--accent)]">既定</span>}
                      {d.isDefaultCommunications && <span className="rounded bg-violet-400/20 px-1 text-violet-300">通信</span>}
                      {d.muted && <span className="rounded bg-red-500/20 px-1 text-red-300">ミュート</span>}
                    </span>
                  </span>
                  {pending[d.id] && <Loader2 size={16} className="animate-spin text-zinc-400" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function SettingsUi({ settings, onChange, input }: { settings: S; onChange(s: S): void; input: boolean }) {
  return (
    <div className="space-y-1">
      <Toggle label="音量スライダーを表示" checked={settings.showVolume} onChange={(v) => onChange({ ...settings, showVolume: v })} />
      {input && <Toggle label="入力レベルメーターを表示" description="表示中のみ約 15 回/秒で取得" checked={settings.showMeter} onChange={(v) => onChange({ ...settings, showMeter: v })} />}
      <Toggle label="お気に入りのみ表示" checked={settings.favoritesOnly} onChange={(v) => onChange({ ...settings, favoritesOnly: v })} />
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
}

export const audioOutputWidget = defineWidget<S>({
  type: "audioOutput",
  displayName: "出力デバイス",
  description: "再生デバイスの切り替え・音量・ミュート",
  icon: Speaker,
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 2, h: 2 },
  settingsSchema: schema,
  defaultSettings: { showVolume: true, showMeter: false, favoritesOnly: false, columns: 1 },
  dataSources: ["audio"],
  actions: [{ id: "setDefault", label: "既定デバイスに設定" }, { id: "toggleMute", label: "ミュート切替" }],
  Component: (p) => <DeviceWidget {...p} flow="render" />,
  SettingsComponent: (p) => <SettingsUi {...p} input={false} />,
});

export const audioInputWidget = defineWidget<S>({
  type: "audioInput",
  displayName: "入力デバイス",
  description: "マイクの切り替え・入力音量・ミュート・レベルメーター",
  icon: Mic,
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 2, h: 2 },
  settingsSchema: schema,
  defaultSettings: { showVolume: true, showMeter: true, favoritesOnly: false, columns: 1 },
  dataSources: ["audio"],
  refreshMs: 66,
  actions: [{ id: "setDefault", label: "既定デバイスに設定" }, { id: "toggleMute", label: "マイクミュート切替" }],
  Component: (p) => <DeviceWidget {...p} flow="capture" />,
  SettingsComponent: (p) => <SettingsUi {...p} input />,
});
