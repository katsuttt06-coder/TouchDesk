import { useEffect, useState } from "react";
import { useSettings } from "../store/settings";
import { useCalendar } from "../store/calendar";
import { useDiscord } from "../store/discord";
import { getWidgetDef } from "../widgets/registry";
import type { DataSource } from "../widgets/types";

export function useVisible() {
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

function usePageNeeds(src: DataSource) {
  return useSettings((s) => s.activePage().widgets.some((w) => getWidgetDef(w.type)?.dataSources.includes(src)));
}

/** カレンダー: 表示中のページにウィジェットがあり、ウィンドウが見えている間だけ自動更新 */
export function useCalendarController(loaded: boolean) {
  const needs = usePageNeeds("calendar");
  const visible = useVisible();
  const refreshMin = useSettings((s) => s.settings.calendar.refreshMin);
  const cals = useSettings((s) => s.settings.calendar.calendars);
  const active = loaded && needs && visible;
  useEffect(() => {
    if (!active) return;
    const st = useCalendar.getState();
    // 表示に戻ったとき、前回取得から間隔以上経っていれば取得
    const last = st.result?.fetchedAt ?? 0;
    if (Date.now() - last > refreshMin * 60_000 || !st.result) void st.refresh();
    const t = window.setInterval(() => void useCalendar.getState().refresh(), refreshMin * 60_000);
    return () => window.clearInterval(t);
  }, [active, refreshMin]);
  // カレンダーの選択が変わったら取り直す
  useEffect(() => {
    if (active) void useCalendar.getState().refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cals]);
}

/** Discord: RPC の状態はイベントで受け取り、プロセスの起動状態は表示中だけ 5 秒ごとに確認 */
export function useDiscordController(loaded: boolean) {
  const needs = usePageNeeds("discord");
  const visible = useVisible();
  const backend = useDiscord((s) => s.backend);
  useEffect(() => {
    let unsub: (() => void) | undefined;
    let alive = true;
    void backend
      .subscribe((rpc) => useDiscord.setState((s) => ({ status: { ...s.status, rpc } })))
      .then((u) => (alive ? (unsub = u) : u()));
    return () => {
      alive = false;
      unsub?.();
    };
  }, [backend]);
  const active = loaded && needs && visible;
  useEffect(() => {
    if (!active) return;
    void useDiscord.getState().refresh();
    const t = window.setInterval(() => void useDiscord.getState().refresh(), 5000);
    return () => window.clearInterval(t);
  }, [active]);
}
