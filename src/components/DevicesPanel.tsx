import { ChevronDown, ChevronUp, Eye, EyeOff, Star } from "lucide-react";
import { useState } from "react";
import { Button, Field, IconPicker, Sheet, cx, inputClass } from "./ui";
import { useSettings } from "../store/settings";
import { displayName, sortDevices, useAudio } from "../store/audio";
import { guessDeviceIcon, iconByName } from "../lib/icons";
import type { Flow } from "../lib/native";
import type { SwitchTarget } from "../lib/schema";

const TARGETS: [SwitchTarget, string, string][] = [
  ["console", "通常の既定デバイス", "音楽・動画・ゲームなど"],
  ["communications", "既定の通信デバイス", "通話アプリが使用（Windows の設定による）"],
  ["both", "両方", "おすすめ"],
];

export function DevicesPanel({ onClose }: { onClose(): void }) {
  const devices = useAudio((s) => s.devices);
  const backend = useAudio((s) => s.backend);
  const { settings, updateDeviceMeta, moveDevice, setSwitchTarget } = useSettings();
  const meta = settings.audio.devices;
  const [flow, setFlow] = useState<Flow>("render");
  const [open, setOpen] = useState<string | null>(null);
  const list = sortDevices(devices.filter((d) => d.flow === flow), meta);
  const ids = list.map((d) => d.id);

  return (
    <Sheet title="オーディオデバイスの設定" onClose={onClose}>
      <div className="space-y-4">
        <section className="space-y-2">
          <h3 className="text-xs text-zinc-400">ワンタッチ切り替えの対象</h3>
          {TARGETS.map(([t, label, desc]) => (
            <button key={t} type="button" onClick={() => setSwitchTarget(t)} className={cx("flex min-h-12 w-full flex-col rounded-xl border px-3 py-2 text-left", settings.audio.switchTarget === t ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-white/10")}>
              <span className="text-sm">{label}</span>
              <span className="text-xs text-zinc-500">{desc}</span>
            </button>
          ))}
        </section>

        <div className="flex gap-2">
          <Button className="flex-1" active={flow === "render"} onClick={() => setFlow("render")}>出力</Button>
          <Button className="flex-1" active={flow === "capture"} onClick={() => setFlow("capture")}>入力</Button>
        </div>

        <div className="space-y-2">
          {list.map((d, i) => {
            const m = meta[d.id] ?? {};
            const Icon = iconByName(m.icon, guessDeviceIcon(d.name, flow === "capture"));
            return (
              <div key={d.id} className={cx("rounded-2xl bg-white/5 p-2", m.hidden && "opacity-50")}>
                <div className="flex items-center gap-1">
                  <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setOpen(open === d.id ? null : d.id)}>
                    <Icon size={20} className="shrink-0 text-zinc-400" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm">{displayName(d, m)}</span>
                      {m.alias && <span className="block truncate text-[11px] text-zinc-500">{d.name}</span>}
                    </span>
                  </button>
                  <Button variant="ghost" title="お気に入り" onClick={() => updateDeviceMeta(d.id, { favorite: !m.favorite })}>
                    <Star size={18} className={m.favorite ? "fill-amber-300 text-amber-300" : ""} />
                  </Button>
                  <Button variant="ghost" title={m.hidden ? "表示する" : "非表示にする"} onClick={() => updateDeviceMeta(d.id, { hidden: !m.hidden })}>
                    {m.hidden ? <EyeOff size={18} /> : <Eye size={18} />}
                  </Button>
                  <Button variant="ghost" title="上へ" disabled={i === 0} onClick={() => moveDevice(d.id, ids, -1)}><ChevronUp size={18} /></Button>
                  <Button variant="ghost" title="下へ" disabled={i === list.length - 1} onClick={() => moveDevice(d.id, ids, 1)}><ChevronDown size={18} /></Button>
                </div>
                {open === d.id && (
                  <div className="mt-2 space-y-3 border-t border-white/10 pt-3">
                    <Field label="表示名（空欄で Windows の名前）">
                      <input className={inputClass} maxLength={60} value={m.alias ?? ""} placeholder={d.name} onChange={(e) => updateDeviceMeta(d.id, { alias: e.target.value || undefined })} />
                    </Field>
                    <Field label="アイコン"><IconPicker value={m.icon} onChange={(v) => updateDeviceMeta(d.id, { icon: v })} /></Field>
                    <p className="break-all font-mono text-[10px] text-zinc-600">ID: {d.id}</p>
                  </div>
                )}
              </div>
            );
          })}
          {list.length === 0 && <p className="py-4 text-center text-sm text-zinc-500">デバイスがありません</p>}
        </div>
        {backend.kind === "native" && (
          <Button className="w-full" onClick={() => void backend.openSoundSettings()}>Windows のサウンド設定を開く</Button>
        )}
      </div>
    </Sheet>
  );
}
