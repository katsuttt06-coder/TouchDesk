// ネットワーク速度（送受信）と ping を表示するウィジェット。
// 表示中かつウィンドウが見えている間だけ取得する（CLAUDE.md ルール 10）。
import { ArrowDown, ArrowUp, Wifi } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { defineWidget } from "../types";
import { Button, Field, NumberStepper, Toggle, cx, inputClass } from "../../components/ui";
import { Sparkline } from "../monitor/charts";
import { errorMessage, isTauri, nativeNetwork, type InterfaceCounters, type NetworkSnapshot } from "../../lib/native";
import { computeRates, formatBps, isValidPingTarget, normalize, pingColor, pingStats } from "../../lib/network";

const schema = z.object({
  /** "" = 接続中の全アダプターの合計 */
  interfaceId: z.string().max(32),
  intervalSec: z.number().int().min(1).max(10),
  ping: z.boolean(),
  pingTarget: z.string().max(15),
  pingIntervalSec: z.number().int().min(2).max(60),
  showGraph: z.boolean(),
});
type S = z.infer<typeof schema>;

const HISTORY = 60;
const PING_HISTORY = 30;
const PRESETS: [string, string][] = [
  ["1.1.1.1", "Cloudflare"],
  ["8.8.8.8", "Google"],
];

function useVisible() {
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

/** setTimeout の連鎖で定期実行（前回の処理が終わってから次を予約し、重ならないようにする） */
function useLoop(active: boolean, ms: number, fn: () => Promise<void>) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let t: number | undefined;
    const tick = async () => {
      await ref.current().catch(() => {});
      if (alive) t = window.setTimeout(tick, ms);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [active, ms]);
}

function useNetwork(settings: S, enabled: boolean) {
  const prev = useRef<NetworkSnapshot | null>(null);
  const [rx, setRx] = useState<(number | null)[]>([]);
  const [tx, setTx] = useState<(number | null)[]>([]);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pings, setPings] = useState<(number | null)[]>([]);
  const [pingError, setPingError] = useState<string | null>(null);

  // 対象や宛先が変わったら履歴をリセット（違う対象の値を混ぜない）
  useEffect(() => {
    prev.current = null;
    setRx([]);
    setTx([]);
  }, [settings.interfaceId]);
  useEffect(() => {
    setPings([]);
    setPingError(null);
  }, [settings.pingTarget]);

  useLoop(enabled, settings.intervalSec * 1000, async () => {
    try {
      const snap = await nativeNetwork.snapshot();
      const first = prev.current === null;
      const r = computeRates(prev.current, snap, settings.interfaceId);
      prev.current = snap;
      setLabel(r.label);
      setError(r.missing ? (settings.interfaceId ? "選んだアダプターが見つかりません" : "接続中のアダプターがありません") : null);
      if (r.missing) return;
      if (first) return; // 初回は差分が取れないので履歴に入れない
      setRx((h) => [...h, r.rxBps].slice(-HISTORY));
      setTx((h) => [...h, r.txBps].slice(-HISTORY));
    } catch (e) {
      prev.current = null;
      setError(errorMessage(e));
    }
  });

  const pingOk = settings.ping && isValidPingTarget(settings.pingTarget);
  useLoop(enabled && pingOk, settings.pingIntervalSec * 1000, async () => {
    try {
      const r = await nativeNetwork.ping(settings.pingTarget.trim(), 2000);
      setPingError(r.ok ? null : r.message);
      setPings((h) => [...h, r.ok ? r.rttMs : null].slice(-PING_HISTORY));
    } catch (e) {
      setPingError(errorMessage(e));
    }
  });

  return { rx, tx, label, error, pings, pingError, pingOk };
}

function RateRow({ icon: Icon, label, values, color }: { icon: typeof ArrowDown; label: string; values: (number | null)[]; color: string }) {
  const v = values.length ? values[values.length - 1] : null;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icon size={18} className="shrink-0" style={{ color }} />
      <span className="sr-only">{label}</span>
      <span className="truncate text-xl font-semibold tabular-nums">{values.length ? formatBps(v) : <span className="text-sm text-zinc-500">計測中…</span>}</span>
    </div>
  );
}

