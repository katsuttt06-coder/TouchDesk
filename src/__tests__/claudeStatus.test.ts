import { describe, expect, it } from "vitest";
import { ago, needsAttention, visibleSessions } from "../lib/claudeStatus";
import type { ClaudeSession, ClaudeState } from "../lib/native";

const s = (id: string, state: ClaudeState, updatedMs: number): ClaudeSession => ({ sessionId: id, project: id, state, detail: null, updatedMs });
const now = 10 * 3600_000;

describe("Claude Code の作業状況", () => {
  it("入力待ちが先頭、同じ状態は新しい順", () => {
    const list = [s("a", "working", now - 1000), s("b", "waiting", now - 5000), s("c", "done", now - 2000), s("d", "working", now)];
    expect(visibleSessions(list, now, 0).map((x) => x.sessionId)).toEqual(["b", "d", "a", "c"]);
  });
  it("古い完了・待機中は隠す（作業中・入力待ちは隠さない）", () => {
    const list = [s("a", "done", now - 61 * 60_000), s("b", "idle", now - 5 * 60_000), s("c", "waiting", now - 120 * 60_000)];
    expect(visibleSessions(list, now, 60).map((x) => x.sessionId)).toEqual(["c", "b"]);
  });
  it("タップで確認したら光らない。状態が更新されたらまた光る", () => {
    const w = s("a", "waiting", 100);
    expect(needsAttention(w, undefined)).toBe(true);
    expect(needsAttention(w, 100)).toBe(false);
    expect(needsAttention({ ...w, updatedMs: 200 }, 100)).toBe(true);
    expect(needsAttention(s("b", "working", 1), undefined)).toBe(false);
  });
  it("経過時間", () => {
    expect(ago(now - 10_000, now)).toBe("たった今");
    expect(ago(now - 5 * 60_000, now)).toBe("5 分前");
    expect(ago(now - 3 * 3600_000, now)).toBe("3 時間前");
  });
});
