// ボタン（Stream Deck 風）の動作定義と実行
import { z } from "zod";
import { errorMessage, isTauri, nativeActions } from "./native";
import { useAudio } from "../store/audio";
import { useDiscord } from "../store/discord";
import { useSettings } from "../store/settings";

const MEDIA = ["MediaPlayPause", "MediaNext", "MediaPrev", "MediaStop", "VolumeMute", "VolumeDown", "VolumeUp"] as const;
export const MEDIA_LABELS: Record<(typeof MEDIA)[number], string> = {
  MediaPlayPause: "再生 / 一時停止",
  MediaNext: "次の曲",
  MediaPrev: "前の曲",
  MediaStop: "停止",
  VolumeMute: "音量ミュート",
  VolumeDown: "音量を下げる",
  VolumeUp: "音量を上げる",
};

const simple = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("launch"), targetId: z.string().max(32), name: z.string().max(80) }),
  z.object({ type: z.literal("url"), url: z.string().max(2048) }),
  z.object({ type: z.literal("hotkey"), combo: z.string().max(40) }),
  z.object({ type: z.literal("media"), key: z.enum(MEDIA) }),
  z.object({ type: z.literal("preset"), presetId: z.string().max(64) }),
  z.object({ type: z.literal("discord"), op: z.enum(["mute", "deafen", "disconnect", "open"]) }),
  z.object({ type: z.literal("page"), pageId: z.string().max(64) }),
  z.object({ type: z.literal("power"), op: z.enum(["sleep", "restart", "shutdown", "lock"]) }),
]);
export type SimpleAction = z.infer<typeof simple>;

export const ActionSchema = z.union([
  simple,
  z.object({ type: z.literal("multi"), steps: z.array(simple).max(10), delayMs: z.number().int().min(0).max(5000) }),
]);
export type Action = z.infer<typeof ActionSchema>;

export const ACTION_LABELS: Record<Action["type"], string> = {
  none: "なし",
  launch: "アプリを起動",
  url: "URL を開く",
  hotkey: "ショートカットキー",
  media: "メディアキー",
  preset: "オーディオプリセット",
  discord: "Discord",
  page: "ページ切替",
  power: "電源（スリープなど）",
  multi: "複数の動作",
};

export interface ActionResult {
  ok: boolean;
  message: string | null;
}

const fail = (message: string): ActionResult => ({ ok: false, message });
const ok: ActionResult = { ok: true, message: null };

async function runSimple(a: SimpleAction): Promise<ActionResult> {
  const needNative = () => (isTauri() ? null : fail("ブラウザプレビューでは実行できません"));
  try {
    switch (a.type) {
      case "none":
        return fail("動作が設定されていません");
      case "launch":
        if (needNative()) return needNative()!;
        await nativeActions.launcherRun(a.targetId);
        return ok;
      case "url":
        if (needNative()) return needNative()!;
        await nativeActions.openUrl(a.url);
        return ok;
      case "hotkey":
        if (needNative()) return needNative()!;
        await nativeActions.sendKeys(a.combo);
        return ok;
      case "media":
        if (needNative()) return needNative()!;
        await nativeActions.sendKeys(a.key);
        return ok;
      case "preset": {
        const p = useSettings.getState().settings.audio.presets.find((x) => x.id === a.presetId);
        if (!p) return fail("プリセットが見つかりません（削除された可能性があります）");
        await useAudio.getState().applyPreset(p);
        return ok;
      }
      case "discord": {
        const d = useDiscord.getState();
        if (a.op === "open") {
          await d.backend.open();
          return ok;
        }
        await d.act(a.op, useSettings.getState().settings.discord.keys[a.op]);
        return ok;
      }
      case "power":
        if (needNative()) return needNative()!;
        await nativeActions.power(a.op);
        return ok;
      case "page": {
        const st = useSettings.getState();
        if (!st.settings.dashboard.pages.some((p) => p.id === a.pageId)) return fail("ページが見つかりません");
        st.setActivePage(a.pageId);
        return ok;
      }
    }
  } catch (e) {
    return fail(errorMessage(e));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 実行。複数の動作は順番に実行し、失敗しても残りを続ける（部分成功として結果を返す） */
export async function runAction(a: Action): Promise<{ ok: boolean; results: ActionResult[] }> {
  if (a.type !== "multi") {
    const r = await runSimple(a);
    return { ok: r.ok, results: [r] };
  }
  const results: ActionResult[] = [];
  for (let i = 0; i < a.steps.length; i++) {
    if (i > 0 && a.delayMs) await sleep(a.delayMs);
    results.push(await runSimple(a.steps[i]));
  }
  return { ok: results.length > 0 && results.every((r) => r.ok), results };
}

export const POWER_LABELS = { sleep: "スリープ", restart: "再起動", shutdown: "シャットダウン", lock: "ロック" } as const;

/** 電源操作を含む動作は、ボタンの設定に関係なく必ず確認する */
export function mustConfirm(a: Action): boolean {
  return a.type === "power" || (a.type === "multi" && a.steps.some((s) => s.type === "power"));
}

export function describeAction(a: Action): string {
  switch (a.type) {
    case "power":
      return POWER_LABELS[a.op];
    case "none":
      return "未設定";
    case "launch":
      return `起動: ${a.name}`;
    case "url":
      return a.url;
    case "hotkey":
      return a.combo;
    case "media":
      return MEDIA_LABELS[a.key];
    case "preset":
      return "プリセット";
    case "discord":
      return { mute: "Discord ミュート", deafen: "Discord スピーカーミュート", disconnect: "Discord 切断", open: "Discord を開く" }[a.op];
    case "page":
      return "ページ切替";
    case "multi":
      return `${a.steps.length} 個の動作`;
  }
}
