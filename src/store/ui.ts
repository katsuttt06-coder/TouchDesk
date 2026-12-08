import { create } from "zustand";

export type ToastKind = "success" | "error" | "info" | "warning";
export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  lines?: string[];
  action?: { label: string; run: () => void };
}

interface UiState {
  editMode: boolean;
  selectedWidgetId: string | null;
  panel: null | "display" | "presets" | "devices" | "calendar" | "discord" | "theme";
  toasts: Toast[];
  /** 画面に重なる UI（シート・メニュー）の数。埋め込みブラウザはその間隠す（ネイティブ表示は HTML より手前に出るため） */
  overlays: number;
  /** ブラウザなどで文字入力するため、一時的に「アクティブを奪わない」を解除している */
  keyboardMode: boolean;
  setKeyboardMode(v: boolean): void;
  pushOverlay(): void;
  popOverlay(): void;
  setEditMode(v: boolean): void;
  select(id: string | null): void;
  openPanel(p: UiState["panel"]): void;
  toast(t: Omit<Toast, "id">, ms?: number): void;
  dismiss(id: number): void;
}

let seq = 1;

export const useUi = create<UiState>((set, get) => ({
  editMode: false,
  selectedWidgetId: null,
  panel: null,
  toasts: [],
  overlays: 0,
  keyboardMode: false,
  setKeyboardMode: (v) => set({ keyboardMode: v }),
  pushOverlay: () => set((s) => ({ overlays: s.overlays + 1 })),
  popOverlay: () => set((s) => ({ overlays: Math.max(0, s.overlays - 1) })),
  setEditMode: (v) => set({ editMode: v, selectedWidgetId: v ? get().selectedWidgetId : null }),
  select: (id) => set({ selectedWidgetId: id }),
  openPanel: (p) => set({ panel: p }),
  toast(t, ms) {
    const id = seq++;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
    const timeout = ms ?? (t.kind === "error" || t.lines?.length ? 7000 : 2500);
    window.setTimeout(() => get().dismiss(id), timeout);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}));

export const toast = (t: Omit<Toast, "id">, ms?: number) => useUi.getState().toast(t, ms);
