import { useEffect, useMemo, useRef, useState } from "react";
import GridLayout, { type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import { useSettings } from "../store/settings";
import { useUi } from "../store/ui";
import { WidgetFrame } from "./WidgetFrame";
import { getWidgetDef } from "../widgets/registry";

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setSize({ width: Math.floor(e.contentRect.width), height: Math.floor(e.contentRect.height) }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

export function Dashboard() {
  const page = useSettings((s) => s.activePage());
  const grid = useSettings((s) => s.settings.dashboard.grid);
  const applyLayouts = useSettings((s) => s.applyLayouts);
  const editMode = useUi((s) => s.editMode);
  const selected = useUi((s) => s.selectedWidgetId);
  const select = useUi((s) => s.select);
  const [ref, size] = useSize<HTMLDivElement>();

  // 画面の高さに行数が収まるように行の高さを計算（解像度に依存しない）
  const rowHeight = Math.max(20, (size.height - grid.gap * (grid.rows + 1)) / grid.rows);

  const layout: Layout[] = useMemo(
    () =>
      page.widgets.map((w) => {
        const def = getWidgetDef(w.type);
        return {
          i: w.id,
          ...w.layout,
          minW: Math.min(def?.minSize.w ?? 1, grid.cols),
          minH: Math.min(def?.minSize.h ?? 1, grid.rows),
        };
      }),
    [page.widgets, grid.cols, grid.rows],
  );

  const commit = (l: Layout[]) => applyLayouts(l.map(({ i, x, y, w, h }) => ({ i, x, y, w, h })));

  return (
    <div ref={ref} className="relative h-full w-full" onPointerDown={(e) => editMode && e.target === e.currentTarget && select(null)}>
      {size.width > 0 && (
        <GridLayout
          className="h-full"
          layout={layout}
          cols={grid.cols}
          width={size.width}
          rowHeight={rowHeight}
          margin={[grid.gap, grid.gap]}
          containerPadding={[grid.gap, grid.gap]}
          maxRows={grid.rows}
          compactType={null}
          preventCollision
          isBounded
          isDraggable={editMode}
          isResizable={editMode}
          resizeHandles={["se", "sw", "ne", "nw"]}
          draggableCancel=".no-drag"
          onDragStop={commit}
          onResizeStop={commit}
          useCSSTransforms
        >
          {page.widgets.map((w) => (
            <div key={w.id} onPointerUp={() => editMode && select(w.id)}>
              <WidgetFrame instance={w} editMode={editMode} selected={editMode && selected === w.id} />
            </div>
          ))}
        </GridLayout>
      )}
      {page.widgets.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-zinc-600">
          {editMode ? "左の一覧からウィジェットを追加してください" : "このページにはウィジェットがありません（右下のメニュー → 編集）"}
        </div>
      )}
    </div>
  );
}
