import { CalendarDays, ExternalLink, Loader2, LogIn, LogOut, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Field, NumberStepper, Sheet, Toggle, inputClass } from "./ui";
import { useCalendar } from "../store/calendar";
import { useSettings } from "../store/settings";
import { toast } from "../store/ui";
import { errorMessage, type CalendarInfo } from "../lib/native";

export function CalendarPanel({ onClose }: { onClose(): void }) {
  const { provider, status, refreshStatus, refresh } = useCalendar();
  const { settings, updateCalendar } = useSettings();
  const cal = settings.calendar;
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [list, setList] = useState<CalendarInfo[] | null>(null);

  const run = async (name: string, f: () => Promise<void>) => {
    setBusy(name);
    try {
      await f();
    } catch (e) {
      toast({ kind: "error", title: "失敗しました", lines: [errorMessage(e)] });
    } finally {
      setBusy(null);
      await refreshStatus();
    }
  };
  const loadList = () =>
    run("list", async () => {
      const l = await provider.list();
      setList(l);
      // 名前・色の変更を反映し、消えたカレンダーは選択から外す
      const byId = new Map(l.map((c) => [c.id, c]));
      const kept = cal.calendars.filter((c) => byId.has(c.id)).map((c) => byId.get(c.id)!);
      if (cal.calendars.length === 0) {
        const primary = l.find((c) => c.primary);
        if (primary) updateCalendar({ calendars: [primary] });
      } else if (JSON.stringify(kept) !== JSON.stringify(cal.calendars)) updateCalendar({ calendars: kept });
    });

  useEffect(() => {
    void refreshStatus().then((s) => { if (s?.signedIn) void loadList(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (c: CalendarInfo) => {
    const has = cal.calendars.some((x) => x.id === c.id);
    if (!has && cal.calendars.length >= 30) return toast({ kind: "warning", title: "選択できるのは 30 個までです" });
    updateCalendar({ calendars: has ? cal.calendars.filter((x) => x.id !== c.id) : [...cal.calendars, c] });
  };

  if (provider.kind === "unavailable")
    return (
      <Sheet title="カレンダー設定" onClose={onClose}>
        <p className="text-sm text-zinc-400">ブラウザプレビューでは利用できません。TouchDesk アプリから設定してください。</p>
      </Sheet>
    );

  return (
    <Sheet title="カレンダー設定" onClose={onClose}>
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><CalendarDays size={16} />{provider.label}</h3>
          <div className="text-sm">
            状態：{status === null ? "確認中…" : status.signedIn ? <span className="text-emerald-300">サインイン済み（読み取り専用）</span> : status.clientConfigured ? "未サインイン" : "接続設定が必要"}
          </div>
        </section>

        {status && !status.clientConfigured && (
          <section className="space-y-3 rounded-2xl bg-white/5 p-3">
            <h4 className="text-sm font-semibold">1. Google Cloud の OAuth クライアントを登録</h4>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-zinc-300">
              <li>Google Cloud コンソールでプロジェクトを作成し、「Google Calendar API」を有効にする</li>
              <li>「OAuth 同意画面」を外部・テストで作成し、テストユーザーに自分の Google アカウントを追加</li>
              <li>「認証情報」→「OAuth クライアント ID」→ 種類「デスクトップ アプリ」で作成</li>
              <li>表示されたクライアント ID とクライアント シークレットを下に入力</li>
            </ol>
            <p className="text-xs text-amber-200">テスト状態のアプリでは、Google の仕様により 7 日ごとに再サインインが必要になります。</p>
            <Field label="クライアント ID（〜.apps.googleusercontent.com）">
              <input className={inputClass} value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" spellCheck={false} />
            </Field>
            <Field label="クライアント シークレット">
              <input className={inputClass} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
            </Field>
            <p className="text-xs text-zinc-500">入力した値は Windows の資格情報マネージャーに保存され、設定ファイルには書き込まれません。</p>
            <Button variant="primary" disabled={!clientId || !secret || busy !== null} onClick={() => run("client", async () => { await provider.setClient(clientId.trim(), secret.trim()); setSecret(""); toast({ kind: "success", title: "保存しました" }); })}>
              保存
            </Button>
          </section>
        )}

        {status?.clientConfigured && !status.signedIn && (
          <section className="space-y-2">
            <p className="text-xs text-zinc-400">ブラウザで Google のログイン画面が開きます。許可すると TouchDesk に戻ります（5 分以内）。</p>
            <Button variant="primary" disabled={busy !== null} onClick={() => run("signin", async () => { await provider.signIn(); toast({ kind: "success", title: "サインインしました" }); await loadList(); })}>
              {busy === "signin" ? <Loader2 size={16} className="animate-spin" /> : <LogIn size={16} />}
              {busy === "signin" ? "ブラウザで許可してください…" : "Google でサインイン"}
            </Button>
          </section>
        )}

        {status?.signedIn && (
          <section className="space-y-2">
            <div className="flex items-center">
              <h4 className="flex-1 text-sm font-semibold">表示するカレンダー</h4>
              <Button variant="ghost" title="一覧を再取得" disabled={busy !== null} onClick={() => void loadList()}>{busy === "list" ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}</Button>
            </div>
            {list === null ? (
              <div className="text-sm text-zinc-500">{busy === "list" ? "読み込み中…" : "一覧を取得できませんでした"}</div>
            ) : (
              list.map((c) => (
                <div key={c.id} className="flex items-center gap-2">
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: c.color }} />
                  <div className="min-w-0 flex-1"><Toggle label={c.name + (c.primary ? "（メイン）" : "")} checked={cal.calendars.some((x) => x.id === c.id)} onChange={() => toggle(c)} /></div>
                </div>
              ))
            )}
          </section>
        )}

        <section className="space-y-2">
          <h4 className="text-sm font-semibold">自動更新</h4>
          <div className="flex items-center justify-between text-sm">
            <span>更新間隔</span>
            <NumberStepper value={cal.refreshMin} min={5} max={240} step={5} onChange={(v) => updateCalendar({ refreshMin: v })} format={(v) => `${v} 分`} />
          </div>
          <p className="text-xs text-zinc-500">カレンダーウィジェットが表示されている間だけ更新します。</p>
          <Button disabled={!status?.signedIn} onClick={() => void refresh()}><RefreshCw size={16} />今すぐ更新</Button>
        </section>

        <section className="flex flex-wrap gap-2 border-t border-white/10 pt-4">
          <Button onClick={() => void provider.open(null)}><ExternalLink size={16} />ブラウザで開く</Button>
          {status?.signedIn && (
            <Button variant="danger" disabled={busy !== null} onClick={() => run("signout", async () => { await provider.signOut(false); setList(null); })}><LogOut size={16} />サインアウト</Button>
          )}
          {status?.clientConfigured && (
            <Button variant="danger" disabled={busy !== null} onClick={() => run("forget", async () => { await provider.signOut(true); setList(null); })}><Trash2 size={16} />接続設定を削除</Button>
          )}
        </section>
      </div>
    </Sheet>
  );
}
