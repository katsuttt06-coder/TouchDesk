// オーディオの実行時状態（Windows から取得した値のみを保持）
import { create } from "zustand";
import { createDemoAudio } from "../lib/demo";
import {
  errorMessage,
  isTauri,
  nativeAudio,
  unavailableAudio,
  type AudioBackend,
  type AudioDevice,
  type Flow,
  type SetDefaultResult,
} from "../lib/native";
import type { DeviceMeta, Preset, SwitchTarget } from "../lib/schema";
import { toast } from "./ui";
import { useSettings } from "./settings";

function pickBackend(): AudioBackend {
  if (isTauri()) return nativeAudio;
  if (new URLSearchParams(location.search).has("demo")) return createDemoAudio();
  return unavailableAudio;
}

interface AudioState {
  backend: AudioBackend;
  devices: AudioDevice[];
  /** 最後の取得エラー（null = 正常） */
  error: string | null;
  loading: boolean;
  /** 切り替え処理中のデバイス ID */
  pending: Record<string, boolean>;
  init(): Promise<() => void>;
  refresh(): Promise<void>;
  setDefault(id: string, target?: SwitchTarget): Promise<boolean>;
  setVolume(id: string, v: number): Promise<void>;
  setMute(id: string, m: boolean): Promise<void>;
  applyPreset(p: Preset): Promise<void>;
}

const ROLE_LABEL = { console: "既定のデバイス", communications: "既定の通信デバイス" } as const;

export function describeSetDefault(r: SetDefaultResult): { ok: boolean; partial: boolean; lines: string[] } {
  const steps = (["console", "communications"] as const).filter((k) => r[k]);
  const lines = steps.map((k) => `${ROLE_LABEL[k]}: ${r[k]!.ok ? "成功" : `失敗（${r[k]!.message ?? "不明なエラー"}）`}`);
  const oks = steps.filter((k) => r[k]!.ok).length;
  return { ok: oks === steps.length && steps.length > 0, partial: oks > 0 && oks < steps.length, lines };
}

