// カレンダーの実行時状態（ウィジェット間で共有。取得は useCalendarController が管理）
import { create } from "zustand";
import { createDemoCalendar } from "../lib/demo";
import { errorMessage, googleCalendar, isTauri, unavailableCalendar, type CalendarProvider, type CalendarResult, type CalendarStatus } from "../lib/native";
import { fetchRange } from "../lib/calendar";
import { useSettings } from "./settings";

function pickProvider(): CalendarProvider {
  if (isTauri()) return googleCalendar;
  if (new URLSearchParams(location.search).has("demo")) return createDemoCalendar();
  return unavailableCalendar;
}

interface CalendarState {
  provider: CalendarProvider;
  status: CalendarStatus | null;
  result: CalendarResult | null;
  loading: boolean;
  /** 直近の取得エラー（キャッシュも無い場合） */
  error: string | null;
  refreshStatus(): Promise<CalendarStatus | null>;
  refresh(): Promise<void>;
}

export const useCalendar = create<CalendarState>((set, get) => ({
  provider: pickProvider(),
  status: null,
  result: null,
  loading: false,
  error: null,
  async refreshStatus() {
    try {
      const status = await get().provider.status();
      set({ status });
      return status;
    } catch (e) {
      set({ error: errorMessage(e) });
      return null;
    }
  },
  async refresh() {
    if (get().loading) return;
    set({ loading: true });
    try {
      const status = await get().refreshStatus();
      const cals = useSettings.getState().settings.calendar.calendars;
      if (!status?.signedIn || cals.length === 0) {
        set({ result: null, error: null });
        return;
      }
      const { min, max } = fetchRange(new Date());
      const result = await get().provider.events(cals, min.toISOString(), max.toISOString());
      set({ result, error: null });
    } catch (e) {
      set({ error: errorMessage(e) });
    } finally {
      set({ loading: false });
    }
  },
}));
