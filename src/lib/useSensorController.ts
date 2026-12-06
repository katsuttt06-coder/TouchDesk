import { useEffect, useState } from "react";
import { useSettings } from "../store/settings";
import { useSensors } from "../store/sensors";
import { getWidgetDef } from "../widgets/registry";

/**
 * センサーの購読を管理する。表示中のページにモニタリング系ウィジェットがあり、
 * ウィンドウが見えている間だけネイティブ側のサンプリングを有効にする（不要なポーリングを避ける）。
 */
export function useSensorController(loaded: boolean) {
  const backend = useSensors((s) => s.backend);
  const sensors = useSettings((s) => s.settings.sensors);
  const needs = useSettings((s) => s.activePage().widgets.some((w) => getWidgetDef(w.type)?.dataSources.includes("sensors")));
  const [visible, setVisible] = useState(!document.hidden);

  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    let alive = true;
    void backend.subscribe((s) => useSensors.getState().push(s)).then((u) => (alive ? (unsub = u) : u()));
    return () => {
      alive = false;
      unsub?.();
    };
  }, [backend]);

  useEffect(() => {
    useSensors.getState().setMaxPoints((sensors.historySec * 1000) / sensors.intervalMs);
  }, [sensors.historySec, sensors.intervalMs]);

  const active = loaded && needs && visible;
  useEffect(() => {
    void backend.configure({ active, intervalMs: sensors.intervalMs, lhmPort: sensors.lhmPort ?? null }).catch((e) => console.warn("sensors", e));
    if (active && !useSensors.getState().latest) {
      void backend.latest().then((s) => s && useSensors.getState().push(s));
    }
  }, [backend, active, sensors.intervalMs, sensors.lhmPort]);
}
