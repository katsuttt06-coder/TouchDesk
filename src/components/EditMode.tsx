import { Check, Copy, Download, FilePlus2, Trash2, Upload, X } from "lucide-react";
import { useState } from "react";
import { Button, ColorInput, Field, NumberStepper, Toggle, IconPicker, cx, inputClass } from "./ui";
import { useSettings } from "../store/settings";
import { useUi } from "../store/ui";
import { getWidgetDef, listWidgetDefs, resolveSettings } from "../widgets/registry";

export function EditToolbar() {
  const { settings, setActivePage, addPage, removePage, renamePage, exportLayout, importLayout, setBackground } = useSettings();
  const setEditMode = useUi((s) => s.setEditMode);
  const d = settings.dashboard;
  const active = d.pages.find((p) => p.id === d.activePageId) ?? d.pages[0];
  const [confirmPage, setConfirmPage] = useState(false);
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 overflow-x-auto border-b border-white/10 bg-zinc-950 px-3">
      <span className="mr-1 text-sm font-semibold text-[var(--accent)]">編集モード</span>
      <div className="flex items-center gap-1">
        {d.pages.map((p) => (
          <Button key={p.id} active={p.id === d.activePageId} onClick={() => setActivePage(p.id)}>{p.name}</Button>
        ))}
        <Button title="ページを追加" onClick={addPage}><FilePlus2 size={18} /></Button>
      </div>
      <input className={cx(inputClass, "!w-36")} value={active.name} maxLength={40} aria-label="ページ名" onChange={(e) => renamePage(active.id, e.target.value)} />
      {d.pages.length > 1 &&
        (confirmPage ? (
          <Button variant="danger" onClick={() => { removePage(active.id); setConfirmPage(false); }}>ページを削除する</Button>
        ) : (
          <Button variant="ghost" title="ページを削除" onClick={() => setConfirmPage(true)}><Trash2 size={18} /></Button>
        ))}
      <span className="flex-1" />
      <label className="flex items-center gap-1 text-xs text-zinc-400">背景<input type="color" value={d.background.color.length === 7 ? d.background.color : "#0b0c0f"} onChange={(e) => setBackground(e.target.value)} className="h-9 w-10 rounded bg-transparent" /></label>
      <Button title="レイアウトをインポート" onClick={() => void importLayout()}><Upload size={18} /></Button>
      <Button title="レイアウトをエクスポート" onClick={() => void exportLayout()}><Download size={18} /></Button>
      <Button variant="primary" onClick={() => setEditMode(false)}><Check size={18} />完了</Button>
    </div>
  );
}

export function WidgetPalette() {
  const addWidget = useSettings((s) => s.addWidget);
  const select = useUi((s) => s.select);
  return (
    <aside className="flex w-56 shrink-0 flex-col gap-2 overflow-y-auto border-r border-white/10 bg-zinc-950 p-3">
      <h3 className="text-xs text-zinc-400">ウィジェットを追加</h3>
      {listWidgetDefs().map((def) => (
        <button
          key={def.type}
          type="button"
          onClick={() => {
            const id = addWidget(def.type);
            if (id) select(id);
          }}
          className="flex min-h-14 items-center gap-3 rounded-xl bg-white/5 p-2 text-left active:bg-white/10"
        >
          <def.icon size={22} className="shrink-0 text-[var(--accent)]" />
          <span>
            <span className="block text-sm">{def.displayName}</span>
            <span className="block text-[11px] leading-tight text-zinc-500">{def.description}</span>
          </span>
        </button>
      ))}
      <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">PC モニター・カレンダー・Discord は今後のフェーズで追加予定です。</p>
    </aside>
  );
}

export function WidgetInspector() {
  const selectedId = useUi((s) => s.selectedWidgetId);
  const select = useUi((s) => s.select);
  const page = useSettings((s) => s.activePage());
  const { updateWidget, updateAppearance, removeWidget, duplicateWidget } = useSettings();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const w = page.widgets.find((x) => x.id === selectedId);

  if (!w)
    return (
      <aside className="flex w-80 shrink-0 items-center justify-center border-l border-white/10 bg-zinc-950 p-4 text-center text-sm text-zinc-500">
        ウィジェットをタップすると設定を表示します。ドラッグで移動、四隅のハンドルでサイズ変更できます。
      </aside>
    );
  const def = getWidgetDef(w.type);
  const a = w.appearance;
  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-white/10 bg-zinc-950">
      <div className="flex items-center gap-2 border-b border-white/10 p-2">
        <span className="flex-1 truncate pl-2 text-sm font-semibold">{def?.displayName ?? w.type}</span>
        <Button variant="ghost" title="複製" onClick={() => { const id = duplicateWidget(w.id); if (id) select(id); }}><Copy size={18} /></Button>
        {confirmDelete ? (
          <Button variant="danger" onClick={() => { removeWidget(w.id); select(null); setConfirmDelete(false); }}>削除する</Button>
        ) : (
          <Button variant="ghost" title="削除" onClick={() => setConfirmDelete(true)}><Trash2 size={18} /></Button>
        )}
        <Button variant="ghost" title="閉じる" onClick={() => select(null)}><X size={18} /></Button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto p-3">
        <Field label="タイトル（空欄で非表示）">
          <input className={inputClass} maxLength={80} value={w.title ?? ""} onChange={(e) => updateWidget(w.id, { title: e.target.value || undefined })} />
        </Field>
        {def?.SettingsComponent && (
          <section className="space-y-2">
            <h3 className="text-xs text-zinc-400">ウィジェット設定</h3>
            <def.SettingsComponent settings={resolveSettings(def, w.settings)} onChange={(s: unknown) => updateWidget(w.id, { settings: s as Record<string, unknown> })} />
          </section>
        )}
        <section className="space-y-3">
          <h3 className="text-xs text-zinc-400">外観</h3>
          <Field label="背景色"><ColorInput value={a.bg} allowClear onChange={(v) => updateAppearance(w.id, { bg: v })} /></Field>
          <Field label="文字色"><ColorInput value={a.fg} allowClear onChange={(v) => updateAppearance(w.id, { fg: v })} /></Field>
          <Field label="アクセントカラー"><ColorInput value={a.accent} allowClear onChange={(v) => updateAppearance(w.id, { accent: v })} /></Field>
          <div className="flex items-center justify-between"><span className="text-sm">不透明度</span><NumberStepper value={a.opacity ?? 1} min={0.1} max={1} step={0.1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAppearance(w.id, { opacity: v })} /></div>
          <div className="flex items-center justify-between"><span className="text-sm">角丸</span><NumberStepper value={a.radius ?? 18} min={0} max={48} step={2} format={(v) => `${v}px`} onChange={(v) => updateAppearance(w.id, { radius: v })} /></div>
          <div className="flex items-center justify-between"><span className="text-sm">文字サイズ</span><NumberStepper value={a.fontScale ?? 1} min={0.6} max={2} step={0.1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateAppearance(w.id, { fontScale: v })} /></div>
          <Toggle label="枠線" checked={a.border !== false} onChange={(v) => updateAppearance(w.id, { border: v })} />
          <Field label="アイコン（対応ウィジェットのみ）"><IconPicker value={a.icon} onChange={(v) => updateAppearance(w.id, { icon: v })} /></Field>
        </section>
        <p className="font-mono text-[10px] text-zinc-600">位置 ({w.layout.x}, {w.layout.y})・サイズ {w.layout.w}×{w.layout.h}</p>
      </div>
    </aside>
  );
}
