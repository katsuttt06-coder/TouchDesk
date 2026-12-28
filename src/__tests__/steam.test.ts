import { describe, expect, it } from "vitest";
import { pageOf, playedAgo, sortGames } from "../lib/steam";

const g = (appId: number, name: string, lastPlayed: number | null) => ({ appId, name, lastPlayed, sizeBytes: null });
const games = [g(1, "Bゲーム", 100), g(2, "Aゲーム", null), g(3, "Cゲーム", 300), g(4, "Dゲーム", null)];

describe("Steam ライブラリ", () => {
  it("最近遊んだ順（未プレイは後ろに名前順）", () => {
    expect(sortGames(games, "recent").map((x) => x.appId)).toEqual([3, 1, 2, 4]);
  });
  it("名前順と非表示", () => {
    expect(sortGames(games, "name", [2]).map((x) => x.appId)).toEqual([1, 3, 4]);
  });
  it("ページ分け（範囲外は丸める）", () => {
    expect(pageOf([1, 2, 3, 4, 5], 2, 0)).toEqual({ items: [1, 2], page: 0, pages: 3 });
    expect(pageOf([1, 2, 3, 4, 5], 2, 9)).toEqual({ items: [5], page: 2, pages: 3 });
    expect(pageOf([], 4, 0)).toEqual({ items: [], page: 0, pages: 1 });
  });
  it("最終プレイの表記", () => {
    const now = 1_000_000 * 1000;
    expect(playedAgo(null, now)).toBeNull();
    expect(playedAgo(1_000_000 - 100, now)).toBe("今日");
    expect(playedAgo(1_000_000 - 86400 * 3, now)).toBe("3 日前");
    expect(playedAgo(1_000_000 - 86400 * 400, now)).toBe("1 年前");
  });
});