export const networkWidget = defineWidget<S>({
  type: "network",
  displayName: "ネットワーク・ping",
  description: "ダウンロード・アップロード速度と、指定した宛先への ping（応答時間・損失率）",
  icon: Wifi,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  settingsSchema: schema,
  defaultSettings: { interfaceId: "", intervalSec: 1, ping: true, pingTarget: "1.1.1.1", pingIntervalSec: 5, showGraph: true },
  dataSources: [],
  Component({ settings }) {
    const visible = useVisible();
    const native = isTauri();
    const n = useNetwork(settings, native && visible);
    if (!native) return <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-400">ブラウザプレビューでは取得できません</div>;
    const st = pingStats(n.pings);
    const both = [...n.rx, ...n.tx];
    const max = Math.max(0, ...both.filter((v): v is number => v !== null));
    const scale = (vs: (number | null)[]) => (max > 0 ? vs.map((v) => (v === null ? null : (v / max) * 100)) : normalize(vs));
    return (
      <div className="@container flex h-full flex-col gap-1 px-3 py-2">
        <div className="flex items-baseline justify-between gap-2 text-[11px] text-zinc-500">
          <span className="truncate">{n.error ?? n.label}</span>
          {n.rx.length > 0 && max > 0 && <span className="shrink-0 tabular-nums">最大 {formatBps(max)}</span>}
        </div>
        <div className="grid grid-cols-1 gap-x-3 @[16rem]:grid-cols-2">
          <RateRow icon={ArrowDown} label="受信" values={n.rx} color="#38bdf8" />
          <RateRow icon={ArrowUp} label="送信" values={n.tx} color="#a78bfa" />
        </div>
        {settings.showGraph && (
          <div className="relative min-h-6 flex-1">
            <div className="absolute inset-0"><Sparkline values={scale(n.rx)} color="#38bdf8" /></div>
            <div className="absolute inset-0 opacity-80"><Sparkline values={scale(n.tx)} color="#a78bfa" /></div>
          </div>
        )}
        {settings.ping && (
          <div className="flex items-baseline gap-2 border-t border-white/10 pt-1 text-sm">
            <span className="shrink-0 text-xs text-zinc-400">ping</span>
            {!n.pingOk ? (
              <span className="truncate text-xs text-zinc-500">宛先の IPv4 アドレスを設定してください</span>
            ) : st.count === 0 ? (
              <span className="text-xs text-zinc-500">計測中…</span>
            ) : (
              <>
                <span className="text-lg font-semibold tabular-nums" style={{ color: pingColor(st.last) }}>{st.last === null ? "応答なし" : `${st.last} ms`}</span>
                <span className="truncate text-[11px] text-zinc-500 tabular-nums">
                  平均 {st.avg === null ? "-" : Math.round(st.avg)} ms ・ 揺らぎ {st.jitter === null ? "-" : Math.round(st.jitter)} ms ・ 損失 {Math.round(st.loss ?? 0)}%
                </span>
              </>
            )}
          </div>
        )}
        {settings.ping && n.pingError && st.last === null && <div className="truncate text-[11px] text-red-300">{n.pingError}</div>}
      </div>
    );
  },
  SettingsComponent({ settings, onChange }) {
    const set = (p: Partial<S>) => onChange({ ...settings, ...p });
    const [ifs, setIfs] = useState<InterfaceCounters[]>([]);
    const [target, setTarget] = useState(settings.pingTarget);
    useEffect(() => {
      if (isTauri()) void nativeNetwork.snapshot().then((s) => setIfs(s.interfaces)).catch(() => {});
    }, []);
    const valid = isValidPingTarget(target);
    return (
      <div className="space-y-3">
        <div className="space-y-1">
          <span className="px-2 text-xs text-zinc-400">アダプター</span>
          {[{ id: "", name: "自動（接続中のすべての合計）", description: "" }, ...ifs].map((i) => (
            <button key={i.id} type="button" onClick={() => set({ interfaceId: i.id })} className={cx("flex min-h-11 w-full flex-col justify-center rounded-xl border px-3 text-left text-sm", settings.interfaceId === i.id ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-white/10")}>
              <span>{i.name}</span>
              {i.description && <span className="text-[11px] text-zinc-500">{i.description}</span>}
            </button>
          ))}
        </div>
        <Field label="速度の更新間隔">
          <NumberStepper value={settings.intervalSec} min={1} max={10} onChange={(intervalSec) => set({ intervalSec })} format={(v) => `${v} 秒`} />
        </Field>
        <Toggle label="グラフ" checked={settings.showGraph} onChange={(showGraph) => set({ showGraph })} />
        <Toggle label="ping を計測" description="ICMP エコー（管理者権限は不要）。宛先によっては応答しません" checked={settings.ping} onChange={(ping) => set({ ping })} />
        {settings.ping && (
          <>
            <Field label="ping の宛先（IPv4 アドレス）">
              <div className="grid grid-cols-2 gap-1 pb-1">
                {PRESETS.map(([ip, name]) => (
                  <Button key={ip} active={settings.pingTarget === ip} onClick={() => { setTarget(ip); set({ pingTarget: ip }); }}>{`${name}（${ip}）`}</Button>
                ))}
              </div>
              <input
                className={inputClass}
                value={target}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                maxLength={15}
                onChange={(e) => {
                  setTarget(e.target.value);
                  if (isValidPingTarget(e.target.value)) set({ pingTarget: e.target.value.trim() });
                }}
              />
              {!valid && <span className="px-1 text-xs text-red-300">IPv4 アドレス（例: 192.168.1.1）で入力してください</span>}
            </Field>
            <Field label="ping の間隔">
              <NumberStepper value={settings.pingIntervalSec} min={2} max={60} onChange={(pingIntervalSec) => set({ pingIntervalSec })} format={(v) => `${v} 秒`} />
            </Field>
          </>
        )}
      </div>
    );
  },
});
