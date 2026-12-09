// ボタンの動作を編集する画面（タッチ操作前提。文字入力は編集モードで行う）
import { Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Field, NumberStepper, cx, inputClass } from "../../components/ui";
import { ACTION_LABELS, MEDIA_LABELS, POWER_LABELS, type Action, type SimpleAction } from "../../lib/actions";
import { comboFromEvent } from "../../lib/keys";
import { errorMessage, isTauri, nativeActions, type LaunchTarget } from "../../lib/native";
import { useSettings } from "../../store/settings";
import { toast } from "../../store/ui";

const SIMPLE_TYPES: SimpleAction["type"][] = ["launch", "url", "hotkey", "media", "preset", "discord", "page", "power"];

function defaultFor(type: Action["type"]): Action {
  switch (type) {
    case "launch":
      return { type, targetId: "", name: "" };
    case "url":
      return { type, url: "https://" };
    case "hotkey":
      return { type, combo: "" };
    case "media":
      return { type, key: "MediaPlayPause" };
    case "preset":
      return { type, presetId: "" };
    case "discord":
      return { type, op: "mute" };
    case "page":
      return { type, pageId: "" };
    case "power":
      return { type, op: "sleep" };
    case "multi":
      return { type, steps: [], delayMs: 200 };
    default:
      return { type: "none" };
  }
}

function Choice<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange(v: T): void }) {
  return (
    <div className="grid grid-cols-2 gap-1">
      {options.map(([v, label]) => (
        <Button key={v} active={value === v} onClick={() => onChange(v)} className="justify-start text-left">{label}</Button>
      ))}
    </div>
  );
}

function LaunchEditor({ a, onChange }: { a: Extract<Action, { type: "launch" }>; onChange(a: Action): void }) {
  const [list, setList] = useState<LaunchTarget[] | null>(null);
  const load = () => (isTauri() ? nativeActions.launcherList().then(setList, (e) => toast({ kind: "error", title: "読み込めませんでした", lines: [errorMessage(e)] })) : setList([]));
  useEffect(() => void load(), []);
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-400">ファイル選択で登録したアプリ（.exe / .lnk / .url）だけを起動できます。引数付きの起動やスクリプトの実行はできません。</p>
      {!isTauri() && <p className="text-xs text-amber-200">ブラウザプレビューでは登録できません。</p>}
      {list?.map((t) => (
        <div key={t.id} className="flex items-center gap-1">
          <Button active={a.targetId === t.id} className="min-w-0 flex-1 justify-start" onClick={() => onChange({ type: "launch", targetId: t.id, name: t.name })}>
            <span className="min-w-0 truncate text-left">{t.name}<span className="block truncate text-[10px] text-zinc-500">{t.path}</span></span>
          </Button>
          <Button variant="ghost" title="登録を解除" onClick={() => nativeActions.launcherRemove(t.id).then(load)}><Trash2 size={16} /></Button>
        </div>
      ))}
      <Button
        disabled={!isTauri()}
        onClick={async () => {
          try {
            const t = await nativeActions.launcherAdd();
            if (t) {
              onChange({ type: "launch", targetId: t.id, name: t.name });
              await load();
            }
          } catch (e) {
            toast({ kind: "error", title: "登録できませんでした", lines: [errorMessage(e)] });
          }
        }}
      >
        <Plus size={16} />アプリを登録…
      </Button>
    </div>
  );
}

function HotkeyEditor({ value, onChange }: { value: string; onChange(v: string): void }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <input
        className={inputClass}
        readOnly
        value={value}
        placeholder="ここを選んでキーを押す（例: Ctrl+Shift+S）"
        onKeyDown={async (e) => {
          if (e.key === "Tab") return;
          e.preventDefault();
          const c = comboFromEvent(e.nativeEvent);
          if (!c) return;
          try {
            if (isTauri()) await nativeActions.validateKeys(c);
            onChange(c);
            setErr(null);
          } catch (x) {
            setErr(errorMessage(x));
          }
        }}
      />
      {err && <span className="block text-xs text-red-300">{err}</span>}
      <p className="text-xs text-zinc-400">キーは前面のアプリに届きます。TouchDesk 自身が前面にならないよう、表示設定の「フォーカスを奪わない」を ON にしてください（OBS などのグローバルホットキーは前面に関係なく動きます）。</p>
    </div>
  );
}

