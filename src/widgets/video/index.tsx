import { ExternalLink, Play, RotateCw, Tv } from "lucide-react";
import { useMemo, useState } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, Field, Toggle, inputClass } from "../../components/ui";
import { embedUrl, parseVideoOrChannel } from "../../lib/video";
import { errorMessage, isTauri, nativeActions } from "../../lib/native";
import { toast } from "../../store/ui";

const schema = z.object({
  /** URL・動画 ID・Twitch のチャンネル名 */
  input: z.string().max(300),
  prefer: z.enum(["youtube", "twitch"]),
  mode: z.enum(["embed", "window"]),
  muted: z.boolean(),
  /** 表示と同時にプレーヤーを読み込む（オフならタップで読み込み、負荷を抑える） */
  loadOnStart: z.boolean(),
  windowOnTop: z.boolean(),
});
type S = z.infer<typeof schema>;

export const videoWidget = defineWidget<S>({
  type: "video",
  displayName: "動画（YouTube / Twitch）",
  description: "公式の埋め込みプレーヤーで YouTube の動画・配信や Twitch の配信を表示。別ウィンドウ再生にも対応",
  icon: Tv,
  defaultSize: { w: 6, h: 4 },
  minSize: { w: 2, h: 2 },
  settingsSchema: schema,
  defaultSettings: { input: "", prefer: "youtube", mode: "embed", muted: true, loadOnStart: false, windowOnTop: false },
  dataSources: [],
  Component({ instance, settings }) {
    const src = useMemo(() => parseVideoOrChannel(settings.input, settings.prefer), [settings.input, settings.prefer]);
    const [loaded, setLoaded] = useState(settings.loadOnStart);
    const [nonce, setNonce] = useState(0);
    const openWindow = () => {
      if (!src) return;
      if (!isTauri()) return toast({ kind: "info", title: "ブラウザプレビューでは別ウィンドウを開けません" });
      nativeActions.videoOpenWindow(src.watchUrl, instance.title ?? "", settings.windowOnTop).catch((e) => toast({ kind: "error", title: "開けませんでした", lines: [errorMessage(e)] }));
    };

    if (!src)
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-sm text-zinc-400">
          <Tv className="text-zinc-500" />
          {settings.input ? "URL を認識できませんでした（YouTube・Twitch のみ対応）" : "編集モードで URL かチャンネル名を設定してください"}
        </div>
      );
    const label = src.kind === "youtube" ? "YouTube" : "Twitch";
    if (settings.mode === "window" || !loaded)
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center">
          <span className="text-xs text-zinc-400">{label}{src.kind === "twitch" && src.channel ? `：${src.channel}` : ""}</span>
          {settings.mode === "embed" ? (
            <Button variant="primary" onClick={() => setLoaded(true)}><Play size={18} />タップで再生</Button>
          ) : (
            <Button variant="primary" onClick={openWindow}><ExternalLink size={18} />ウィンドウで再生</Button>
          )}
          {settings.mode === "embed" && <Button variant="ghost" onClick={openWindow}><ExternalLink size={16} />別ウィンドウで開く</Button>}
        </div>
      );
    const url = embedUrl(src, { autoplay: true, muted: settings.muted, parent: location.hostname });
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-1 px-1">
          <span className="flex-1 truncate pl-2 text-xs text-zinc-400">{label}</span>
          <Button variant="ghost" title="再読み込み" onClick={() => setNonce(nonce + 1)}><RotateCw size={16} /></Button>
          <Button variant="ghost" title="別ウィンドウで開く" onClick={openWindow}><ExternalLink size={16} /></Button>
        </div>
        <iframe
          key={nonce}
          title={`${label} プレーヤー`}
          src={url}
          className="no-drag min-h-0 w-full flex-1 border-0 bg-black"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation"
        />
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    const src = parseVideoOrChannel(settings.input, settings.prefer);
    return (
      <div className="space-y-3">
        <Field label="URL・動画 ID・Twitch のチャンネル名">
          <input className={inputClass} value={settings.input} maxLength={300} spellCheck={false} placeholder="https://www.youtube.com/watch?v=… / twitch.tv/…" onChange={(e) => onChange({ ...settings, input: e.target.value })} />
          <span className="block text-xs text-zinc-400">{settings.input ? (src ? `${src.kind === "youtube" ? "YouTube" : "Twitch"} として認識しました` : "認識できません") : "YouTube の動画・ライブ・再生リスト、Twitch の配信・動画に対応"}</span>
        </Field>
        <Field label="名前だけ入力したときの扱い">
          <div className="grid grid-cols-2 gap-1">
            <Button active={settings.prefer === "youtube"} onClick={() => onChange({ ...settings, prefer: "youtube" })}>YouTube 動画 ID</Button>
            <Button active={settings.prefer === "twitch"} onClick={() => onChange({ ...settings, prefer: "twitch" })}>Twitch チャンネル</Button>
          </div>
        </Field>
        <Field label="再生方法">
          <div className="grid grid-cols-2 gap-1">
            <Button active={settings.mode === "embed"} onClick={() => onChange({ ...settings, mode: "embed" })}>ウィジェット内</Button>
            <Button active={settings.mode === "window"} onClick={() => onChange({ ...settings, mode: "window" })}>別ウィンドウ</Button>
          </div>
          <span className="block text-xs text-zinc-400">ウィジェット内で再生できない動画（埋め込み禁止など）は別ウィンドウを使ってください。ログインが必要な機能は別ウィンドウでのみ使えます。</span>
        </Field>
        <Toggle label="ミュートで開始" checked={settings.muted} onChange={(muted) => onChange({ ...settings, muted })} />
        <Toggle label="表示と同時に読み込む" description="オフならタップで読み込み（負荷を抑えます）" checked={settings.loadOnStart} onChange={(loadOnStart) => onChange({ ...settings, loadOnStart })} />
        <Toggle label="別ウィンドウを最前面に表示" checked={settings.windowOnTop} onChange={(windowOnTop) => onChange({ ...settings, windowOnTop })} />
      </div>
    );
  },
});
