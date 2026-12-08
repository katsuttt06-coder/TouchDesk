import { useEffect } from "react";
import { Dashboard } from "./components/Dashboard";
import { EditToolbar, WidgetInspector, WidgetPalette } from "./components/EditMode";
import { FloatingMenu, PageDots, Toasts } from "./components/Chrome";
import { PresetsPanel } from "./components/PresetsPanel";
import { DevicesPanel } from "./components/DevicesPanel";
import { DisplayPanel } from "./components/DisplayPanel";
import { CalendarPanel } from "./components/CalendarPanel";
import { DiscordPanel } from "./components/DiscordPanel";
import { ThemePanel } from "./components/ThemePanel";
import { applyTheme, applyThemeDom } from "./lib/theme";
import { useSettings } from "./store/settings";
import { useAudio } from "./store/audio";
import { useUi } from "./store/ui";
import { applyDisplaySettings, syncNoActivate, uiAllowsNoActivate } from "./lib/display";
import { useSensorController } from "./lib/useSensorController";
import { useCalendarController, useDiscordController } from "./lib/useIntegrations";

export default function App() {
  const loaded = useSettings((s) => s.loaded);
  const background = useSettings((s) => s.settings.dashboard.background.color);
  const theme = useSettings((s) => s.settings.theme);
  const editMode = useUi((s) => s.editMode);
  const panel = useUi((s) => s.panel);
  const keyboardMode = useUi((s) => s.keyboardMode);
  const openPanel = useUi((s) => s.openPanel);
  const backendKind = useAudio((s) => s.backend.kind);
  useSensorController(loaded);
  useCalendarController(loaded);
  useDiscordController(loaded);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    void (async () => {
      await useSettings.getState().load();
      await applyDisplaySettings(useSettings.getState().settings.display);
      await applyTheme(useSettings.getState().settings.theme);
      dispose = await useAudio.getState().init();
    })();
    return () => dispose?.();
  }, []);

  // 編集モード・設定パネル表示中は文字入力ができるよう非アクティブ化を解除
  useEffect(() => {
    if (!loaded) return;
    void syncNoActivate(useSettings.getState().settings.display.noActivate && uiAllowsNoActivate());
  }, [editMode, loaded, panel, keyboardMode]);

  // テーマの変更を反映（初回は上の起動処理で適用済み）
  useEffect(() => {
    if (loaded) void applyTheme(theme, { notify: true });
    else applyThemeDom(theme);
  }, [loaded, theme]);

  // Esc で全画面解除（ウィンドウにフォーカスがある場合）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const st = useSettings.getState();
      if (st.settings.display.fullscreen) {
        st.updateDisplay({ fullscreen: false });
        void applyDisplaySettings({ ...st.settings.display, fullscreen: false });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const bgVar = { "--dash-bg": background } as React.CSSProperties;
  if (!loaded) return <div className="h-full" style={{ background }} />;

  return (
    <div className="td-app flex h-full flex-col" style={bgVar}>
      {editMode && <EditToolbar />}
      <div className="flex min-h-0 flex-1">
        {editMode && <WidgetPalette />}
        <main className="min-w-0 flex-1">
          <Dashboard />
        </main>
        {editMode && <WidgetInspector />}
      </div>
      {!editMode && <FloatingMenu />}
      {!editMode && <PageDots />}
      {backendKind !== "native" && (
        <div className="fixed bottom-3 left-3 z-20 rounded-full bg-amber-500/20 px-3 py-1 text-xs text-amber-200">
          {backendKind === "demo" ? "デモデータ（実際のデバイスではありません）" : "ブラウザプレビュー（ネイティブ機能なし）"}
        </div>
      )}
      {panel === "presets" && <PresetsPanel onClose={() => openPanel(null)} />}
      {panel === "devices" && <DevicesPanel onClose={() => openPanel(null)} />}
      {panel === "display" && <DisplayPanel onClose={() => openPanel(null)} />}
      {panel === "calendar" && <CalendarPanel onClose={() => openPanel(null)} />}
      {panel === "discord" && <DiscordPanel onClose={() => openPanel(null)} />}
      {panel === "theme" && <ThemePanel onClose={() => openPanel(null)} />}
      <Toasts />
    </div>
  );
}
