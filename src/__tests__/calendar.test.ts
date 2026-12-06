import { describe, expect, it } from "vitest";
import { fetchRange, formatCountdown, monthGrid, nextSpan, parseTime, spansOnDay, toSpans } from "../lib/calendar";
import type { CalendarEvent } from "../lib/native";

const ev = (id: string, start: string, end: string, allDay = false): CalendarEvent => ({
  id, calendarId: "c", title: id, description: null, location: null, start, end, allDay, htmlLink: null, color: "#fff",
});

describe("calendar helpers", () => {
  it("終日予定はローカル日付として解釈する", () => {
    const d = parseTime("2026-12-08", true);
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 11, 8, 0]);
  });

  it("日ごとの予定と次の予定", () => {
    const spans = toSpans([
      ev("会議", new Date(2026, 11, 7, 10).toISOString(), new Date(2026, 11, 7, 11).toISOString()),
      ev("休み", "2026-12-07", "2026-12-08", true),
      ev("連休", "2026-12-06", "2026-12-09", true),
      ev("翌日", new Date(2026, 11, 8, 9).toISOString(), new Date(2026, 11, 8, 10).toISOString()),
    ]);
    const day = new Date(2026, 11, 7);
    expect(spansOnDay(spans, day).map((s) => s.ev.id)).toEqual(["連休", "休み", "会議"]);
    expect(spansOnDay(spans, new Date(2026, 11, 9))).toEqual([]);
    const n = nextSpan(spans, new Date(2026, 11, 7, 10, 30));
    expect(n?.span.ev.id).toBe("会議");
    expect(n?.ongoing).toBe(true);
    expect(nextSpan(spans, new Date(2026, 11, 7, 12))?.span.ev.id).toBe("翌日");
  });

  it("カウントダウン表記", () => {
    expect(formatCountdown(4 * 60_000)).toBe("あと 4 分");
    expect(formatCountdown(65 * 60_000)).toBe("あと 1 時間 5 分");
    expect(formatCountdown(50 * 3600_000)).toBe("あと 2 日");
  });

  it("取得範囲は月表示と 7 日表示を含む", () => {
    const { min, max } = fetchRange(new Date(2026, 11, 28));
    expect(min).toEqual(new Date(2026, 11, 1));
    expect(max).toEqual(new Date(2027, 0, 5));
    expect(monthGrid(new Date(2026, 11, 1))[0].getDay()).toBe(0);
  });
});
