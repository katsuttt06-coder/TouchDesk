// デザイン設定（テーマ・背景・ガラスの濃さ）
import { Check, MonitorSmartphone } from "lucide-react";
import { NumberStepper, Sheet, cx } from "./ui";
import { useSettings } from "../store/settings";
import { THEMES, WALLPAPERS } from "../lib/theme";
import { native } from "../lib/native";
import type { ThemeId, Wallpaper } from "../lib/schema";

const isDesktop = (w: Wallpaper) => w === "desktopBlur" || w === "desktopAcrylic";

/** テーマの見本（実際の CSS をそのまま使う） */
function ThemePreview({ id, wallpaper }: { id: ThemeId; wallpaper: Wallpaper }) {
  if (id === "classic")
    return (
      <div className="flex h-20 gap-1.5 rounded-lg p-1.5" style={{ background: "#0b0c0f" }}>
        <div className="flex-1 rounded-md border border-white/[0.06]" style={{ background: "#17181d" }} />
        <div className="flex flex-1 flex-col gap-1.5">
          <div className="flex-1 rounded-md border border-white/[0.06]" style={{ background: "#17181d" }} />
          <div className="flex-1 rounded-md border border-white/[0.06]" style={{ background: "#17181d" }} />
        </div>
      </div>
    );
  return (
    <div data-theme="liquid-glass" data-wallpaper={isDesktop(wallpaper) ? "aurora" : wallpaper} className="td-preview flex h-20 gap-1.5 rounded-lg p-1.5">
      <div className="td-widget relative flex-1 rounded-md" />
      <div className="flex flex-1 flex-col gap-1.5">
        <div className="td-widget relative flex-1 rounded-md" />
        <div className="td-widget relative flex-1 rounded-md" />
      </div>
    </div>
  );
}

export function ThemePanel({ onClose }: { onClose(): void }) {
  const theme = useSettings((s) => s.settings.theme);
  const updateTheme = useSettings((s) => s.updateTheme);
  const glass = theme.id === "liquidGlass";
  const available = native.available();

  return (
    <Sheet title="デザイン" onClose={onClose}>
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-xs text-zinc-400">テーマ</h3>
          <div className="grid grid-cols-2 gap-2">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => updateTheme({ id: t.id })}
                aria-pressed={theme.id === t.id}
                className={cx("flex flex-col gap-2 rounded-2xl border p-2 text-left", theme.id === t.id ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-white/10 active:bg-white/5")}
              >
                <ThemePreview id={t.id} wallpaper={theme.wallpaper} />
                <span className="flex items-center gap-1 text-sm font-medium">
                  {theme.id === t.id && <Check size={16} className="text-[var(--accent)]" />}
                  {t.name}
                </span>
                <span className="text-xs leading-snug text-zinc-400">{t.description}</span>
              </button>
            ))}
          </div>
        </section>

        {glass && (
          <>
            <section className="space-y-2">
              <h3 className="text-xs text-zinc-400">背景</h3>
              <div className="grid grid-cols-3 gap-2">
                {WALLPAPERS.map((w) => {
                  const desktop = isDesktop(w.id);
                  const disabled = desktop && !available;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => updateTheme({ wallpaper: w.id })}
                      aria-pressed={theme.wallpaper === w.id}
                      className={cx(
                        "flex min-h-11 flex-col gap-1 rounded-xl border p-1.5 text-left disabled:opacity-40",
                        theme.wallpaper === w.id ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-white/10",
                        desktop && "col-span-3",
                      )}
                    >
                      {desktop ? (
                        <span className="flex items-center gap-2 px-1 py-1">
                          <MonitorSmartphone size={20} className="shrink-0" />
                          <span>
                            <span className="block text-sm">{w.name}</span>
                            <span className="block text-xs leading-snug text-zinc-400">{disabled ? "ブラウザプレビューでは利用できません" : w.description}</span>
                          </span>
                        </span>
                      ) : (
                        <>
                          <span data-theme="liquid-glass" data-wallpaper={w.id} className="td-preview block h-10 rounded-lg" />
                          <span className="px-0.5 text-xs">{w.name}</span>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
              {theme.wallpaper === "solid" && <p className="text-xs text-zinc-500">色は編集モードのツールバーの「背景」で変更できます。</p>}
            </section>

            <section className="space-y-3">
              <h3 className="text-xs text-zinc-400">ガラス</h3>
              <div className="flex items-center justify-between">
                <span className="text-sm">濃さ</span>
                <NumberStepper value={Math.round(theme.tint * 100)} min={0} max={100} step={5} format={(v) => `${v}%`} onChange={(v) => updateTheme({ tint: v / 100 })} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">ぼかし</span>
                <NumberStepper value={theme.blur} min={0} max={60} step={4} format={(v) => `${v}px`} onChange={(blur) => updateTheme({ blur })} />
              </div>
              <p className="text-xs leading-relaxed text-zinc-500">
                文字が読みにくいときは「濃さ」を上げてください。ウィジェットごとの背景色（編集モード → 外観）を指定すると、その色がガラスにうっすら混ざります。
              </p>
            </section>
          </>
        )}
      </div>
    </Sheet>
  );
}