export function SimpleActionEditor({ a, onChange, allowMulti }: { a: Action; onChange(a: Action): void; allowMulti?: boolean }) {
  const presets = useSettings((s) => s.settings.audio.presets);
  const pages = useSettings((s) => s.settings.dashboard.pages);
  const types: Action["type"][] = allowMulti ? [...SIMPLE_TYPES, "multi"] : SIMPLE_TYPES;
  return (
    <div className="space-y-3">
      <Field label="動作の種類">
        <div className="grid grid-cols-2 gap-1">
          {types.map((t) => (
            <Button key={t} active={a.type === t} onClick={() => a.type !== t && onChange(defaultFor(t))}>{ACTION_LABELS[t]}</Button>
          ))}
        </div>
      </Field>
      {a.type === "launch" && <LaunchEditor a={a} onChange={onChange} />}
      {a.type === "url" && (
        <Field label="URL（https:// のみ）">
          <input className={inputClass} value={a.url} maxLength={2048} spellCheck={false} onChange={(e) => onChange({ ...a, url: e.target.value.trim() })} />
          {!/^https:\/\/[^\s"]+$/.test(a.url) && <span className="block text-xs text-red-300">https:// で始まる URL を入力してください</span>}
        </Field>
      )}
      {a.type === "hotkey" && <HotkeyEditor value={a.combo} onChange={(combo) => onChange({ ...a, combo })} />}
      {a.type === "media" && <Choice value={a.key} options={Object.entries(MEDIA_LABELS) as [typeof a.key, string][]} onChange={(key) => onChange({ ...a, key })} />}
      {a.type === "preset" &&
        (presets.length === 0 ? (
          <p className="text-sm text-zinc-400">プリセットがありません。メニューの「オーディオプリセット」で作成してください。</p>
        ) : (
          <Choice value={a.presetId} options={presets.map((p) => [p.id, p.name] as [string, string])} onChange={(presetId) => onChange({ ...a, presetId })} />
        ))}
      {a.type === "discord" && (
        <Choice value={a.op} options={[["mute", "ミュート切替"], ["deafen", "スピーカーミュート切替"], ["disconnect", "切断"], ["open", "Discord を開く"]]} onChange={(op) => onChange({ ...a, op })} />
      )}
      {a.type === "page" && <Choice value={a.pageId} options={pages.map((p) => [p.id, p.name || "（無題）"] as [string, string])} onChange={(pageId) => onChange({ ...a, pageId })} />}
      {a.type === "power" && (
        <div className="space-y-2">
          <Choice value={a.op} options={Object.entries(POWER_LABELS) as [typeof a.op, string][]} onChange={(op) => onChange({ ...a, op })} />
          <p className="text-xs text-amber-200">押すと必ず確認画面が出ます（誤タッチ防止）。再起動・シャットダウンでは、保存していない作業があるアプリが終了を止めることがあります（強制終了はしません）。</p>
        </div>
      )}
      {a.type === "multi" && <MultiEditor a={a} onChange={onChange} />}
    </div>
  );
}

function MultiEditor({ a, onChange }: { a: Extract<Action, { type: "multi" }>; onChange(a: Action): void }) {
  const [open, setOpen] = useState<number | null>(null);
  const set = (steps: SimpleAction[]) => onChange({ ...a, steps });
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-400">上から順に実行します。途中で失敗しても残りは実行し、結果をまとめて表示します。</p>
      {a.steps.map((s, i) => (
        <div key={i} className={cx("rounded-xl border border-white/10 p-2", open === i && "bg-white/5")}>
          <div className="flex items-center gap-1">
            <span className="w-6 text-center text-xs text-zinc-500">{i + 1}</span>
            <Button variant="ghost" className="min-w-0 flex-1 justify-start" onClick={() => setOpen(open === i ? null : i)}>{ACTION_LABELS[s.type]}</Button>
            <Button variant="ghost" title="上へ" disabled={i === 0} onClick={() => { const x = [...a.steps]; [x[i - 1], x[i]] = [x[i], x[i - 1]]; set(x); }}>↑</Button>
            <Button variant="ghost" title="削除" onClick={() => set(a.steps.filter((_, j) => j !== i))}><X size={16} /></Button>
          </div>
          {open === i && <div className="pt-2"><SimpleActionEditor a={s} onChange={(n) => set(a.steps.map((x, j) => (j === i ? (n as SimpleAction) : x)))} /></div>}
        </div>
      ))}
      <Button disabled={a.steps.length >= 10} onClick={() => { set([...a.steps, { type: "media", key: "MediaPlayPause" }]); setOpen(a.steps.length); }}><Plus size={16} />動作を追加</Button>
      <div className="flex items-center justify-between text-sm">
        <span>動作の間隔</span>
        <NumberStepper value={a.delayMs} min={0} max={5000} step={100} onChange={(delayMs) => onChange({ ...a, delayMs })} format={(v) => `${v} ms`} />
      </div>
    </div>
  );
}

