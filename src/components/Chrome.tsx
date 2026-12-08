// 通常モードの操作メニュー・ページ切替・トースト
import { CalendarDays, Headphones, Layers, LayoutGrid, Maximize, Menu, Minimize, Monitor, Palette, SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { Button, cx, useOverlay } from "./ui";
import { useSettings } from "../store/settings";
import { useUi } from "../store/ui";
import { applyDisplaySettings } from "../lib/display";

export function FloatingMenu() {
  const [open, setOpen] = useState(false);
  useOverlay(open);
  const { setEditMode, openPanel } = useUi();
  const display = useSettings((s) => s.settings.display);
  const updateDisplay = useSettings((s) => s.updateDisplay);
  const item = (icon: React.ReactNode, label: string, run: () => void) => (
    <button type="button" onClick={() => { setOpen(false); run(); }} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm active:bg-white/10">
      {icon}{label}
    </button>
  );
  return (
    <div data-float-ui className="fixed bottom-3 right-3 z-30 flex flex-col items-end gap-2">
      {open && (
        <div className="td-float w-60 rounded-2xl border border-white/10 bg-zinc-900/95 p-1 shadow-2xl backdrop-blur">
          {item(<LayoutGrid size={18} />, "レイアウトを編集", () => setEditMode(true))}
          {item(<Layers size={18} />, "オーディオプリセット", () => openPanel("presets"))}
          {item(<SlidersHorizontal size={18} />, "オーディオデバイス設定", () => openPanel("devices"))}
          {item(<CalendarDays size={18} />, "カレンダー設定", () => openPanel("calendar"))}
          {item(<Headphones size={18} />, "Discord 設定", () => openPanel("discord"))}
          {item(<Monitor size={18} />, "表示設定", () => openPanel("display"))}
          {item(<Palette size={18} />, "デザイン", () => openPanel("theme"))}
          {item(display.fullscreen ? <Minimize size={18} /> : <Maximize size={18} />, display.fullscreen ? "全画面を解除" : "全画面表示", () => {
            const next = { ...display, fullscreen: !display.fullscreen };
            updateDisplay({ fullscreen: next.fullscreen });
            void applyDisplaySettings(next);
          })}
        </div>
      )}
      <Button className="td-float !h-12 !w-12 rounded-full bg-zinc-800/80 backdrop-blur" title="メニュー" onClick={() => setOpen(!open)}>
        {open ? <X size={20} /> : <Menu size={20} />}
      </Button>
    </div>
  );
}

export function PageDots() {
  const d = useSettings((s) => s.settings.dashboard);
  const setActivePage = useSettings((s) => s.setActivePage);
  if (d.pages.length < 2) return null;
  return (
    <div data-float-ui className="fixed bottom-3 left-1/2 z-20 flex -translate-x-1/2 gap-1 rounded-full td-float bg-black/40 px-2 backdrop-blur">
      {d.pages.map((p) => (
        <button key={p.id} type="button" aria-label={p.name} onClick={() => setActivePage(p.id)} className="flex h-11 w-11 items-center justify-center">
          <span className={cx("h-2.5 rounded-full transition-all", p.id === d.activePageId ? "w-6 bg-[var(--accent)]" : "w-2.5 bg-white/30")} />
        </button>
      ))}
    </div>
  );
}

const KIND_STYLE = {
  success: "border-emerald-400/40 bg-emerald-950/90",
  error: "border-red-400/40 bg-red-950/90",
  warning: "border-amber-400/40 bg-amber-950/90",
  info: "border-white/15 bg-zinc-900/95",
};

export function Toasts() {
  const { toasts, dismiss } = useUi();
  return (
    <div className="pointer-events-none fixed left-1/2 top-3 z-50 flex w-[min(28rem,90vw)] -translate-x-1/2 flex-col gap-2">
      {toasts.map((t) => (
        <div key={t.id} role="status" className={cx("pointer-events-auto rounded-2xl border p-3 shadow-xl backdrop-blur", KIND_STYLE[t.kind])}>
          <div className="flex items-start gap-2">
            <span className="flex-1 text-sm font-semibold">{t.title}</span>
            <button type="button" aria-label="閉じる" className="-m-2 flex h-11 w-11 items-center justify-center text-zinc-400" onClick={() => dismiss(t.id)}><X size={16} /></button>
          </div>
          {t.lines?.map((l, i) => <div key={i} className="text-xs text-zinc-300">{l}</div>)}
          {t.action && <Button className="mt-2" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</Button>}
        </div>
      ))}
    </div>
  );
}
