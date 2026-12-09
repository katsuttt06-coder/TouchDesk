import { Check, ChevronLeft, ChevronRight, Copy, Grid3x3, Loader2, Pencil, Plus, Trash2, X, Zap } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, ColorInput, Field, IconPicker, NumberStepper, Sheet, Toggle, cx, inputClass } from "../../components/ui";
import { ActionSchema, describeAction, mustConfirm, runAction } from "../../lib/actions";
import { ConfirmDialog } from "./ConfirmDialog";
import { iconByName } from "../../lib/icons";
import { newId } from "../../lib/id";
import { toast } from "../../store/ui";
import { SimpleActionEditor } from "./ActionEditor";

const ButtonSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().max(30),
  icon: z.string().max(40).optional(),
  color: z.string().max(16).regex(/^#[0-9a-fA-F]{6}$/),
  action: ActionSchema,
  /** 押したときに確認画面を出す（電源操作は常に確認） */
  confirm: z.boolean().optional(),
});
type DeckButton = z.infer<typeof ButtonSchema>;

const schema = z.object({
  columns: z.number().int().min(1).max(8),
  rows: z.number().int().min(1).max(6),
  showLabels: z.boolean(),
  buttons: z.array(ButtonSchema).max(64),
});
type S = z.infer<typeof schema>;

type Flash = "busy" | "ok" | "err";

function DeckTile({ b, flash, showLabel, onPress }: { b: DeckButton; flash?: Flash; showLabel: boolean; onPress(): void }) {
  const Icon = iconByName(b.icon, Zap);
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={flash === "busy"}
      className={cx(
        "no-drag relative flex min-h-11 min-w-11 flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border p-1 transition-transform active:scale-[0.95]",
        flash === "ok" ? "border-emerald-400/70" : flash === "err" ? "border-red-400/70" : "border-white/5",
      )}
      style={{ background: `${b.color}33`, color: b.color }}
    >
      {flash === "busy" ? <Loader2 className="animate-spin" size={26} /> : flash === "ok" ? <Check size={26} className="text-emerald-300" /> : flash === "err" ? <X size={26} className="text-red-300" /> : <Icon size={26} />}
      {showLabel && b.label && <span className="line-clamp-2 w-full text-center text-[11px] font-semibold leading-tight text-zinc-100">{b.label}</span>}
    </button>
  );
}

