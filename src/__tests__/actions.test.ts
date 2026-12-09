import { beforeEach, describe, expect, it } from "vitest";
import { ActionSchema, runAction } from "../lib/actions";
import { useSettings } from "../store/settings";
import { createDefaultSettings } from "../store/defaults";

describe("actions", () => {
  beforeEach(() => {
    const s = createDefaultSettings(1920, 1080);
    s.dashboard.pages.push({ id: "p2", name: "2", widgets: [] });
    useSettings.setState({ settings: s, loaded: true });
  });

  it("ページ切替", async () => {
    const r = await runAction({ type: "page", pageId: "p2" });
    expect(r.ok).toBe(true);
    expect(useSettings.getState().settings.dashboard.activePageId).toBe("p2");
  });

  it("複数の動作は失敗しても続け、部分成功を返す", async () => {
    const r = await runAction({ type: "multi", delayMs: 0, steps: [{ type: "url", url: "https://example.com" }, { type: "page", pageId: "p2" }, { type: "preset", presetId: "nope" }] });
    expect(r.ok).toBe(false);
    expect(r.results.map((x) => x.ok)).toEqual([false, true, false]); // ブラウザでは URL を開けない
    expect(r.results[2].message).toContain("プリセット");
  });

  it("スキーマ: 入れ子の複数動作は不可", () => {
    expect(ActionSchema.safeParse({ type: "multi", delayMs: 0, steps: [{ type: "multi", delayMs: 0, steps: [] }] }).success).toBe(false);
    expect(ActionSchema.safeParse({ type: "media", key: "MediaNext" }).success).toBe(true);
  });
});

import { mustConfirm } from "../lib/actions";
describe("電源操作の確認", () => {
  it("電源操作を含む動作は必ず確認", () => {
    expect(mustConfirm({ type: "power", op: "shutdown" })).toBe(true);
    expect(mustConfirm({ type: "multi", delayMs: 0, steps: [{ type: "media", key: "MediaNext" }, { type: "power", op: "sleep" }] })).toBe(true);
    expect(mustConfirm({ type: "media", key: "MediaNext" })).toBe(false);
  });
});
