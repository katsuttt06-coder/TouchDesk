import { ArrowLeft, Copy, Layers, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, ColorInput, Field, IconPicker, Sheet, Slider, inputClass } from "./ui";
import { useSettings } from "../store/settings";
import { displayName, useAudio } from "../store/audio";
import { iconByName } from "../lib/icons";
import { newId } from "../lib/id";
import type { Preset } from "../lib/schema";
import type { Flow } from "../lib/native";

const ACCENTS = ["#38bdf8", "#a78bfa", "#34d399", "#fbbf24", "#f87171", "#f472b6"];

function DevicePick({ label, flow, value, onChange }: { label: string; flow: Flow; value?: Preset["output"]; onChange(v: Preset["output"]): void }) {
  const devices = useAudio((s) => s.devices).filter((d) => d.flow === flow);
  const meta = useSettings((s) => s.settings.audio.devices);
  const missing = value && !devices.some((d) => d.id === value.id);
  return (
    <Field label={label}>
      <select
        className={inputClass}
        value={value?.id ?? ""}
        onChange={(e) => {
          const d = devices.find((x) => x.id === e.target.value);
          onChange(d ? { id: d.id, name: displayName(d, meta[d.id]) } : undefined);
        }}
      >
        <option value="">変更しない</option>
        {missing && <option value={value.id}>{value.name}（未接続）</option>}
        {devices.map((d) => (
          <option key={d.id} value={d.id}>{displayName(d, meta[d.id])}</option>
        ))}
      </select>
    </Field>
  );
}

function OptionalVolume({ label, value, onChange }: { label: string; value?: number; onChange(v: number | undefined): void }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-xs text-zinc-400">{label}</span>
        <Button variant="ghost" onClick={() => onChange(value === undefined ? 0.5 : undefined)}>{value === undefined ? "設定する" : "変更しない"}</Button>
      </div>
      {value !== undefined && <Slider label={label} value={value} onChange={onChange} />}
    </div>
  );
}

function TriState({ label, value, onChange }: { label: string; value?: boolean; onChange(v: boolean | undefined): void }) {
  const opts: [string, boolean | undefined][] = [["変更しない", undefined], ["ON", true], ["OFF", false]];
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm">{label}</span>
      <div className="flex gap-1">
        {opts.map(([l, v]) => (
          <Button key={l} active={value === v} onClick={() => onChange(v)}>{l}</Button>
        ))}
      </div>
    </div>
  );
}

function Editor({ initial, onDone }: { initial: Preset; onDone(): void }) {
  const [p, setP] = useState<Preset>(initial);
  const save = useSettings((s) => s.savePreset);
  const set = (patch: Partial<Preset>) => setP((x) => ({ ...x, ...patch }));
  return (
    <div className="space-y-4">
      <Button variant="ghost" onClick={onDone}><ArrowLeft size={18} />一覧に戻る</Button>
      <Field label="プリセット名">
        <input className={inputClass} value={p.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="アイコン"><IconPicker value={p.icon} onChange={(v) => set({ icon: v ?? "volume" })} /></Field>
      <Field label="アクセントカラー">
        <div className="flex flex-wrap gap-2">
          {ACCENTS.map((c) => (
            <button key={c} type="button" aria-label={c} onClick={() => set({ accent: c })} className="h-11 w-11 rounded-full" style={{ background: c, outline: p.accent === c ? "3px solid white" : undefined }} />
          ))}
          <ColorInput value={p.accent} onChange={(v) => v && set({ accent: v })} />
        </div>
      </Field>
      <div className="space-y-3 rounded-2xl bg-white/5 p-3">
        <DevicePick label="出力デバイス（既定）" flow="render" value={p.output} onChange={(v) => set({ output: v })} />
        <DevicePick label="出力デバイス（既定の通信デバイス）" flow="render" value={p.commOutput} onChange={(v) => set({ commOutput: v })} />
        <OptionalVolume label="出力音量" value={p.outputVolume} onChange={(v) => set({ outputVolume: v })} />
        <TriState label="出力ミュート" value={p.outputMuted} onChange={(v) => set({ outputMuted: v })} />
      </div>
      <div className="space-y-3 rounded-2xl bg-white/5 p-3">
        <DevicePick label="入力デバイス（既定）" flow="capture" value={p.input} onChange={(v) => set({ input: v })} />
        <DevicePick label="入力デバイス（既定の通信デバイス）" flow="capture" value={p.commInput} onChange={(v) => set({ commInput: v })} />
        <OptionalVolume label="入力音量" value={p.inputVolume} onChange={(v) => set({ inputVolume: v })} />
        <TriState label="マイクミュート" value={p.inputMuted} onChange={(v) => set({ inputMuted: v })} />
      </div>
      <p className="text-xs text-zinc-500">音量・ミュートは、プリセット適用後の既定デバイスに対して設定されます。指定したデバイスが接続されていない場合、そのデバイスの項目は適用されず、他のデバイスに切り替わることはありません。</p>
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>キャンセル</Button>
        <Button
          variant="primary"
          disabled={!p.name.trim()}
          onClick={() => {
            save({ ...p, name: p.name.trim() });
            onDone();
          }}
        >
          保存
        </Button>
      </div>
    </div>
  );
}

export function PresetsPanel({ onClose }: { onClose(): void }) {
  const presets = useSettings((s) => s.settings.audio.presets);
  const { removePreset, duplicatePreset } = useSettings();
  const [editing, setEditing] = useState<Preset | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  return (
    <Sheet title="オーディオプリセット" onClose={onClose}>
      {editing ? (
        <Editor initial={editing} onDone={() => setEditing(null)} />
      ) : (
        <div className="space-y-2">
          {presets.map((p) => {
            const Icon = iconByName(p.icon, Layers);
            return (
              <div key={p.id} className="flex items-center gap-2 rounded-2xl bg-white/5 p-2">
                <button type="button" className="flex min-h-11 flex-1 items-center gap-3 text-left" onClick={() => setEditing(p)}>
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ background: `${p.accent}33`, color: p.accent }}><Icon size={20} /></span>
                  <span className="text-sm font-medium">{p.name}</span>
                </button>
                <Button variant="ghost" title="複製" onClick={() => duplicatePreset(p.id)}><Copy size={18} /></Button>
                {confirmDelete === p.id ? (
                  <Button variant="danger" onClick={() => { removePreset(p.id); setConfirmDelete(null); }}>削除する</Button>
                ) : (
                  <Button variant="ghost" title="削除" onClick={() => setConfirmDelete(p.id)}><Trash2 size={18} /></Button>
                )}
              </div>
            );
          })}
          {presets.length === 0 && <p className="py-4 text-center text-sm text-zinc-500">プリセットはまだありません</p>}
          <Button variant="primary" className="w-full" onClick={() => setEditing({ id: newId("ps"), name: "新しいプリセット", icon: "headset", accent: ACCENTS[presets.length % ACCENTS.length] })}>
            <Plus size={18} />プリセットを追加
          </Button>
        </div>
      )}
    </Sheet>
  );
}