export const deckWidget = defineWidget<S>({
  type: "deck",
  displayName: "ボタン（Stream Deck 風）",
  description: "アプリ起動・URL・ショートカットキー・メディアキー・プリセット・Discord などをボタン 1 つで実行",
  icon: Grid3x3,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 1, h: 1 },
  settingsSchema: schema,
  defaultSettings: {
    columns: 4,
    rows: 2,
    showLabels: true,
    buttons: [
      { id: "b1", label: "再生/停止", icon: "play", color: "#4f8cff", action: { type: "media", key: "MediaPlayPause" } },
      { id: "b2", label: "前の曲", icon: "prev", color: "#4f8cff", action: { type: "media", key: "MediaPrev" } },
      { id: "b3", label: "次の曲", icon: "next", color: "#4f8cff", action: { type: "media", key: "MediaNext" } },
      { id: "b4", label: "ミュート", icon: "volume", color: "#f59e0b", action: { type: "media", key: "VolumeMute" } },
    ],
  },
  dataSources: [],
  actions: [{ id: "press", label: "ボタンを押す" }],
  Component({ settings }) {
    const [flash, setFlash] = useState<Record<string, Flash>>({});
    const [page, setPage] = useState(0);
    const [asking, setAsking] = useState<DeckButton | null>(null);
    const per = settings.columns * settings.rows;
    const pages = Math.max(1, Math.ceil(settings.buttons.length / per));
    const cur = Math.min(page, pages - 1);
    const visible = settings.buttons.slice(cur * per, cur * per + per);

    const press = async (b: DeckButton) => {
      setFlash((f) => ({ ...f, [b.id]: "busy" }));
      const r = await runAction(b.action);
      setFlash((f) => ({ ...f, [b.id]: r.ok ? "ok" : "err" }));
      const errs = r.results.filter((x) => !x.ok);
      if (errs.length)
        toast({
          kind: r.results.length > 1 && errs.length < r.results.length ? "warning" : "error",
          title: r.results.length > 1 ? `「${b.label || "ボタン"}」: ${r.results.length - errs.length}/${r.results.length} 件成功` : `「${b.label || "ボタン"}」を実行できませんでした`,
          lines: r.results.map((x, i) => (x.ok ? null : `${r.results.length > 1 ? `${i + 1}. ` : ""}${x.message}`)).filter((x): x is string => !!x),
        });
      window.setTimeout(() => setFlash((f) => ({ ...f, [b.id]: undefined as unknown as Flash })), 900);
    };

    if (settings.buttons.length === 0)
      return <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-400">編集モードでボタンを追加してください</div>;
    return (
      <div className="flex h-full flex-col gap-1 p-2">
        <div className="grid min-h-0 flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${settings.columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${settings.rows}, minmax(0, 1fr))` }}>
          {visible.map((b) => <DeckTile key={b.id} b={b} flash={flash[b.id]} showLabel={settings.showLabels} onPress={() => (b.confirm || mustConfirm(b.action) ? setAsking(b) : void press(b))} />)}
        </div>
        {asking && (
          <ConfirmDialog
            title={`「${asking.label || describeAction(asking.action)}」を実行しますか？`}
            detail={describeAction(asking.action)}
            danger={mustConfirm(asking.action)}
            onCancel={() => setAsking(null)}
            onConfirm={() => {
              const b = asking;
              setAsking(null);
              void press(b);
            }}
          />
        )}
        {pages > 1 && (
          <div className="flex items-center justify-center gap-2">
            <Button variant="ghost" title="前のボタン" disabled={cur === 0} onClick={() => setPage(cur - 1)}><ChevronLeft size={18} /></Button>
            <span className="text-xs tabular-nums text-zinc-400">{cur + 1} / {pages}</span>
            <Button variant="ghost" title="次のボタン" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}><ChevronRight size={18} /></Button>
          </div>
        )}
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    const [editing, setEditing] = useState<DeckButton | null>(null);
    const set = (buttons: DeckButton[]) => onChange({ ...settings, buttons });
    const save = (b: DeckButton) => {
      const exists = settings.buttons.some((x) => x.id === b.id);
      set(exists ? settings.buttons.map((x) => (x.id === b.id ? b : x)) : [...settings.buttons, b]);
      setEditing(null);
    };
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between text-sm"><span>列</span><NumberStepper value={settings.columns} min={1} max={8} onChange={(columns) => onChange({ ...settings, columns })} /></div>
        <div className="flex items-center justify-between text-sm"><span>行</span><NumberStepper value={settings.rows} min={1} max={6} onChange={(rows) => onChange({ ...settings, rows })} /></div>
        <Toggle label="名前を表示" checked={settings.showLabels} onChange={(showLabels) => onChange({ ...settings, showLabels })} />
        <div className="space-y-1">
          {settings.buttons.map((b, i) => {
            const Icon = iconByName(b.icon, Zap);
            return (
              <div key={b.id} className="flex items-center gap-1 rounded-xl bg-white/5 pl-2">
                <Icon size={18} style={{ color: b.color }} className="shrink-0" />
                <button type="button" className="min-h-11 min-w-0 flex-1 px-1 text-left" onClick={() => setEditing(structuredClone(b))}>
                  <span className="block truncate text-sm">{b.label || "（名前なし）"}</span>
                  <span className="block truncate text-[10px] text-zinc-500">{describeAction(b.action)}</span>
                </button>
                <Button variant="ghost" title="上へ" disabled={i === 0} onClick={() => { const x = [...settings.buttons]; [x[i - 1], x[i]] = [x[i], x[i - 1]]; set(x); }}>↑</Button>
                <Button variant="ghost" title="複製" disabled={settings.buttons.length >= 64} onClick={() => set([...settings.buttons.slice(0, i + 1), { ...structuredClone(b), id: newId("btn") }, ...settings.buttons.slice(i + 1)])}><Copy size={16} /></Button>
              </div>
            );
          })}
        </div>
        <Button disabled={settings.buttons.length >= 64} onClick={() => setEditing({ id: newId("btn"), label: "", color: "#4f8cff", action: { type: "none" } })}><Plus size={16} />ボタンを追加</Button>
        {editing && <ButtonEditor b={editing} onCancel={() => setEditing(null)} onSave={save} onDelete={() => { set(settings.buttons.filter((x) => x.id !== editing.id)); setEditing(null); }} />}
      </div>
    );
  },
});

function ButtonEditor({ b: initial, onSave, onCancel, onDelete }: { b: DeckButton; onSave(b: DeckButton): void; onCancel(): void; onDelete(): void }) {
  const [b, setB] = useState(initial);
  const [confirmDel, setConfirmDel] = useState(false);
  const valid = ButtonSchema.safeParse(b).success && (b.action.type !== "url" || /^https:\/\/[^\s"]+$/.test(b.action.url));
  return (
    <Sheet title="ボタンを編集" onClose={onCancel} wide>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-4">
          <div className="flex justify-center">
            <div className="h-24 w-24"><DeckTile b={b} showLabel onPress={() => {}} /></div>
          </div>
          <Field label="名前"><input className={inputClass} maxLength={30} value={b.label} onChange={(e) => setB({ ...b, label: e.target.value })} /></Field>
          <Field label="色"><ColorInput value={b.color} onChange={(c) => c && setB({ ...b, color: c })} /></Field>
          <Field label="アイコン"><IconPicker value={b.icon} onChange={(icon) => setB({ ...b, icon })} /></Field>
        </div>
        <div className="space-y-4">
          <SimpleActionEditor a={b.action} allowMulti onChange={(action) => setB({ ...b, action })} />
          {mustConfirm(b.action) ? (
            <p className="px-2 text-xs text-zinc-400">電源操作を含むため、押すと必ず確認画面が出ます。</p>
          ) : (
            <Toggle label="押したときに確認する" description="誤タッチを防ぎたいボタンに" checked={!!b.confirm} onChange={(confirm) => setB({ ...b, confirm })} />
          )}
        </div>
      </div>
      <div className="mt-6 flex flex-wrap gap-2 border-t border-white/10 pt-4">
        <Button variant="primary" disabled={!valid} onClick={() => onSave(b)}><Pencil size={16} />保存</Button>
        <Button onClick={onCancel}>キャンセル</Button>
        <span className="flex-1" />
        <Button variant="danger" onClick={() => (confirmDel ? onDelete() : setConfirmDel(true))}><Trash2 size={16} />{confirmDel ? "もう一度押して削除" : "削除"}</Button>
      </div>
    </Sheet>
  );
}