export const useAudio = create<AudioState>((set, get) => ({
  backend: pickBackend(),
  devices: [],
  error: null,
  loading: true,

  pending: {},

  async init() {
    const { backend } = get();
    let timer: number | undefined;
    const unsub = await backend.subscribe((e) => {
      if (e.kind === "devicesChanged") {
        // 連続通知をまとめる
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void get().refresh(), 150);
      } else if (e.kind === "volume") {
        set((s) => ({ devices: s.devices.map((d) => (d.id === e.id ? { ...d, volume: e.volume, muted: e.muted } : d)) }));
      }
    });
    await get().refresh();
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  },

  async refresh() {
    try {
      const snap = await get().backend.snapshot();
      set({ devices: snap.devices, error: null, loading: false });
    } catch (e) {
      set({ error: errorMessage(e), loading: false });
    }
  },

  async setDefault(id, target) {
    const t = target ?? useSettings.getState().settings.audio.switchTarget;
    set((s) => ({ pending: { ...s.pending, [id]: true } }));
    try {
      const r = await get().backend.setDefault(id, t);
      const d = describeSetDefault(r);
      await get().refresh(); // 実際の状態を読み直して表示
      const name = displayName(get().devices.find((x) => x.id === id), useSettings.getState().settings.audio.devices[id]);
      if (d.ok) toast({ kind: "success", title: `${name} に切り替えました` });
      else
        toast({
          kind: d.partial ? "warning" : "error",
          title: d.partial ? "一部のみ切り替えました" : "切り替えに失敗しました",
          lines: d.lines,
          action: { label: "サウンド設定を開く", run: () => void get().backend.openSoundSettings() },
        });
      return d.ok;
    } catch (e) {
      toast({
        kind: "error",
        title: "切り替えに失敗しました",
        lines: [errorMessage(e)],
        action: { label: "サウンド設定を開く", run: () => void get().backend.openSoundSettings() },
      });
      return false;
    } finally {
      set((s) => ({ pending: { ...s.pending, [id]: false } }));
    }
  },

  async setVolume(id, v) {
    try {
      const actual = await get().backend.setVolume(id, Math.min(1, Math.max(0, v)));
      set((s) => ({ devices: s.devices.map((d) => (d.id === id ? { ...d, volume: actual } : d)) }));
    } catch (e) {
      toast({ kind: "error", title: "音量を変更できませんでした", lines: [errorMessage(e)] });
    }
  },

  async setMute(id, m) {
    try {
      const actual = await get().backend.setMute(id, m);
      set((s) => ({ devices: s.devices.map((d) => (d.id === id ? { ...d, muted: actual } : d)) }));
    } catch (e) {
      toast({ kind: "error", title: "ミュートを変更できませんでした", lines: [errorMessage(e)] });
    }
  },

  async applyPreset(p) {
    await get().refresh();
    const lines: string[] = [];
    let ok = 0;
    let fail = 0;
    const devices = get().devices;
    const present = (ref: Preset["output"], flow: Flow) => (ref ? devices.find((d) => d.id === ref.id && d.flow === flow) : undefined);

    const step = async (label: string, fn: () => Promise<boolean | string>) => {
      try {
        const r = await fn();
        if (r === true) {
          ok++;
          lines.push(`✓ ${label}`);
        } else {
          fail++;
          lines.push(`✗ ${label}: ${r === false ? "失敗" : r}`);
        }
      } catch (e) {
        fail++;
        lines.push(`✗ ${label}: ${errorMessage(e)}`);
      }
    };
    const backend = get().backend;
    const setRole = (ref: Preset["output"], flow: Flow, role: "console" | "communications", label: string) =>
      ref &&
      step(`${label}: ${ref.name}`, async () => {
        if (!present(ref, flow)) return "デバイスが接続されていません（他のデバイスには切り替えません）";
        const r = await backend.setDefault(ref.id, role);
        const step = r[role];
        return step?.ok ? true : (step?.message ?? "失敗");
      });

    await setRole(p.output, "render", "console", "出力デバイス");
    await setRole(p.commOutput, "render", "communications", "通信用出力デバイス");
    await setRole(p.input, "capture", "console", "入力デバイス");
    await setRole(p.commInput, "capture", "communications", "通信用入力デバイス");

    // 音量・ミュートは「プリセット適用後の既定デバイス」に対して設定する
    await get().refresh();
    const defOut = get().devices.find((d) => d.flow === "render" && d.isDefault);
    const defIn = get().devices.find((d) => d.flow === "capture" && d.isDefault);
    const needOut = p.outputVolume !== undefined || p.outputMuted !== undefined;
    const needIn = p.inputVolume !== undefined || p.inputMuted !== undefined;
    if (needOut && !defOut) {
      fail++;
      lines.push("✗ 出力音量/ミュート: 既定の出力デバイスがありません");
    }
    if (needIn && !defIn) {
      fail++;
      lines.push("✗ 入力音量/ミュート: 既定の入力デバイスがありません");
    }
    if (defOut && p.outputVolume !== undefined)
      await step(`出力音量 ${Math.round(p.outputVolume * 100)}%`, async () => Math.abs((await backend.setVolume(defOut.id, p.outputVolume!)) - p.outputVolume!) < 0.02);
    if (defOut && p.outputMuted !== undefined)
      await step(`出力ミュート ${p.outputMuted ? "ON" : "OFF"}`, async () => (await backend.setMute(defOut.id, p.outputMuted!)) === p.outputMuted);
    if (defIn && p.inputVolume !== undefined)
      await step(`入力音量 ${Math.round(p.inputVolume * 100)}%`, async () => Math.abs((await backend.setVolume(defIn.id, p.inputVolume!)) - p.inputVolume!) < 0.02);
    if (defIn && p.inputMuted !== undefined)
      await step(`マイクミュート ${p.inputMuted ? "ON" : "OFF"}`, async () => (await backend.setMute(defIn.id, p.inputMuted!)) === p.inputMuted);

    await get().refresh();
    if (ok + fail === 0) toast({ kind: "info", title: `「${p.name}」には変更する項目がありません` });
    else if (fail === 0) toast({ kind: "success", title: `「${p.name}」を適用しました`, lines });
    else toast({ kind: ok ? "warning" : "error", title: ok ? `「${p.name}」は一部のみ適用されました` : `「${p.name}」を適用できませんでした`, lines });
  },
}));

export function displayName(d: AudioDevice | undefined, meta?: DeviceMeta): string {
  if (meta?.alias) return meta.alias;
  return d?.name ?? "不明なデバイス";
}

/** お気に入り → 並び順 → 名前 の順に並べる */
export function sortDevices(devices: AudioDevice[], meta: Record<string, DeviceMeta>): AudioDevice[] {
  return [...devices].sort((a, b) => {
    const ma = meta[a.id] ?? {};
    const mb = meta[b.id] ?? {};
    if (!!ma.favorite !== !!mb.favorite) return ma.favorite ? -1 : 1;
    const oa = ma.order ?? 9999;
    const ob = mb.order ?? 9999;
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name, "ja");
  });
}
