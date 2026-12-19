// ネットワークウィジェットの計算（純粋関数。単体テストあり）
import type { NetworkSnapshot } from "./native";

export interface Rates {
  /** bit/s。計算できない場合（初回・カウンターのリセット）は null */
  rxBps: number | null;
  txBps: number | null;
  /** 対象アダプター名（自動=合計のときは "合計"） */
  label: string;
  /** 対象アダプターが見つからない */
  missing: boolean;
}

/** 対象（"" = 接続中の全アダプターの合計）の累積バイト数 */
export function pickTotals(s: NetworkSnapshot, interfaceId: string): { rx: number; tx: number; label: string } | null {
  if (interfaceId) {
    const i = s.interfaces.find((x) => x.id === interfaceId);
    return i ? { rx: i.rxBytes, tx: i.txBytes, label: i.name } : null;
  }
  if (!s.interfaces.length) return null;
  const rx = s.interfaces.reduce((a, i) => a + i.rxBytes, 0);
  const tx = s.interfaces.reduce((a, i) => a + i.txBytes, 0);
  return { rx, tx, label: s.interfaces.length === 1 ? s.interfaces[0].name : "合計" };
}

/** 2 回のスナップショットから送受信速度を求める */
export function computeRates(prev: NetworkSnapshot | null, next: NetworkSnapshot, interfaceId: string): Rates {
  const b = pickTotals(next, interfaceId);
  if (!b) return { rxBps: null, txBps: null, label: interfaceId ? "見つかりません" : "接続なし", missing: true };
  const a = prev ? pickTotals(prev, interfaceId) : null;
  const dt = prev ? (next.ts - prev.ts) / 1000 : 0;
  // 自動（合計）でアダプター構成が変わった場合も差分が意味を持たないので捨てる
  const sameSet = !prev || interfaceId !== "" || prev.interfaces.map((i) => i.id).join() === next.interfaces.map((i) => i.id).join();
  if (!a || dt <= 0 || !sameSet) return { rxBps: null, txBps: null, label: b.label, missing: false };
  const rate = (x: number, y: number) => (y >= x ? ((y - x) * 8) / dt : null);
  return { rxBps: rate(a.rx, b.rx), txBps: rate(a.tx, b.tx), label: b.label, missing: false };
}

/** bit/s を読みやすい表記に（例: "12.3 Mbps"） */
export function formatBps(bps: number | null): string {
  if (bps === null) return "取得不可";
  if (bps >= 1e9) return `${(bps / 1e9).toFixed(2)} Gbps`;
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(bps >= 1e8 ? 0 : 1)} Mbps`;
  if (bps >= 1e3) return `${(bps / 1e3).toFixed(bps >= 1e5 ? 0 : 1)} kbps`;
  return `${Math.round(bps)} bps`;
}

export interface PingStats {
  /** 直近の往復時間（ms）。失敗なら null */
  last: number | null;
  avg: number | null;
  /** 隣り合う成功値の差の平均（ms） */
  jitter: number | null;
  /** 損失率（0〜100%）。試行 0 回なら null */
  loss: number | null;
  count: number;
}

/** ping 履歴（null = 失敗）から統計を出す */
export function pingStats(history: (number | null)[]): PingStats {
  const count = history.length;
  if (!count) return { last: null, avg: null, jitter: null, loss: null, count: 0 };
  const ok = history.filter((v): v is number => v !== null);
  const avg = ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null;
  let jitter: number | null = null;
  if (ok.length >= 2) {
    let sum = 0;
    for (let i = 1; i < ok.length; i++) sum += Math.abs(ok[i] - ok[i - 1]);
    jitter = sum / (ok.length - 1);
  }
  return { last: history[count - 1], avg, jitter, loss: ((count - ok.length) / count) * 100, count };
}

/** ping の色分け（ゲーム用途の目安） */
export function pingColor(ms: number | null): string {
  if (ms === null) return "#f87171";
  if (ms >= 100) return "#f87171";
  if (ms >= 50) return "#fbbf24";
  return "var(--accent)";
}

/** 速度履歴をグラフ用（0〜100）に正規化。最大値基準 */
export function normalize(values: (number | null)[]): (number | null)[] {
  const max = Math.max(0, ...values.filter((v): v is number => v !== null));
  if (max <= 0) return values.map((v) => (v === null ? null : 0));
  return values.map((v) => (v === null ? null : (v / max) * 100));
}

/** IPv4 アドレスとして妥当か（Rust 側でも再検証する） */
export function isValidPingTarget(s: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s.trim());
  if (!m) return false;
  const o = m.slice(1).map(Number);
  if (o.some((n) => n > 255)) return false;
  if (o.every((n) => n === 0) || o.every((n) => n === 255) || (o[0] >= 224 && o[0] <= 239)) return false;
  return true;
}
