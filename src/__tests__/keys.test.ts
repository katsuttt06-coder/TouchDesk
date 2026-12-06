import { describe, expect, it } from "vitest";
import { comboFromEvent } from "../lib/keys";

const ev = (code: string, m: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({ code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...m });

describe("comboFromEvent", () => {
  it("修飾キーとキーを組み立てる", () => {
    expect(comboFromEvent(ev("KeyM", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+M");
    expect(comboFromEvent(ev("F13"))).toBe("F13");
    expect(comboFromEvent(ev("Numpad5", { altKey: true }))).toBe("Alt+NumPad5");
  });
  it("修飾キーのみ・未対応キーは null", () => {
    expect(comboFromEvent(ev("ShiftLeft", { shiftKey: true }))).toBeNull();
    expect(comboFromEvent(ev("Semicolon", { ctrlKey: true }))).toBeNull();
  });
});
