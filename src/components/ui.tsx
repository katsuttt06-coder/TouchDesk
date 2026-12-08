// 共通 UI 部品（タッチターゲットは 44px 以上）
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { ICONS } from "../lib/icons";
import { useUi } from "../store/ui";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Button({
  children, onClick, variant = "default", className, disabled, title, active,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "default" | "primary" | "danger" | "ghost";
  className?: string;
  disabled?: boolean;
  title?: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "no-drag inline-flex min-h-11 min-w-11 select-none items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors active:scale-[0.97] disabled:opacity-40",
        variant === "default" && "td-btn bg-white/8 text-zinc-100 active:bg-white/15",
        variant === "primary" && "bg-[var(--accent)] text-black active:brightness-110",
        variant === "danger" && "bg-red-500/15 text-red-300 active:bg-red-500/30",
        variant === "ghost" && "text-zinc-300 active:bg-white/10",
        active && "ring-2 ring-[var(--accent)]",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange(v: boolean): void; label: string; description?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="no-drag flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left active:bg-white/5">
      <span className="flex-1">
        <span className="block text-sm">{label}</span>
        {description && <span className="block text-xs text-zinc-400">{description}</span>}
      </span>
      <span className={cx("relative h-7 w-12 shrink-0 rounded-full transition-colors", checked ? "bg-[var(--accent)]" : "bg-white/15")}>
        <span className={cx("absolute top-1 h-5 w-5 rounded-full bg-white transition-all", checked ? "left-6" : "left-1")} />
      </span>
    </button>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-zinc-400">{label}</span>
      {children}
    </label>
  );
}

export const inputClass = "no-drag min-h-11 w-full rounded-xl border border-white/10 bg-black/40 px-3 text-sm text-zinc-100 outline-none focus:border-[var(--accent)]";

export function NumberStepper({ value, min, max, step = 1, onChange, format }: { value: number; min: number; max: number; step?: number; onChange(v: number): void; format?: (v: number) => string }) {
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  return (
    <div className="flex items-center gap-2">
      <Button onClick={() => onChange(clamp(value - step))} disabled={value <= min}>−</Button>
      <span className="min-w-14 text-center tabular-nums">{format ? format(value) : value}</span>
      <Button onClick={() => onChange(clamp(value + step))} disabled={value >= max}>＋</Button>
    </div>
  );
}

export function ColorInput({ value, onChange, allowClear }: { value?: string; onChange(v: string | undefined): void; allowClear?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <input type="color" value={value && value.length === 7 ? value : "#000000"} onChange={(e) => onChange(e.target.value)} className="no-drag h-11 w-14 cursor-pointer rounded-lg border border-white/10 bg-transparent" />
      <span className="flex-1 font-mono text-xs text-zinc-400">{value ?? "既定"}</span>
      {allowClear && value && <Button variant="ghost" onClick={() => onChange(undefined)}>既定に戻す</Button>}
    </div>
  );
}

export function IconPicker({ value, onChange }: { value?: string; onChange(v: string | undefined): void }) {
  return (
    <div className="grid grid-cols-6 gap-1">
      <button type="button" onClick={() => onChange(undefined)} className={cx("no-drag h-11 rounded-lg text-xs", !value ? "bg-[var(--accent)]/25 ring-1 ring-[var(--accent)]" : "bg-white/5")}>自動</button>
      {Object.entries(ICONS).map(([name, Icon]) => (
        <button key={name} type="button" onClick={() => onChange(name)} aria-label={name} className={cx("no-drag flex h-11 items-center justify-center rounded-lg", value === name ? "bg-[var(--accent)]/25 ring-1 ring-[var(--accent)]" : "bg-white/5")}>
          <Icon size={20} />
        </button>
      ))}
    </div>
  );
}

/** 指で操作しやすい音量スライダー。ドラッグ中はローカル値を表示し、送信は間引く。 */
export function Slider({ value, onChange, disabled, label, accent }: { value: number | null; onChange(v: number): void; disabled?: boolean; label: string; accent?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const last = useRef(0);
  const pendingVal = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const shown = drag ?? value;
  const send = (v: number, force = false) => {
    pendingVal.current = v;
    const now = performance.now();
    const fire = () => {
      last.current = performance.now();
      if (pendingVal.current !== null) onChange(pendingVal.current);
      pendingVal.current = null;
    };
    window.clearTimeout(timer.current);
    if (force || now - last.current > 60) fire();
    else timer.current = window.setTimeout(fire, 60);
  };
  const fromEvent = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * 100) / 100;
  };
  const isDisabled = disabled || value === null;
  return (
    <div
      ref={ref}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown === null ? undefined : Math.round(shown * 100)}
      tabIndex={0}
      className={cx("no-drag relative h-12 w-full touch-none select-none rounded-2xl bg-white/8", isDisabled && "opacity-40")}
      onPointerDown={(e) => {
        if (isDisabled) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const v = fromEvent(e.clientX);
        setDrag(v);
        send(v);
      }}
      onPointerMove={(e) => {
        if (drag === null) return;
        const v = fromEvent(e.clientX);
        setDrag(v);
        send(v);
      }}
      onPointerUp={(e) => {
        if (drag === null) return;
        send(fromEvent(e.clientX), true);
        setDrag(null);
      }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        if (isDisabled || value === null) return;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange(Math.min(1, value + 0.02));
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange(Math.max(0, value - 0.02));
      }}
    >
      <div className="absolute inset-y-0 left-0 rounded-2xl" style={{ width: `${(shown ?? 0) * 100}%`, background: accent ?? "var(--accent)", opacity: 0.85 }} />
      <div className="absolute inset-0 flex items-center justify-between px-4 text-sm font-semibold tabular-nums text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.85)]">
        <span className="truncate pr-2">{label}</span>
        <span>{shown === null ? "取得不可" : `${Math.round(shown * 100)}%`}</span>
      </div>
    </div>
  );
}

/** 表示中は埋め込みブラウザを隠す */
export function useOverlay(active = true) {
  useEffect(() => {
    if (!active) return;
    useUi.getState().pushOverlay();
    return () => useUi.getState().popOverlay();
  }, [active]);
}

export function Sheet({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  useOverlay();
  // ウィジェット内から開いても画面全体に出すため body に描画する（グリッドの transform の影響を受けない）
  return createPortal(
    <div className="td-scrim fixed inset-0 z-40 flex items-stretch justify-end bg-black/60" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx("td-sheet flex h-full w-full flex-col border-l border-white/10 bg-zinc-950", wide ? "max-w-3xl" : "max-w-md")}>
        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2">
          <h2 className="flex-1 text-base font-semibold">{title}</h2>
          <Button variant="ghost" onClick={onClose} title="閉じる"><X size={20} /></Button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** ウィジェット単位のエラー境界（1 つのウィジェットの失敗で全体を止めない） */
export class ErrorBoundary extends Component<{ children: ReactNode; label: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(`[widget:${this.props.label}]`, error);
  }
  render() {
    if (this.state.error)
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-sm text-red-300">
          <span>「{this.props.label}」でエラーが発生しました</span>
          <span className="text-xs text-zinc-500">{this.state.error.message}</span>
          <Button onClick={() => this.setState({ error: null })}>再読み込み</Button>
        </div>
      );
    return this.props.children;
  }
}
