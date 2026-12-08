import { memo } from "react";
import type { CSSProperties } from "react";
import { ErrorBoundary, cx } from "./ui";
import { getWidgetDef, resolveSettings } from "../widgets/registry";
import type { WidgetInstance } from "../lib/schema";
import { useSettings } from "../store/settings";

function hexWithAlpha(hex: string, alpha: number): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
  return hex + Math.round(alpha * 255).toString(16).padStart(2, "0");
}

export const WidgetFrame = memo(function WidgetFrame({ instance, editMode, selected }: { instance: WidgetInstance; editMode: boolean; selected: boolean }) {
  const def = getWidgetDef(instance.type);
  const a = instance.appearance;
  const glass = useSettings((s) => s.settings.theme.id === "liquidGlass");
  const style: CSSProperties = {
    // リキッドガラスでは背景を CSS（.td-widget）が描く。色を指定したウィジェットだけ、その色を薄く混ぜる
    ...(glass
      ? a.bg
        ? ({ "--widget-tint": hexWithAlpha(a.bg, Math.min(0.85, (a.opacity ?? 1) * 0.45)) } as CSSProperties)
        : {}
      : { background: hexWithAlpha(a.bg ?? "#17181d", a.opacity ?? 1) }),
    color: a.fg,
    borderRadius: a.radius ?? 18,
    fontSize: `${(a.fontScale ?? 1) * 100}%`,
    ...(a.accent ? ({ "--accent": a.accent } as CSSProperties) : {}),
  };
  return (
    <div
      data-tinted={glass && a.bg ? "" : undefined}
      data-borderless={a.border === false ? "" : undefined}
      className={cx(
        "td-widget relative h-full w-full overflow-hidden",
        a.border !== false && "border border-white/[0.06]",
        selected && "outline-3 outline-offset-2 outline-[var(--accent)]",
      )}
      style={style}
    >
      {instance.title && <div className="px-3 pt-2 text-xs font-semibold text-zinc-300">{instance.title}</div>}
      <div className={cx("absolute inset-0", instance.title && "top-6", editMode && "pointer-events-none")}>
        {def ? (
          <ErrorBoundary label={def.displayName}>
            <def.Component instance={instance} settings={resolveSettings(def, instance.settings)} editMode={editMode} />
          </ErrorBoundary>
        ) : (
          <div className="flex h-full items-center justify-center p-2 text-center text-sm text-zinc-500">未対応のウィジェット: {instance.type}</div>
        )}
      </div>
      {editMode && <div className="absolute inset-0 rounded-[inherit] bg-white/[0.02] ring-1 ring-inset ring-dashed ring-white/20" />}
    </div>
  );
});
