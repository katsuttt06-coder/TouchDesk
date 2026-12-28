/** ブラウザウィジェットのツールバーの太さ（タッチターゲットと同じ 44px） */
export const TOOLBAR_SIZE = 44;

export type ToolbarSide = "top" | "left" | "right";

/** w×h の中に収まる 16:9 の動画の幅 */
const videoWidth = (w: number, h: number) => Math.min(w, (h * 16) / 9);

/** 16:9 の動画が大きく映る側を選ぶ。横長のタイルでは左に置くと高さを全部使える */
export function autoToolbarSide(width: number, height: number): ToolbarSide {
  return videoWidth(width - TOOLBAR_SIZE, height) > videoWidth(width, height - TOOLBAR_SIZE) ? "left" : "top";
}

/** 「動画を大きく表示」が効くサイトか（YouTube 本体のみ。YouTube Music などは対象外） */
export function supportsWideVideo(url: string): boolean {
  try {
    return new URL(url).hostname === "www.youtube.com";
  } catch {
    return false;
  }
}

export interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 手前に出したいボタンと重ならない範囲。上下左右のうち、動画が最も大きく残る側を削る */
export function avoidFloats(area: Edges, floats: Edges[], gap = 4): Edges {
  let r: Edges = { left: area.left, top: area.top, right: area.right, bottom: area.bottom };
  for (const f of floats) {
    if (f.right <= f.left || f.left >= r.right || f.right <= r.left || f.top >= r.bottom || f.bottom <= r.top) continue;
    const size = (e: Edges) => videoWidth(Math.max(0, e.right - e.left), Math.max(0, e.bottom - e.top));
    r = [
      { ...r, bottom: f.top - gap },
      { ...r, right: f.left - gap },
      { ...r, left: f.right + gap },
      { ...r, top: f.bottom + gap },
    ].reduce((best, c) => (size(c) > size(best) ? c : best));
  }
  return r;
}
