// Discord の実行時状態
import { create } from "zustand";
import { createDemoDiscord } from "../lib/demo";
import { EMPTY_RPC, errorMessage, isTauri, nativeDiscord, unavailableDiscord, type DiscordBackend, type DiscordStatus } from "../lib/native";
import { toast } from "./ui";

function pickBackend(): DiscordBackend {
  if (isTauri()) return nativeDiscord;
  if (new URLSearchParams(location.search).has("demo")) return createDemoDiscord();
  return unavailableDiscord;
}

interface DiscordState {
  backend: DiscordBackend;
  status: DiscordStatus;
  /** 状態を一度でも取得できたか */
  known: boolean;
  refresh(): Promise<void>;
  /** RPC 接続中なら RPC、そうでなければキーバインド送信 */
  act(action: "mute" | "deafen" | "disconnect", combo: string | undefined): Promise<void>;
}

export const useDiscord = create<DiscordState>((set, get) => ({
  backend: pickBackend(),
  status: { running: null, rpcConfigured: false, rpc: EMPTY_RPC },
  known: false,
  async refresh() {
    try {
      set({ status: await get().backend.status(), known: true });
    } catch (e) {
      console.warn("discord", e);
    }
  },
  async act(action, combo) {
    const { backend, status } = get();
    try {
      if (status.rpc.status === "connected") {
        if (action === "mute") await backend.rpc("mute", !status.rpc.selfMute);
        else if (action === "deafen") await backend.rpc("deafen", !status.rpc.selfDeaf);
        else await backend.rpc("disconnect");
        // 結果は Discord からのイベントで反映される（ここでは UI を先に変えない）
        return;
      }
      if (!combo) {
        toast({ kind: "warning", title: "キーバインドが未設定です", lines: ["Discord 設定でキーバインドを登録してください。"] });
        return;
      }
      await backend.sendKeys(combo);
      toast({ kind: "info", title: `${combo} を送信しました`, lines: ["Discord 側の状態は確認できません（状態不明）。"] }, 2500);
    } catch (e) {
      toast({ kind: "error", title: "Discord の操作に失敗しました", lines: [errorMessage(e)] });
    }
  },
}));
