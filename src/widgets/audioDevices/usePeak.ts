import { useEffect, useRef, useState } from "react";
import { useAudio } from "../../store/audio";

/**
 * 入力レベルを取得する。表示中かつウィンドウが見えている間だけポーリングする。
 * null = 取得不可
 */
export function usePeak(id: string | undefined, enabled: boolean, intervalMs = 66) {
  const [peak, setPeak] = useState<number | null>(null);
  const backend = useAudio((s) => s.backend);
  const busy = useRef(false);
  useEffect(() => {
    if (!id || !enabled) {
      setPeak(null);
      return;
    }
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      if (!alive) return;
      if (!document.hidden && !busy.current) {
        busy.current = true;
        try {
          const [v] = await backend.peaks([id]);
          if (alive) setPeak(v ?? null);
        } catch {
          if (alive) setPeak(null);
        } finally {
          busy.current = false;
        }
      }
      timer = window.setTimeout(tick, document.hidden ? 1000 : intervalMs);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [id, enabled, backend, intervalMs]);
  return peak;
}
