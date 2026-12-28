// Steam ライブラリ: インストール済みのゲームを一覧にして、タップで起動する。
// 一覧は表示時に 1 回読むだけ（ポーリングしない）。起動は Steam 公式の steam://rungameid/ のみ。
import { ChevronLeft, ChevronRight, Gamepad2, Loader2, RefreshCw } from "lucide-react";
import { memo, useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, Field, NumberStepper, Toggle, cx } from "../../components/ui";
import { errorMessage, isTauri, nativeSteam, type SteamGame, type SteamLibrary } from "../../lib/native";
import { pageOf, playedAgo, sortGames } from "../../lib/steam";
import { toast } from "../../store/ui";

const schema = z.object({
  sort: z.enum(["recent", "name"]),
  columns: z.number().int().min(1).max(8),
  rows: z.number().int().min(1).max(4),
  showNames: z.boolean(),
  /** 一覧に出さないゲームの appid */
  hidden: z.array(z.number().int().positive()).max(500),
});
type S = z.infer<typeof schema>;

// カバー画像は起動中ずっと使い回す（null = 画像なし）
const covers = new Map<number, Promise<string | null>>();
function loadCover(appId: number) {
  let p = covers.get(appId);
  if (!p) {
    p = nativeSteam.cover(appId).catch(() => null);
    covers.set(appId, p);
  }
  return p;
}

function useLibrary() {
  const [lib, setLib] = useState<SteamLibrary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!isTauri()) return;
    setLoading(true);
    try {
      setLib(await nativeSteam.library());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void reload(), [reload]);
  return { lib, error, loading, reload };
}

const Tile = memo(function Tile({ g, showName, busy, onPress }: { g: SteamGame; showName: boolean; busy: boolean; onPress(): void }) {
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void loadCover(g.appId).then((s) => alive && setSrc(s));
    return () => {
      alive = false;
    };
  }, [g.appId]);
  const ago = playedAgo(g.lastPlayed);
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={busy}
      aria-label={`${g.name} を起動`}
      className="no-drag relative flex min-h-11 min-w-11 flex-col overflow-hidden rounded-xl border border-white/10 bg-white/5 text-left transition-transform active:scale-[0.97] disabled:opacity-60"
    >
      <div className="relative min-h-0 w-full flex-1">
        {src ? (
          <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" draggable={false} />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-zinc-700/40 to-zinc-900 p-2 text-center text-xs text-zinc-300">
            {src === null ? g.name : ""}
          </div>
        )}
        {busy && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/50"><Loader2 className="animate-spin" size={22} /></div>
        )}
      </div>
      {showName && (
        <div className="shrink-0 px-2 py-1">
          <div className="truncate text-xs font-medium">{g.name}</div>
          {ago && <div className="truncate text-[10px] text-zinc-500">{ago}</div>}
        </div>
      )}
    </button>
  );
});

export const steamWidget = defineWidget<S>({
  type: "steam",
  displayName: "Steam ライブラリ",
  description: "インストール済みの Steam ゲームを一覧にして、タップで起動",
  icon: Gamepad2,
  defaultSize: { w: 6, h: 3 },
  minSize: { w: 2, h: 2 },
  settingsSchema: schema,
  defaultSettings: { sort: "recent", columns: 5, rows: 1, showNames: true, hidden: [] },
  dataSources: [],
  Component({ settings, editMode }) {
    const { lib, error, loading, reload } = useLibrary();
    const [page, setPage] = useState(0);
    const [busy, setBusy] = useState<number | null>(null);
    if (!isTauri()) return <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-400">ブラウザプレビューでは利用できません</div>;
    if (error) return <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-sm text-zinc-400">{error}<Button onClick={() => void reload()}>再読み込み</Button></div>;
    if (!lib) return <div className="flex h-full items-center justify-center text-sm text-zinc-400">読み込み中…</div>;
    if (!lib.installed) return <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-400">Steam が見つかりません（インストールされていないか、場所を取得できません）</div>;
    const games = sortGames(lib.games, settings.sort, settings.hidden);
    if (!games.length) return <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-sm text-zinc-400">インストール済みのゲームがありません<Button onClick={() => void reload()}>再読み込み</Button></div>;
    const pg = pageOf(games, settings.columns * settings.rows, page);
    const launch = async (g: SteamGame) => {
      if (editMode || busy !== null) return;
      setBusy(g.appId);
      try {
        await nativeSteam.launch(g.appId);
        // Steam 側で実際に起動したかまでは確認できないため「依頼した」と表示する
        toast({ kind: "info", title: `「${g.name}」の起動を Steam に依頼しました` });
      } catch (e) {
        toast({ kind: "error", title: "起動できませんでした", lines: [errorMessage(e)] });
      } finally {
        setBusy(null);
      }
    };
    return (
      <div className="flex h-full flex-col gap-1 p-2">
        <div className="grid min-h-0 flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${settings.columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${settings.rows}, minmax(0, 1fr))` }}>
          {pg.items.map((g) => <Tile key={g.appId} g={g} showName={settings.showNames} busy={busy === g.appId} onPress={() => void launch(g)} />)}
        </div>
        <div className="flex items-center justify-center gap-2">
          {pg.pages > 1 && <Button variant="ghost" title="前のゲーム" disabled={pg.page === 0} onClick={() => setPage(pg.page - 1)}><ChevronLeft size={18} /></Button>}
          <span className="text-xs tabular-nums text-zinc-400">{pg.pages > 1 ? `${pg.page + 1} / ${pg.pages}` : `${games.length} 本`}</span>
          {pg.pages > 1 && <Button variant="ghost" title="次のゲーム" disabled={pg.page >= pg.pages - 1} onClick={() => setPage(pg.page + 1)}><ChevronRight size={18} /></Button>}
          <Button variant="ghost" title="一覧を再読み込み" disabled={loading} onClick={() => void reload()}><RefreshCw size={16} className={cx(loading && "animate-spin")} /></Button>
        </div>
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    const set = (p: Partial<S>) => onChange({ ...settings, ...p });
    const { lib } = useLibrary();
    const all = lib ? sortGames(lib.games, "name") : [];
    const hidden = new Set(settings.hidden);
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-1">
          <Button active={settings.sort === "recent"} onClick={() => set({ sort: "recent" })}>最近遊んだ順</Button>
          <Button active={settings.sort === "name"} onClick={() => set({ sort: "name" })}>名前順</Button>
        </div>
        <Field label="列の数"><NumberStepper value={settings.columns} min={1} max={8} onChange={(columns) => set({ columns })} /></Field>
        <Field label="行の数"><NumberStepper value={settings.rows} min={1} max={4} onChange={(rows) => set({ rows })} /></Field>
        <Toggle label="ゲーム名と最終プレイを表示" checked={settings.showNames} onChange={(showNames) => set({ showNames })} />
        {all.length > 0 && (
          <div>
            <span className="px-2 text-xs text-zinc-400">一覧に表示するゲーム</span>
            {all.map((g) => (
              <Toggle
                key={g.appId}
                label={g.name}
                checked={!hidden.has(g.appId)}
                onChange={(show) => set({ hidden: show ? settings.hidden.filter((id) => id !== g.appId) : [...settings.hidden, g.appId] })}
              />
            ))}
          </div>
        )}
      </div>
    );
  },
});
