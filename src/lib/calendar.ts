// カレンダー表示用の純粋関数（タイムゾーンは Windows のローカル設定に従う）
import type { CalendarEvent } from "./native";

const DAY = 86_400_000;

/** 終日予定の "YYYY-MM-DD" はローカル日付として解釈する（UTC として扱うと日付がずれる） */
export function parseTime(s: string, allDay: boolean): Date {
  if (allDay) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  return new Date(s);
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

export interface Span {
  ev: CalendarEvent;
  start: Date;
  end: Date;
}

export function toSpans(events: CalendarEvent[]): Span[] {
  return events
    .map((ev) => ({ ev, start: parseTime(ev.start, ev.allDay), end: parseTime(ev.end, ev.allDay) }))
    .filter((s) => !Number.isNaN(s.start.getTime()) && !Number.isNaN(s.end.getTime()))
    .sort((a, b) => a.start.getTime() - b.start.getTime() || Number(b.ev.allDay) - Number(a.ev.allDay));
}

/** その日に重なる予定（終日予定を先頭に） */
export function spansOnDay(spans: Span[], day: Date): Span[] {
  const s = startOfDay(day).getTime();
  const e = addDays(day, 1).getTime();
  return spans
    .filter((x) => x.start.getTime() < e && (x.end.getTime() > s || (x.end.getTime() === x.start.getTime() && x.start.getTime() >= s)))
    .sort((a, b) => Number(b.ev.allDay) - Number(a.ev.allDay) || a.start.getTime() - b.start.getTime());
}

/** 次の予定（開催中を含む。終日予定は除く） */
export function nextSpan(spans: Span[], now: Date): { span: Span; ongoing: boolean } | null {
  const t = now.getTime();
  for (const x of spans) {
    if (x.ev.allDay) continue;
    if (x.end.getTime() <= t) continue;
    return { span: x, ongoing: x.start.getTime() <= t };
  }
  return null;
}

/** 「あと 1 時間 5 分」形式 */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return "まもなく";
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return `あと ${min} 分`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `あと ${h} 時間 ${m} 分` : `あと ${h} 時間`;
  const d = Math.floor(h / 24);
  return `あと ${d} 日`;
}

export function formatTimeRange(x: Span, day?: Date): string {
  if (x.ev.allDay) {
    const days = Math.round((startOfDay(x.end).getTime() - startOfDay(x.start).getTime()) / DAY);
    return days > 1 ? `終日（${days} 日間）` : "終日";
  }
  const hm = (d: Date) => d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  if (day) {
    const ds = startOfDay(day).getTime();
    const de = addDays(day, 1).getTime();
    const from = x.start.getTime() < ds ? "" : hm(x.start);
    const to = x.end.getTime() > de ? "" : hm(x.end);
    return `${from}〜${to}`;
  }
  return `${hm(x.start)}〜${hm(x.end)}`;
}

/** 取得範囲: 今月 1 日〜 max(月末, 今日 + 8 日)。月表示・7 日表示・明日表示を 1 回の取得で賄う */
export function fetchRange(now: Date): { min: Date; max: Date } {
  const min = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const week = addDays(now, 8);
  return { min, max: monthEnd > week ? monthEnd : week };
}

/** 月表示用の 6 週ぶん（日曜始まり）の日付 */
export function monthGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = addDays(first, -first.getDay());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function dayLabel(d: Date, today: Date): string {
  const diff = Math.round((startOfDay(d).getTime() - startOfDay(today).getTime()) / DAY);
  const base = d.toLocaleDateString("ja-JP", { month: "numeric", day: "numeric", weekday: "short" });
  if (diff === 0) return `今日 ${base}`;
  if (diff === 1) return `明日 ${base}`;
  return base;
}
