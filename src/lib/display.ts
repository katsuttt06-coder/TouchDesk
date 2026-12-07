import { errorMessage, native } from "./native";
import type { DisplaySettings } from "./schema";
import { toast } from "../store/ui";
import { useUi } from "../store/ui";

/** 表示設定をウィンドウへ反映。保存済みモニターが無ければメインモニターへフォールバックする */
export async function applyDisplaySettings(d: DisplaySettings): Promise<void> {
  if (!native.available()) return;
  try {
    const r = await native.applyDisplay({ monitorName: d.monitorName, fullscreen: d.fullscreen, alwaysOnTop: d.alwaysOnTop });
    if (r.fellBack) {
      toast({ kind: "warning", title: "保存されたモニターが見つかりません", lines: [`「${d.monitorName}」の代わりに ${r.monitor?.name ?? "メインモニター"} に表示しています。`] });
    }
  } catch (e) {
    toast({ kind: "error", title: "表示設定を適用できませんでした", lines: [errorMessage(e)] });
  }
  await syncNoActivate(d.noActivate && uiAllowsNoActivate());
}

/** 文字入力が必要な状態（編集モード・設定画面・キーボード入力モード）では非アクティブ化しない */
export function uiAllowsNoActivate(): boolean {
  const u = useUi.getState();
  return !u.editMode && u.panel === null && !u.keyboardMode;
}

/** 編集モード中は文字入力のため必ず解除する */
export async function syncNoActivate(enabled: boolean): Promise<void> {
  if (!native.available()) return;
  try {
    await native.setNoActivate(enabled);
  } catch (e) {
    console.warn("noActivate", errorMessage(e));
  }
}
