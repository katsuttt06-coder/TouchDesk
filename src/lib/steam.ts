// Steam ライブラリウィジェットの並べ替え・ページ分け（純粋関数。単体テストあり）
import type { SteamGame } from "./native";

export type SteamSort = "recent" | "name";

export function sortGames(games: SteamGame[], sort: SteamSort, hidden: number[] = []): SteamGame[] {
  const hide = new Set(hidden);
  const list = games.filter((g) => !hide.has(g.appId));
  const byName = (a: SteamGame, b: SteamGame) => a.name.localeCompare(b.name, "ja");
  if (sort === "name") return [...list].sort(byName);
  // 最近遊んだ順。未プレイは後ろに名前順
  return [...list].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || byName(a, b));
}

export function pageOf<T>(items: T[], perPage: number, page: number): { items: T[]; page: number; pages: number } {
  const per = Math.max(1, Math.floor(perPage));
  const pages = Math.max(1, Math.ceil(items.length / per));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { items: items.slice(p * per, p * per + per), page: p, pages };
}

/** 「3 日前」などの表記（未プレイは null） */
export function playedAgo(lastPlayed: number | null, nowMs = Date.now()): string | null {
  if (!lastPlayed) return null;
  const d = Math.floor((nowMs / 1000 - lastPlayed) / 86400);
  if (d <= 0) return "今日";
  if (d === 1) return "昨日";
  if (d < 30) return `${d} 日前`;
  if (d < 365) return `${Math.floor(d / 30)} か月前`;
  return `${Math.floor(d / 365)} 年前`;
}
