import { CalendarDays, CloudOff, ExternalLink, Loader2, MapPin, RefreshCw, Settings2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, Sheet, Toggle, cx } from "../../components/ui";
import { useCalendar } from "../../store/calendar";
import { useSettings } from "../../store/settings";
import { useUi, toast } from "../../store/ui";
import { addDays, dayLabel, formatCountdown, formatTimeRange, monthGrid, nextSpan, spansOnDay, startOfDay, toSpans, type Span } from "../../lib/calendar";
import { errorMessage } from "../../lib/native";

const VIEWS = { today: "今日", tomorrow: "明日", week: "7 日間", month: "月" } as const;
const schema = z.object({
  view: z.enum(["today", "tomorrow", "week", "month"]),
  showCountdown: z.boolean(),
  /** 空 = 選択中のすべてのカレンダー */
  calendarIds: z.array(z.string().max(256)).max(30),
});
type S = z.infer<typeof schema>;

function useMinuteNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let t: number;
    const tick = () => {
      setNow(new Date());
      t = window.setTimeout(tick, 60_000 - (Date.now() % 60_000));
    };
    t = window.setTimeout(tick, 60_000 - (Date.now() % 60_000));
    return () => window.clearTimeout(t);
  }, []);
  return now;
}

function EventRow({ span, day, onOpen }: { span: Span; day?: Date; onOpen(s: Span): void }) {
  return (
    <button type="button" onClick={() => onOpen(span)} className="no-drag flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left active:bg-white/10">
      <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: span.ev.color }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{span.ev.title}</span>
        <span className="block truncate text-xs text-zinc-400">{formatTimeRange(span, day)}{span.ev.location ? ` ・ ${span.ev.location}` : ""}</span>
      </span>
    </button>
  );
}

function EventDetail({ span, onClose }: { span: Span; onClose(): void }) {
  const provider = useCalendar((s) => s.provider);
  const date = span.start.toLocaleDateString("ja-JP", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
  return (
    <Sheet title="予定の詳細" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <span className="mt-1 h-4 w-4 shrink-0 rounded" style={{ background: span.ev.color }} />
          <h3 className="text-lg font-semibold">{span.ev.title}</h3>
        </div>
        <div className="text-sm text-zinc-300">{date}　{formatTimeRange(span)}</div>
        {span.ev.location && <div className="flex items-center gap-2 text-sm text-zinc-300"><MapPin size={16} />{span.ev.location}</div>}
        {span.ev.description && <p className="whitespace-pre-wrap break-words rounded-xl bg-white/5 p-3 text-sm text-zinc-300">{span.ev.description}</p>}
        {span.ev.htmlLink && (
          <Button onClick={() => provider.open(span.ev.htmlLink).catch((e) => toast({ kind: "error", title: "開けませんでした", lines: [errorMessage(e)] }))}>
            <ExternalLink size={16} />ブラウザで開く
          </Button>
        )}
      </div>
    </Sheet>
  );
}

function MonthView({ spans, today, onOpen }: { spans: Span[]; today: Date; onOpen(s: Span): void }) {
  const month = new Date(today.getFullYear(), today.getMonth(), 1);
  const days = monthGrid(month);
  const [picked, setPicked] = useState<Date | null>(null);
  const list = picked ? spansOnDay(spans, picked) : [];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <div className="text-center text-sm font-semibold">{month.toLocaleDateString("ja-JP", { year: "numeric", month: "long" })}</div>
      <div className="grid grid-cols-7 text-center text-[10px] text-zinc-500">
        {"日月火水木金土".split("").map((d) => <span key={d}>{d}</span>)}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 gap-px">
        {days.map((d) => {
          const evs = spansOnDay(spans, d);
          const inMonth = d.getMonth() === month.getMonth();
          const isToday = startOfDay(d).getTime() === startOfDay(today).getTime();
          return (
            <button
              key={d.toISOString()}
              type="button"
              onClick={() => setPicked(d)}
              className={cx("no-drag flex min-h-0 flex-col items-center rounded-md pt-0.5 active:bg-white/10", !inMonth && "opacity-30", picked && startOfDay(picked).getTime() === startOfDay(d).getTime() && "bg-white/10")}
            >
              <span className={cx("text-xs tabular-nums", isToday && "rounded-full bg-[var(--accent)] px-1.5 font-bold text-black")}>{d.getDate()}</span>
              <span className="mt-0.5 flex gap-0.5">
                {evs.slice(0, 3).map((x) => <span key={x.ev.id} className="h-1.5 w-1.5 rounded-full" style={{ background: x.ev.color }} />)}
              </span>
            </button>
          );
        })}
      </div>
      {picked && (
        <div className="max-h-[40%] overflow-y-auto border-t border-white/10 pt-1">
          <div className="px-2 text-xs text-zinc-400">{dayLabel(picked, today)}</div>
          {list.length === 0 ? <div className="px-2 py-2 text-xs text-zinc-500">予定はありません</div> : list.map((x) => <EventRow key={x.ev.id} span={x} day={picked} onOpen={onOpen} />)}
        </div>
      )}
    </div>
  );
}

