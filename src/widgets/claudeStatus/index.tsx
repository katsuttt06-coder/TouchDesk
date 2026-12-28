// Claude Code の作業状況: セッションごとに「作業中」「入力待ち」「完了」を表示し、入力待ちで光らせる。
// 状態は Claude Code のフックが書いたファイルを読むだけ。表示中かつウィンドウが見えている間だけ数秒ごとに読む（ルール 10）。
import { Bot, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, Field, NumberStepper, cx } from "../../components/ui";
import { errorMessage, isTauri, nativeClaude, type ClaudeHookSetup, type ClaudeSession } from "../../lib/native";
import { ago, needsAttention, stateColor, stateLabel, visibleSessions } from "../../lib/claudeStatus";
import { toast } from "../../store/ui";

const schema = z.object({
  /** 完了・待機中を隠すまでの分数（0 = 隠さない） */
  hideAfterMin: z.number().int().min(0).max(1440),
  pollSec: z.number().int().min(1).max(30),
});
type S = z.infer<typeof schema>;

function useVisible() {
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

function useSessions(active: boolean, pollSec: number) {
  const [list, setList] = useState<ClaudeSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let t: number | undefined;
    const tick = async () => {
      try {
        const l = await nativeClaude.sessions();
        if (alive) {
          setList(l);
          setError(null);
        }
      } catch (e) {
        if (alive) setError(errorMessage(e));
      }
      if (alive) t = window.setTimeout(tick, pollSec * 1000);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [active, pollSec]);
  return { list, error };
}

export const claudeStatusWidget = defineWidget<S>({
  type: "claudeStatus",
  displayName: "Claude Code の作業状況",
  description: "Claude Code のセッションごとに作業中・入力待ち・完了を表示（入力待ちで光る）。Claude Code のフック設定が必要",
  icon: Bot,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 2 },
  settingsSchema: schema,
  defaultSettings: { hideAfterMin: 60, pollSec: 2 },
  dataSources: [],
  Component({ settings, editMode }) {
    const visible = useVisible();
    const native = isTauri();
    const { list, error } = useSessions(native && visible, settings.pollSec);
    const acked = useRef(new Map<string, number>());
    const [, force] = useState(0);
    if (!native) return <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-400">ブラウザプレビューでは利用できません</div>;
    if (error) return <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-400">{error}</div>;
    if (!list) return <div className="flex h-full items-center justify-center text-sm text-zinc-400">読み込み中…</div>;
    const now = Date.now();
    const shown = visibleSessions(list, now, settings.hideAfterMin);
    if (!shown.length)
      return (
        <div className="flex h-full flex-col items-center justify-center gap-1 p-3 text-center text-sm text-zinc-400">
          <span>動いている Claude Code のセッションはありません</span>
          <span className="text-xs text-zinc-500">表示されないときは、ウィジェット設定の手順でフックを登録してください</span>
        </div>
      );
    return (
      <div className="flex h-full flex-col gap-1.5 overflow-hidden p-2">
        {shown.map((s) => {
          const glow = needsAttention(s, acked.current.get(s.sessionId));
          const color = stateColor[s.state];
          return (
            <button
              key={s.sessionId}
              type="button"
              disabled={editMode}
              onClick={() => {
                acked.current.set(s.sessionId, s.updatedMs);
                force((n) => n + 1);
              }}
              aria-label={`${s.project} ${stateLabel[s.state]}${glow ? "（タップで確認済みにする）" : ""}`}
              className={cx("no-drag flex min-h-11 w-full shrink-0 items-center gap-2 rounded-xl border px-3 text-left", glow ? "animate-pulse" : "border-white/10 bg-white/5")}
              style={glow ? { borderColor: color, background: `${color}22`, boxShadow: `0 0 16px ${color}66` } : undefined}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{s.project}</span>
                {s.detail && <span className="block truncate text-[11px] text-zinc-400">{s.detail}</span>}
              </span>
              <span className="shrink-0 text-right text-xs tabular-nums" style={{ color }}>
                {stateLabel[s.state]}
                <span className="block text-[10px] text-zinc-500">{ago(s.updatedMs, now)}</span>
              </span>
            </button>
          );
        })}
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    const set = (p: Partial<S>) => onChange({ ...settings, ...p });
    const [setup, setSetup] = useState<ClaudeHookSetup | null>(null);
    useEffect(() => {
      if (isTauri()) void nativeClaude.hookSetup().then(setSetup).catch(() => {});
    }, []);
    const copy = async () => {
      if (!setup?.settingsSnippet) return;
      try {
        await navigator.clipboard.writeText(setup.settingsSnippet);
        toast({ kind: "success", title: "コピーしました" });
      } catch {
        toast({ kind: "error", title: "コピーできませんでした" });
      }
    };
    return (
      <div className="space-y-3">
        <Field label="完了・待機中を隠すまで">
          <NumberStepper value={settings.hideAfterMin} min={0} max={1440} step={15} onChange={(hideAfterMin) => set({ hideAfterMin })} format={(v) => (v === 0 ? "隠さない" : `${v} 分`)} />
        </Field>
        <Field label="更新間隔">
          <NumberStepper value={settings.pollSec} min={1} max={30} onChange={(pollSec) => set({ pollSec })} format={(v) => `${v} 秒`} />
        </Field>
        <div className="space-y-2 rounded-xl border border-white/10 p-3 text-xs text-zinc-300">
          <div className="font-semibold">フックの設定（最初に 1 回）</div>
          <ol className="list-decimal space-y-1 pl-4 text-zinc-400">
            <li>下の内容を、ユーザーの <code>.claude\settings.json</code>（%USERPROFILE%\.claude\settings.json）に追加します。すでに "hooks" がある場合は中身を足してください。</li>
            <li>Claude Code を起動し直すと、このウィジェットに表示されます。</li>
          </ol>
          {setup ? (
            <>
              {!setup.hookExists && <div className="text-amber-300">フック用プログラム（touchdesk-claude-hook.exe）が TouchDesk と同じフォルダに見つかりません。ビルドし直してください。</div>}
              {setup.settingsSnippet && <pre className="max-h-48 overflow-auto rounded-lg bg-black/40 p-2 text-[10px] leading-snug select-text">{setup.settingsSnippet}</pre>}
              <Button onClick={() => void copy()} disabled={!setup.settingsSnippet}><Copy size={16} />設定内容をコピー</Button>
            </>
          ) : (
            <div className="text-zinc-500">TouchDesk アプリで開くと設定内容を表示します</div>
          )}
        </div>
      </div>
    );
  },
});
