import { ExternalLink, HeadphoneOff, Headphones, Mic, MicOff, PhoneOff, Settings2, Users } from "lucide-react";
import type { ReactNode } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, Toggle, cx } from "../../components/ui";
import { useDiscord } from "../../store/discord";
import { useSettings } from "../../store/settings";
import { useUi, toast } from "../../store/ui";
import { errorMessage } from "../../lib/native";

const schema = z.object({ showParticipants: z.boolean(), showOpenButton: z.boolean() });
type S = z.infer<typeof schema>;

function ActionButton({ icon, label, sub, on, disabled, danger, onClick }: { icon: ReactNode; label: string; sub: string; on?: boolean | null; disabled?: boolean; danger?: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "no-drag flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border p-2 active:scale-[0.97] disabled:opacity-40",
        on ? "border-red-400/40 bg-red-500/25 text-red-200" : danger ? "border-white/5 bg-red-500/10 text-red-300" : "border-white/5 bg-white/8",
      )}
    >
      {icon}
      <span className="truncate text-xs font-semibold">{label}</span>
      <span className="truncate text-[10px] text-zinc-400">{sub}</span>
    </button>
  );
}

const RPC_LABEL = {
  disabled: "キー送信モード",
  connecting: "接続中…",
  notRunning: "Discord 未接続",
  authorizing: "Discord で許可待ち",
  connected: "RPC 接続中",
  error: "RPC エラー",
} as const;

export const discordWidget = defineWidget<S>({
  type: "discord",
  displayName: "Discord",
  description: "ミュート・スピーカーミュート・切断（キーバインド送信、または公式 RPC）",
  icon: Headphones,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 2 },
  settingsSchema: schema,
  defaultSettings: { showParticipants: true, showOpenButton: true },
  dataSources: ["discord"],
  Component({ settings }) {
    const { backend, status, known, act } = useDiscord();
    const keys = useSettings((s) => s.settings.discord.keys);
    const openPanel = useUi((s) => s.openPanel);
    const rpc = status.rpc;
    const viaRpc = rpc.status === "connected";
    const stateText = (v: boolean | null, onText: string) => (viaRpc ? (v === null ? "状態不明" : v ? onText : "オフ") : "状態不明");
    const canAct = (k: string | undefined) => viaRpc || !!k;

    if (backend.kind === "unavailable")
      return <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-400">ブラウザプレビューでは Discord 連携を利用できません</div>;

    const running = !known || status.running === null ? "状態不明" : status.running ? "起動中" : "起動していません";
    return (
      <div className="flex h-full flex-col gap-2 p-3">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold tracking-wide text-zinc-400">Discord{backend.kind === "demo" && "（デモ）"}・{running}</span>
            <span className={cx("block truncate text-[11px]", viaRpc ? "text-emerald-300" : rpc.status === "error" ? "text-red-300" : "text-zinc-500")}>
              {RPC_LABEL[rpc.status]}
              {viaRpc && (rpc.channel ? `：${rpc.channel.guildName ? `${rpc.channel.guildName} / ` : ""}${rpc.channel.name}` : "：ボイスチャンネル未接続")}
            </span>
          </span>
          {settings.showOpenButton && (
            <Button variant="ghost" title="Discord を開く" onClick={() => backend.open().catch((e) => toast({ kind: "error", title: "Discord を開けませんでした", lines: [errorMessage(e)] }))}>
              <ExternalLink size={16} />
            </Button>
          )}
          <Button variant="ghost" title="Discord 設定" onClick={() => openPanel("discord")}><Settings2 size={16} /></Button>
        </div>
        <div className="flex gap-2">
          <ActionButton
            icon={viaRpc && rpc.selfMute ? <MicOff size={22} /> : <Mic size={22} />}
            label="ミュート"
            sub={canAct(keys.mute) ? stateText(rpc.selfMute, "ミュート中") : "キー未設定"}
            on={viaRpc ? rpc.selfMute : null}
            disabled={!canAct(keys.mute)}
            onClick={() => void act("mute", keys.mute)}
          />
          <ActionButton
            icon={viaRpc && rpc.selfDeaf ? <HeadphoneOff size={22} /> : <Headphones size={22} />}
            label="スピーカーミュート"
            sub={canAct(keys.deafen) ? stateText(rpc.selfDeaf, "オン") : "キー未設定"}
            on={viaRpc ? rpc.selfDeaf : null}
            disabled={!canAct(keys.deafen)}
            onClick={() => void act("deafen", keys.deafen)}
          />
          <ActionButton
            icon={<PhoneOff size={22} />}
            label="切断"
            sub={viaRpc ? (rpc.channel ? "通話中" : "未接続") : canAct(keys.disconnect) ? "状態不明" : "キー未設定"}
            danger
            disabled={viaRpc ? !rpc.channel : !keys.disconnect}
            onClick={() => void act("disconnect", keys.disconnect)}
          />
        </div>
        {settings.showParticipants && viaRpc && rpc.channel && (
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            <div className="flex items-center gap-1 text-[11px] text-zinc-500"><Users size={12} />{rpc.channel.participants.length} 人</div>
            {rpc.channel.participants.map((p) => (
              <div key={p.id} className="flex min-h-9 items-center gap-2">
                {p.avatarUrl ? (
                  <img src={p.avatarUrl} alt="" className={cx("h-7 w-7 rounded-full", p.speaking && "ring-2 ring-emerald-400")} />
                ) : (
                  <span className={cx("flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-xs", p.speaking && "ring-2 ring-emerald-400")}>{p.name.slice(0, 1)}</span>
                )}
                <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                {p.muted && <MicOff size={14} className="text-red-300" />}
                {p.deafened && <HeadphoneOff size={14} className="text-red-300" />}
              </div>
            ))}
          </div>
        )}
        {!viaRpc && <div className="text-[10px] leading-snug text-zinc-500">キー送信モードでは Discord の状態を取得できません。キーは前面のアプリにも届きます。</div>}
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    return (
      <div className="space-y-1">
        <Toggle label="参加者を表示（RPC 接続時）" checked={settings.showParticipants} onChange={(v) => onChange({ ...settings, showParticipants: v })} />
        <Toggle label="「Discord を開く」ボタン" checked={settings.showOpenButton} onChange={(v) => onChange({ ...settings, showOpenButton: v })} />
      </div>
    );
  },
});
