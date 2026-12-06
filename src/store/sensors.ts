// センサーの実行時状態と履歴（共通サービス。ウィジェットはここから読むだけ）
import { create } from "zustand";
import { createDemoSensors } from "../lib/demo";
import { isTauri, nativeSensors, unavailableSensors, type SensorBackend, type SensorSample } from "../lib/native";

function pickBackend(): SensorBackend {
  if (isTauri()) return nativeSensors;
  if (new URLSearchParams(location.search).has("demo")) return createDemoSensors();
  return unavailableSensors;
}

/** 履歴（null = その時点で取得不可。グラフでは途切れて表示） */
export interface History {
  ts: number[];
  series: Record<string, (number | null)[]>;
}

interface SensorState {
  backend: SensorBackend;
  latest: SensorSample | null;
  history: History;
  maxPoints: number;
  push(s: SensorSample): void;
  setMaxPoints(n: number): void;
}

export const seriesKey = {
  cpu: "cpu",
  mem: "mem",
  gpu: (id: string) => `gpu:${id}`,
  vram: (id: string) => `vram:${id}`,
};

/** サンプルから履歴に残す系列を取り出す */
export function extractSeries(s: SensorSample): Record<string, number | null> {
  const out: Record<string, number | null> = { [seriesKey.cpu]: s.cpu.usage, [seriesKey.mem]: s.memory.usage };
  for (const g of s.gpus) {
    out[seriesKey.gpu(g.id)] = g.usage;
    out[seriesKey.vram(g.id)] = g.vramUsedBytes !== null && g.vramTotalBytes ? (g.vramUsedBytes / g.vramTotalBytes) * 100 : null;
  }
  return out;
}

/** 履歴に 1 点追加し、上限を超えた古い点を捨てる（純粋関数） */
export function appendHistory(h: History, s: SensorSample, max: number): History {
  const values = extractSeries(s);
  const n = h.ts.length;
  const series: History["series"] = {};
  const keys = new Set([...Object.keys(h.series), ...Object.keys(values)]);
  for (const k of keys) {
    const prev = h.series[k] ?? new Array<number | null>(n).fill(null);
    series[k] = [...prev, values[k] ?? null].slice(-max);
  }
  return { ts: [...h.ts, s.ts].slice(-max), series };
}

export const useSensors = create<SensorState>((set, get) => ({
  backend: pickBackend(),
  latest: null,
  history: { ts: [], series: {} },
  maxPoints: 60,
  push(s) {
    set({ latest: s, history: appendHistory(get().history, s, get().maxPoints) });
  },
  setMaxPoints(n) {
    const max = Math.max(2, Math.min(7200, Math.round(n)));
    const h = get().history;
    const series = Object.fromEntries(Object.entries(h.series).map(([k, v]) => [k, v.slice(-max)]));
    set({ maxPoints: max, history: { ts: h.ts.slice(-max), series } });
  },
}));

export function formatBytes(b: number | null | undefined): string {
  if (b === null || b === undefined) return "取得不可";
  const gb = b / 1024 ** 3;
  return gb >= 10 ? `${gb.toFixed(1)} GB` : gb >= 1 ? `${gb.toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(0)} MB`;
}
