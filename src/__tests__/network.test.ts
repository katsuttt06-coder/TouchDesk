import { describe, expect, it } from "vitest";
import { computeRates, formatBps, isValidPingTarget, normalize, pingStats } from "../lib/network";
import type { NetworkSnapshot } from "../lib/native";

const iface = (id: string, rx: number, tx: number) => ({ id, name: id === "a" ? "イーサネット" : "Wi-Fi", description: "", kind: "ethernet" as const, rxBytes: rx, txBytes: tx, linkBps: null });
const snap = (ts: number, ...interfaces: ReturnType<typeof iface>[]): NetworkSnapshot => ({ ts, interfaces });

describe("ネットワーク速度", () => {
  it("差分から bit/s を求める", () => {
    const r = computeRates(snap(0, iface("a", 1000, 0)), snap(2000, iface("a", 1000 + 250_000, 1000)), "");
    expect(r.rxBps).toBe(1_000_000);
    expect(r.txBps).toBe(4000);
    expect(r.label).toBe("イーサネット");
  });
  it("自動は全アダプターの合計", () => {
    const r = computeRates(snap(0, iface("a", 0, 0), iface("b", 0, 0)), snap(1000, iface("a", 100, 0), iface("b", 100, 0)), "");
    expect(r.rxBps).toBe(1600);
    expect(r.label).toBe("合計");
  });
  it("初回・カウンター減少・構成変化は取得不可", () => {
    expect(computeRates(null, snap(0, iface("a", 1, 1)), "").rxBps).toBeNull();
    expect(computeRates(snap(0, iface("a", 100, 0)), snap(1000, iface("a", 50, 0)), "").rxBps).toBeNull();
    expect(computeRates(snap(0, iface("a", 0, 0)), snap(1000, iface("a", 10, 0), iface("b", 10, 0)), "").rxBps).toBeNull();
  });
  it("指定アダプターが無ければ missing", () => {
    expect(computeRates(null, snap(0, iface("a", 0, 0)), "zzz").missing).toBe(true);
    expect(computeRates(null, snap(0), "").missing).toBe(true);
  });
  it("表記", () => {
    expect(formatBps(null)).toBe("取得不可");
    expect(formatBps(512)).toBe("512 bps");
    expect(formatBps(12_345)).toBe("12.3 kbps");
    expect(formatBps(12_300_000)).toBe("12.3 Mbps");
    expect(formatBps(940_000_000)).toBe("940 Mbps");
    expect(formatBps(2_500_000_000)).toBe("2.50 Gbps");
  });
  it("正規化", () => {
    expect(normalize([0, 50, null, 100])).toEqual([0, 50, null, 100]);
    expect(normalize([0, null])).toEqual([0, null]);
  });
});

describe("ping", () => {
  it("統計", () => {
    const s = pingStats([10, 20, null, 30]);
    expect(s.last).toBe(30);
    expect(s.avg).toBe(20);
    expect(s.jitter).toBe(10);
    expect(s.loss).toBe(25);
    expect(pingStats([]).loss).toBeNull();
    expect(pingStats([null]).last).toBeNull();
  });
  it("宛先の検証", () => {
    for (const ok of ["1.1.1.1", "192.168.0.1", " 8.8.8.8 "]) expect(isValidPingTarget(ok)).toBe(true);
    for (const ng of ["", "0.0.0.0", "255.255.255.255", "224.0.0.1", "300.1.1.1", "example.com", "1.1.1", "1.1.1.1; calc"]) expect(isValidPingTarget(ng)).toBe(false);
  });
});