export const calendarWidget = defineWidget<S>({
  type: "calendar",
  displayName: "カレンダー",
  description: "Google カレンダーの予定（今日・明日・7 日間・月）と次の予定までのカウントダウン",
  icon: CalendarDays,
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 2, h: 2 },
  settingsSchema: schema,
  defaultSettings: { view: "week", showCountdown: true, calendarIds: [] },
  dataSources: ["calendar"],
  Component({ settings }) {
    const { provider, status, result, loading, error, refresh } = useCalendar();
    const selected = useSettings((s) => s.settings.calendar.calendars);
    const openPanel = useUi((s) => s.openPanel);
    const now = useMinuteNow();
    const [detail, setDetail] = useState<Span | null>(null);

    const spans = useMemo(() => {
      const ids = settings.calendarIds.length ? new Set(settings.calendarIds) : null;
      return toSpans((result?.events ?? []).filter((e) => !ids || ids.has(e.calendarId)));
    }, [result, settings.calendarIds]);
    const today = startOfDay(now);
    const next = settings.showCountdown ? nextSpan(spans, now) : null;

    if (provider.kind === "unavailable")
      return <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-400">ブラウザプレビューではカレンダーを利用できません</div>;
    if (status && (!status.signedIn || selected.length === 0))
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center">
          <CalendarDays className="text-zinc-500" />
          <span className="text-sm text-zinc-400">{!status.clientConfigured ? "Google カレンダーの接続設定が必要です" : !status.signedIn ? "サインインしていません" : "表示するカレンダーを選んでください"}</span>
          <Button onClick={() => openPanel("calendar")}><Settings2 size={16} />カレンダー設定</Button>
        </div>
      );

    const body = () => {
      if (!result) return <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">{loading ? <Loader2 className="animate-spin" /> : error ? "予定を取得できませんでした" : "読み込み中…"}</div>;
      if (settings.view === "month") return <MonthView spans={spans} today={today} onOpen={setDetail} />;
      const days = settings.view === "today" ? [today] : settings.view === "tomorrow" ? [addDays(today, 1)] : Array.from({ length: 7 }, (_, i) => addDays(today, i));
      return (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {days.map((d) => {
            const list = spansOnDay(spans, d);
            if (settings.view === "week" && list.length === 0) return null;
            return (
              <div key={d.toISOString()} className="mb-1">
                <div className="sticky top-0 bg-[#17181d] px-2 py-0.5 text-xs font-semibold text-zinc-400">{dayLabel(d, today)}</div>
                {list.length === 0 ? <div className="px-2 py-2 text-sm text-zinc-500">予定はありません</div> : list.map((x) => <EventRow key={`${x.ev.calendarId}:${x.ev.id}`} span={x} day={d} onOpen={setDetail} />)}
              </div>
            );
          })}
          {settings.view === "week" && days.every((d) => spansOnDay(spans, d).length === 0) && <div className="px-2 py-3 text-sm text-zinc-500">7 日間の予定はありません</div>}
        </div>
      );
    };

    return (
      <div className="flex h-full flex-col gap-1 p-2">
        <div className="flex items-center gap-1">
          <span className="flex-1 truncate pl-1 text-xs font-semibold tracking-wide text-zinc-400">{VIEWS[settings.view]}の予定{provider.kind === "demo" && "（デモ）"}</span>
          <Button variant="ghost" title="今すぐ更新" onClick={() => void refresh()} disabled={loading}>{loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}</Button>
          <Button variant="ghost" title="Google カレンダーを開く" onClick={() => void provider.open(null)}><ExternalLink size={16} /></Button>
        </div>
        {next && (
          <button type="button" onClick={() => setDetail(next.span)} className="no-drag flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent)]/15 px-3 text-left">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{next.span.ev.title}</span>
            <span className="shrink-0 text-xs font-semibold text-[var(--accent)]">{next.ongoing ? "開催中" : formatCountdown(next.span.start.getTime() - now.getTime())}</span>
          </button>
        )}
        {body()}
        <div className="flex items-center gap-1 px-1 text-[10px] text-zinc-500">
          {(result?.fromCache || (error && result)) && <span className="flex items-center gap-1 text-amber-300"><CloudOff size={12} />オフライン（キャッシュ表示）</span>}
          <span className="flex-1 text-right">{result ? `最終更新 ${new Date(result.fetchedAt).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}</span>
        </div>
        {detail && <EventDetail span={detail} onClose={() => setDetail(null)} />}
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    const cals = useSettings((s) => s.settings.calendar.calendars);
    const toggleCal = (id: string) => {
      const all = settings.calendarIds.length ? settings.calendarIds : cals.map((c) => c.id);
      const next = all.includes(id) ? all.filter((x) => x !== id) : [...all, id];
      onChange({ ...settings, calendarIds: next.length === cals.length ? [] : next });
    };
    return (
      <div className="space-y-2">
        <div className="grid grid-cols-4 gap-1">
          {(Object.keys(VIEWS) as S["view"][]).map((v) => (
            <Button key={v} active={settings.view === v} onClick={() => onChange({ ...settings, view: v })}>{VIEWS[v]}</Button>
          ))}
        </div>
        <Toggle label="次の予定までのカウントダウン" checked={settings.showCountdown} onChange={(v) => onChange({ ...settings, showCountdown: v })} />
        {cals.length > 1 && (
          <div className="space-y-1">
            <div className="px-2 text-xs text-zinc-400">このウィジェットに表示するカレンダー</div>
            {cals.map((c) => (
              <Toggle key={c.id} label={c.name} checked={!settings.calendarIds.length || settings.calendarIds.includes(c.id)} onChange={() => toggleCal(c.id)} />
            ))}
          </div>
        )}
      </div>
    );
  },
});
