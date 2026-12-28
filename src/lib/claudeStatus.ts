// Claude Code の作業状況ウィジェットの表示ロジック（純粋関数。単体テストあり）
import type { ClaudeSession, ClaudeState } from "./native";

export const stateLabel: Record<ClaudeState, string> = {
  waiting: "入力待ち",
  working: "作業中",
  error: "エラー",
  done: "完了",
  idle: "待機中",
};

export const stateColor: Record<ClaudeState, string> = {
  waiting: "#fbbf24",
  working: "#38bdf8",
  error: "#f87171",
  done: "#4ade80",
  idle: "#a1a1aa",
};

const order: Record<ClaudeState, number> = { waiting: 0, error: 1, working: 2, done: 3, idle: 4 };

/** 表示するセッション: 入力待ちを先頭に、同じ状態なら新しい順。完了・待機中は hideAfterMin 分で隠す（0 = 隠さない） */
export function visibleSessions(list: ClaudeSession[], nowMs: number, hideAfterMin: number): ClaudeSession[] {
  return list
    .filter((s) => hideAfterMin <= 0 || !(s.state === "done" || s.state === "idle") || nowMs - s.updatedMs <= hideAfterMin * 60_000)
    .sort((a, b) => order[a.state] - order[b.state] || b.updatedMs - a.updatedMs);
}

/** 光らせるか: 入力待ち・エラーで、まだタップして確認していないもの */
export function needsAttention(s: ClaudeSession, ackedAt: number | undefined): boolean {
  return (s.state === "waiting" || s.state === "error") && ackedAt !== s.updatedMs;
}

export function ago(ms: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (sec < 60) return "たった今";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分前`;
  return `${Math.floor(min / 60)} 時間前`;
}
