// 誤タッチ防止の確認画面（画面中央・大きなボタン。10 秒で自動キャンセル）
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle } from "lucide-react";
import { Button, useOverlay } from "../../components/ui";

const TIMEOUT_SEC = 10;

export function ConfirmDialog({ title, detail, danger, onConfirm, onCancel }: { title: string; detail?: string; danger?: boolean; onConfirm(): void; onCancel(): void }) {
  useOverlay();
  const [left, setLeft] = useState(TIMEOUT_SEC);
  useEffect(() => {
    const t = window.setInterval(() => setLeft((x) => x - 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    if (left <= 0) onCancel();
  }, [left, onCancel]);
  return createPortal(
    <div role="alertdialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-zinc-900 p-6 text-center shadow-2xl">
        {danger && <AlertTriangle className="mx-auto mb-3 text-amber-300" size={36} />}
        <h2 className="text-lg font-semibold">{title}</h2>
        {detail && <p className="mt-1 text-sm text-zinc-400">{detail}</p>}
        <div className="mt-6 grid grid-cols-2 gap-3">
          <Button className="min-h-16 text-base" onClick={onCancel}>キャンセル</Button>
          <Button className="min-h-16 text-base" variant={danger ? "danger" : "primary"} onClick={onConfirm}>実行する</Button>
        </div>
        <p className="mt-3 text-xs text-zinc-500">{left} 秒後に自動でキャンセルします</p>
      </div>
    </div>,
    document.body,
  );
}
