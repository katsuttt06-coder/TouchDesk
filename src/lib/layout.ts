// グリッド配置の純粋関数（テスト対象）
import type { GridSettings, WidgetInstance } from "./schema";

type Rect = { x: number; y: number; w: number; h: number };

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** 空いている位置を左上から探す。見つからなければ null */
export function findFreeSpot(widgets: Pick<WidgetInstance, "layout">[], grid: GridSettings, w: number, h: number): Rect | null {
  const ww = Math.min(w, grid.cols);
  const hh = Math.min(h, grid.rows);
  for (let y = 0; y + hh <= grid.rows; y++) {
    for (let x = 0; x + ww <= grid.cols; x++) {
      const r = { x, y, w: ww, h: hh };
      if (!widgets.some((o) => overlaps(r, o.layout))) return r;
    }
  }
  return null;
}

/** グリッド変更時にはみ出したウィジェットを範囲内に収める */
export function clampToGrid(rect: Rect, grid: GridSettings, min: { w: number; h: number }): Rect {
  const w = Math.max(Math.min(min.w, grid.cols), Math.min(rect.w, grid.cols));
  const h = Math.max(Math.min(min.h, grid.rows), Math.min(rect.h, grid.rows));
  const x = Math.max(0, Math.min(rect.x, grid.cols - w));
  const y = Math.max(0, Math.min(rect.y, grid.rows - h));
  return { x, y, w, h };
}
