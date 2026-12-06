import { Headphones, RefreshCw, Send, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Field, Sheet, inputClass } from "./ui";
import { useDiscord } from "../store/discord";
import { useSettings } from "../store/settings";
import { toast } from "../store/ui";
import { errorMessage } from "../lib/native";
import { comboFromEvent } from "../lib/keys";

type KeyName = "mute" | "deafen" | "disconnect";
const LABELS: Record<KeyName, string> = { mute: "ミュート切り替え", deafen: "スピーカーミュート切り替え", disconnect: "通話から切断" };

function KeyCapture({ name }: { name: KeyName }) {
  const value = useSettings((s) => s.settings.discord.keys[name]);
  const updateKeys = useSettings((s) => s.updateDiscordKeys);
  const backend = useDiscord((s) => s.backend);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Field label={LABELS[name]}>
      <div className="flex gap-2">
        <input
          className={inputClass}
          readOnly
          value={value ?? ""}
          placeholder="ここを選んでキーを押す（例: Ctrl+Shift+M）"
          onKeyDown={async (e) => {
            if (e.key === "Tab") return;
            e.preventDefault();
            const c = comboFromEvent(e.nativeEvent);
            if (!c) return;
            try {
              await backend.validateKeys(c);
              updateKeys({ [name]: c });
              setErr(null);
            } catch (x) {
              setErr(errorMessage(x));
            }
          }}
        />
        <Button title="テスト送信" disabled={!value} onClick={() => value && backend.sendKeys(value).then(() => toast({ kind: "info", title: `${value} を送信しました` }), (x) => toast({ kind: "error", title: "送信できませんでした", lines: [errorMessage(x)] }))}><Send size={16} /></Button>
        <Button title="クリア" disabled={!value} onClick={() => updateKeys({ [name]: undefined })}><X size={16} /></Button>
      </div>
      {err && <span className="block text-xs text-red-300">{err}</span>}
    </Field>
  );
}

const RPC_TEXT = {
  disabled: "未設定（キー送信モードで動作）",
  connecting: "接続中…",
  notRunning: "Discord に接続できません（起動していない可能性があります）",
  authorizing: "Discord の画面で許可してください",
  connected: "接続中（状態を取得できます）",
  error: "エラー",
} as const;

export function DiscordPanel({ onClose }: { onClose(): void }) {
  const { backend, status, refresh } = useDiscord();
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (backend.kind === "unavailable")
    return (
      <Sheet title="Discord 設定" onClose={onClose}>
        <p className="text-sm text-zinc-400">ブラウザプレビューでは利用できません。TouchDesk アプリから設定してください。</p>
      </Sheet>
    );

  const saveClient = async (id: string, sec: string) => {
    setBusy(true);
    try {
      await backend.setClient(id, sec);
      setSecret("");
      toast({ kind: "success", title: id ? "保存しました。Discord に接続します" : "RPC 連携を解除しました" });
    } catch (e) {
      toast({ kind: "error", title: "保存できませんでした", lines: [errorMessage(e)] });
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  return (
    <Sheet title="Discord 設定" onClose={onClose}>
      <div className="space-y-6">
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><Headphones size={16} />キーバインド（基本）</h3>
          <p className="text-xs text-zinc-400">
            Discord の「ユーザー設定 → キー割り当て」で同じキーを登録してください。TouchDesk はそのキーを送るだけなので、Discord 側の状態（ミュート中かどうか）は分かりません（状態不明と表示します）。
          </p>
          <p className="text-xs text-amber-200">送ったキーは前面のアプリにも届きます。ゲームなどで使わない組み合わせ（Ctrl+Shift+F13 など）をおすすめします。</p>
          {(["mute", "deafen", "disconnect"] as KeyName[]).map((n) => <KeyCapture key={n} name={n} />)}
        </section>

        <section className="space-y-3 rounded-2xl bg-white/5 p-3">
          <h3 className="text-sm font-semibold">RPC 連携（任意・上級者向け）</h3>
          <p className="text-xs text-zinc-400">
            Discord 公式の RPC を使うと、ミュート状態・通話中のチャンネル・参加者を表示できます。Discord Developer Portal で自分のアプリを作成し、OAuth2 のリダイレクト URL に <code className="text-zinc-200">http://localhost</code> を追加、自分を App Testers に登録したうえで Client ID / Client Secret を入力してください。
          </p>
          <p className="text-xs text-amber-200">Discord の RPC は承認されたテスター（最大 50 人）しか使えない制限があり、Discord 側の仕様変更で使えなくなる可能性があります。</p>
          <div className="text-sm">
            状態：{status.rpcConfigured ? RPC_TEXT[status.rpc.status] : RPC_TEXT.disabled}
            {status.rpc.message && <span className="block text-xs text-zinc-400">{status.rpc.message}</span>}
          </div>
          {!status.rpcConfigured ? (
            <>
              <Field label="Client ID（数字）">
                <input className={inputClass} value={clientId} onChange={(e) => setClientId(e.target.value)} inputMode="numeric" autoComplete="off" spellCheck={false} />
              </Field>
              <Field label="Client Secret">
                <input className={inputClass} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
              </Field>
              <p className="text-xs text-zinc-500">資格情報マネージャーに保存し、設定ファイルには書き込みません。</p>
              <Button variant="primary" disabled={!clientId || !secret || busy} onClick={() => void saveClient(clientId.trim(), secret.trim())}>保存して接続</Button>
            </>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => backend.rpc("reconnect").then(refresh, (e) => toast({ kind: "error", title: "再接続できませんでした", lines: [errorMessage(e)] }))}><RefreshCw size={16} />再接続</Button>
              <Button variant="danger" disabled={busy} onClick={() => void saveClient("", "")}>RPC 連携を解除</Button>
            </div>
          )}
        </section>
      </div>
    </Sheet>
  );
}
