// デザインテーマの適用。見た目は index.css の [data-theme] / [data-wallpaper] で切り替える
import type { ThemeId, ThemeSettings, Wallpaper } from "./schema";
import { errorMessage, native, type WindowEffectKind } from "./native";
import { toast } from "../store/ui";

export const THEMES: { id: ThemeId; name: string; description: string }[] = [
  { id: "classic", name: "クラシック", description: "黒基調のシンプルなデザイン（従来の見た目）" },
  { id: "liquidGlass", name: "リキッドガラス", description: "半透明のすりガラスに光の反射を重ねたデザイン" },
];

export const WALLPAPERS: { id: Wallpaper; name: string; description?: string }[] = [
  { id: "aurora", name: "オーロラ" },
  { id: "sunset", name: "サンセット" },
  { id: "ocean", name: "オーシャン" },
  { id: "graphite", name: "グラファイト" },
  { id: "solid", name: "単色", description: "編集モードの「背景」で選んだ色" },
  { id: "desktopBlur", name: "デスクトップを透かす（ぼかし）", description: "Windows のみ。TouchDesk を操作していない間も効果が続きます" },
  { id: "desktopAcrylic", name: "デスクトップを透かす（アクリル）", description: "Windows 11 のみ。TouchDesk が非アクティブの間は単色になることがあります" },
];

export function windowEffectFor(t: ThemeSettings): WindowEffectKind {
  if (t.id !== "liquidGlass") return "none";
  if (t.wallpaper === "desktopBlur") return "blur";
  if (t.wallpaper === "desktopAcrylic") return "acrylic";
  return "none";
}

/** HTML 側の属性・CSS 変数を設定する（同期） */
export function applyThemeDom(t: ThemeSettings): void {
  const root = document.documentElement;
  root.dataset.theme = t.id === "liquidGlass" ? "liquid-glass" : "classic";
  root.dataset.wallpaper = t.wallpaper;
  // デスクトップを透かすときは HTML の背景を透明にする（ブラウザプレビューでは効果がないため黒背景のまま）
  root.dataset.transparent = String(windowEffectFor(t) !== "none" && native.available());
  root.style.setProperty("--glass-tint", String(t.tint));
  root.style.setProperty("--glass-blur", `${t.blur}px`);
}

let lastEffect: WindowEffectKind | null = null;

/** テーマを反映。ウィンドウ効果は変わったときだけ OS に要求し、結果を確認する */
export async function applyTheme(t: ThemeSettings, opts: { notify?: boolean } = {}): Promise<void> {
  applyThemeDom(t);
  if (!native.available()) return;
  const effect = windowEffectFor(t);
  if (effect === lastEffect) return;
  try {
    const r = await native.setWindowEffect(effect);
    lastEffect = r.effect;
    if (!opts.notify || effect === "none") return;
    if (r.verified === false) {
      toast({ kind: "warning", title: "ウィンドウ効果を確認できませんでした", lines: ["Windows の「透明効果」がオフになっていないか確認してください（設定 → 個人用設定 → 色）。"] });
    } else {
      toast({ kind: "success", title: "デスクトップを透かす効果を適用しました", lines: r.verified === null ? ["Windows の「透明効果」がオフだと単色になります。"] : undefined });
    }
  } catch (e) {
    lastEffect = null;
    // HTML 側も不透明に戻して、透けたまま中身が読めない状態を避ける
    document.documentElement.dataset.transparent = "false";
    toast({ kind: "error", title: "ウィンドウ効果を適用できませんでした", lines: [errorMessage(e), "アプリ内の背景で表示しています。"] });
  }
}
