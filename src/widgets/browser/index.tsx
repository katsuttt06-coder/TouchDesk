import { ArrowLeft, ArrowRight, ExternalLink, Globe, Home, Keyboard, Loader2, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, Field, NumberStepper, Toggle, inputClass } from "../../components/ui";
import { errorMessage, isTauri, native as nativeApi, nativeActions, nativeBrowser } from "../../lib/native";
import { syncNoActivate } from "../../lib/display";
import { useSettings } from "../../store/settings";
import { useUi, toast } from "../../store/ui";

const schema = z.object({
  /** ホーム（最初に開くページ）。https のみ */
  home: z.string().max(2048).regex(/^https:\/\/[^\s"]+$/),
  showToolbar: z.boolean(),
  /** 表示倍率（1 = 100%） */
  zoom: z.number().min(0.25).max(3),
});
type S = z.infer<typeof schema>;

const PRESETS: [string, string][] = [
  ["YouTube", "https://www.youtube.com/"],
  ["Twitch", "https://www.twitch.tv/"],
  ["YouTube Music", "https://music.youtube.com/"],
];

export const browserWidget = defineWidget<S>({
  type: "browser",
  displayName: "ブラウザ（YouTube など）",
  description: "YouTube・Twitch などのサイトをそのまま操作できる小さなブラウザ。ログインも可能",
  icon: Globe,
  defaultSize: { w: 6, h: 4 },
  minSize: { w: 3, h: 2 },
  settingsSchema: schema,
  defaultSettings: { home: "https://www.youtube.com/", showToolbar: true, zoom: 1 },
  dataSources: [],
  Component({ instance, settings, editMode }) {
    const slot = useRef<HTMLDivElement>(null);
    const overlays = useUi((s) => s.overlays);
    const keyboardMode = useUi((s) => s.keyboardMode);
    const noActivate = useSettings((s) => s.settings.display.noActivate);
    const [title, setTitle] = useState<string | null>(null);
    const [url, setUrl] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const visible = !editMode && overlays === 0;
    const id = instance.id;
    const native = isTauri();

    // 位置を同期（サイズ変更・ウィンドウのリサイズ・表示切替）
    useEffect(() => {
      if (!native || !slot.current) return;
      const el = slot.current;
      let opened = false;
      let alive = true;
      const rect = () => {
        const r = el.getBoundingClientRect();
        // ネイティブのブラウザは HTML より手前に出るため、メニューボタン・ページ切替と重なる場合は下端をその上で止める
        let bottom = r.bottom;
        document.querySelectorAll<HTMLElement>("[data-float-ui]").forEach((f) => {
          const b = f.getBoundingClientRect();
          if (b.width && b.left < r.right && b.right > r.left && b.top < bottom && b.bottom > r.top) bottom = Math.min(bottom, b.top - 4);
        });
        return { x: Math.round(r.left), y: Math.round(r.top), width: Math.max(1, Math.round(r.width)), height: Math.max(1, Math.round(bottom - r.top)) };
      };
      const sync = () => {
        if (!alive) return;
        const p = opened ? nativeBrowser.setBounds(id, rect(), visible) : nativeBrowser.open(id, settings.home, rect(), visible).then(() => {
                opened = true;
                return nativeBrowser.setZoom(id, zoomRef.current).catch(() => {});
              });
        p.then(() => setError(null), (e) => setError(errorMessage(e)));
      };
      sync();
      const ro = new ResizeObserver(sync);
      ro.observe(el);
      window.addEventListener("resize", sync);
      return () => {
        alive = false;
        ro.disconnect();
        window.removeEventListener("resize", sync);
      };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [native, id, visible, settings.showToolbar]);

    // ホームを変えたら移動（初回は open で読み込むので除く）
    const firstHome = useRef(settings.home);
    useEffect(() => {
      if (!native || settings.home === firstHome.current) return;
      firstHome.current = settings.home;
      void nativeBrowser.command(id, "navigate", settings.home).catch(() => {});
    }, [native, id, settings.home]);

    // 表示倍率（開いた直後と変更時に適用）
    const zoomRef = useRef(settings.zoom);
    zoomRef.current = settings.zoom;
    useEffect(() => {
      if (!native) return;
      void nativeBrowser.setZoom(id, settings.zoom).catch(() => {});
    }, [native, id, settings.zoom]);
    const setZoom = (z: number) => {
      const zoom = Math.round(Math.min(3, Math.max(0.25, z)) * 100) / 100;
      useSettings.getState().updateWidget(instance.id, { settings: { ...instance.settings, zoom } });
    };

    // ページ切替・削除で閉じる（再生も止まる）
    useEffect(() => {
      if (!native) return;
      return () => void nativeBrowser.close(id).catch(() => {});
    }, [native, id]);

    useEffect(() => {
      if (!native) return;
      let unsub: (() => void) | undefined;
      let alive = true;
      void nativeBrowser
        .subscribe((e) => {
          if (e.id !== id) return;
          if (e.title !== null) setTitle(e.title);
          if (e.url !== null) setUrl(e.url);
          if (e.loading !== null) setLoading(e.loading);
        })
        .then((u) => (alive ? (unsub = u) : u()));
      return () => {
        alive = false;
        unsub?.();
      };
    }, [native, id]);

    // キーボード入力モード: 一時的にアクティブ化を許可し、このブラウザにフォーカスを渡す
    const toggleKeyboard = async () => {
      const ui = useUi.getState();
      if (ui.keyboardMode) return ui.setKeyboardMode(false);
      ui.setKeyboardMode(true);
      await syncNoActivate(false);
      await nativeApi.focusForInput().catch(() => {});
      await nativeBrowser.command(id, "focus").catch(() => {});
    };
    useEffect(() => () => useUi.getState().setKeyboardMode(false), []);

    const cmd = (c: "back" | "forward" | "reload" | "navigate", u?: string) => nativeBrowser.command(id, c, u).catch((e) => toast({ kind: "error", title: "操作できませんでした", lines: [errorMessage(e)] }));

    if (!native)
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-sm text-zinc-400">
          <Globe className="text-zinc-500" />
          ブラウザプレビューでは表示できません（TouchDesk アプリで表示されます）
          <span className="text-xs text-zinc-500">{settings.home}</span>
        </div>
      );
    return (
      <div className="flex h-full flex-col">
        {settings.showToolbar && (
          <div className="flex items-center gap-0.5 px-1">
            <Button variant="ghost" title="戻る" onClick={() => void cmd("back")}><ArrowLeft size={18} /></Button>
            <Button variant="ghost" title="進む" onClick={() => void cmd("forward")}><ArrowRight size={18} /></Button>
            <Button variant="ghost" title="再読み込み" onClick={() => void cmd("reload")}>{loading ? <Loader2 size={18} className="animate-spin" /> : <RotateCw size={18} />}</Button>
            <Button variant="ghost" title="ホーム" onClick={() => void cmd("navigate", settings.home)}><Home size={18} /></Button>
            {noActivate && (
              <Button variant="ghost" title={keyboardMode ? "キーボード入力を終える" : "キーボードで入力する"} active={keyboardMode} onClick={() => void toggleKeyboard()}>
                <Keyboard size={18} />
              </Button>
            )}
            <Button variant="ghost" title="縮小" disabled={settings.zoom <= 0.25} onClick={() => setZoom(settings.zoom - 0.1)}><ZoomOut size={18} /></Button>
            <button type="button" title="100% に戻す" onClick={() => setZoom(1)} className="no-drag min-h-11 min-w-11 rounded-xl px-1 text-xs tabular-nums text-zinc-300 active:bg-white/10">{Math.round(settings.zoom * 100)}%</button>
            <Button variant="ghost" title="拡大" disabled={settings.zoom >= 3} onClick={() => setZoom(settings.zoom + 0.1)}><ZoomIn size={18} /></Button>
            <span className="min-w-0 flex-1 truncate px-1 text-xs text-zinc-400">{title ?? url ?? settings.home}</span>
            <Button variant="ghost" title="既定のブラウザで開く" onClick={() => nativeActions.openUrl(url ?? settings.home).catch((e) => toast({ kind: "error", title: "開けませんでした", lines: [errorMessage(e)] }))}><ExternalLink size={18} /></Button>
          </div>
        )}
        <div ref={slot} className="relative min-h-0 flex-1 bg-black">
          {/* 実際の表示はこの上に重ねたネイティブのブラウザ。隠れている間だけ下の文字が見える */}
          <div className="flex h-full items-center justify-center p-3 text-center text-xs text-zinc-500">
            {error ? `表示できませんでした: ${error}` : editMode ? "編集モード中はブラウザを隠しています" : overlays > 0 ? "メニュー・設定を開いている間は隠しています" : "読み込み中…"}
          </div>
        </div>
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    const [home, setHome] = useState(settings.home);
    const ok = /^https:\/\/[^\s"]+$/.test(home);
    return (
      <div className="space-y-3">
        <Field label="ホーム（最初に開くページ）">
          <input className={inputClass} value={home} maxLength={2048} spellCheck={false} onChange={(e) => setHome(e.target.value.trim())} onBlur={() => ok && onChange({ ...settings, home })} />
          {!ok && <span className="block text-xs text-red-300">https:// で始まる URL を入力してください</span>}
        </Field>
        <div className="grid grid-cols-3 gap-1">
          {PRESETS.map(([name, u]) => (
            <Button key={u} active={settings.home === u} onClick={() => { setHome(u); onChange({ ...settings, home: u }); }}>{name}</Button>
          ))}
        </div>
        <div className="flex items-center justify-between text-sm">
          <span>表示倍率</span>
          <NumberStepper value={settings.zoom} min={0.25} max={3} step={0.05} onChange={(zoom) => onChange({ ...settings, zoom })} format={(v) => `${Math.round(v * 100)}%`} />
        </div>
        <Toggle label="ツールバー（戻る・進む・再読み込み）" checked={settings.showToolbar} onChange={(showToolbar) => onChange({ ...settings, showToolbar })} />
        <p className="text-xs text-zinc-400">
          ログインすると状態は次回も保持されます。「タッチしてもアクティブにしない」が ON のときは、ツールバーのキーボードボタンを押してから文字を入力してください（もう一度押すと元に戻ります）。編集モードやメニューを開いている間はブラウザを隠します。https のページのみ表示できます。
        </p>
      </div>
    );
  },
});
