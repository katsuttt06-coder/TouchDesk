// キー入力 → "Ctrl+Shift+M" 形式（Rust 側 discord::keys::parse と同じ書式）
export function comboFromEvent(e: Pick<KeyboardEvent, "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">): string | null {
  const c = e.code;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(c)) key = c.slice(3);
  else if (/^Digit[0-9]$/.test(c)) key = c.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(c)) key = c;
  else if (/^Numpad[0-9]$/.test(c)) key = `NumPad${c.slice(6)}`;
  else if (["Pause", "ScrollLock", "Insert", "Home", "End", "PageUp", "PageDown"].includes(c)) key = c;
  if (!key) return null; // 修飾キーのみ・未対応キー
  const mods = [e.ctrlKey && "Ctrl", e.shiftKey && "Shift", e.altKey && "Alt", e.metaKey && "Win"].filter(Boolean);
  return [...mods, key].join("+");
}
