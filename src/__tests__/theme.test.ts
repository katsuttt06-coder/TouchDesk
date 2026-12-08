import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../lib/schema";
import { createDefaultSettings } from "../store/defaults";
import { windowEffectFor } from "../lib/theme";

describe("theme settings", () => {
  it("defaults to the classic theme for new settings", () => {
    const s = createDefaultSettings(1920, 1080);
    expect(s.theme.id).toBe("classic");
    expect(SettingsSchema.parse(s).theme).toEqual(s.theme);
  });
  it("fills in the theme for settings saved before themes existed", () => {
    const { theme: _omit, ...old } = createDefaultSettings(1920, 1080);
    expect(SettingsSchema.parse(old).theme).toEqual({ id: "classic", wallpaper: "aurora", tint: 0.35, blur: 24 });
  });
  it("rejects unknown themes and out-of-range values", () => {
    const s = createDefaultSettings(1920, 1080);
    expect(SettingsSchema.safeParse({ ...s, theme: { ...s.theme, id: "neon" } }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...s, theme: { ...s.theme, blur: 999 } }).success).toBe(false);
  });
  it("only asks Windows for a window effect with liquid glass + desktop wallpaper", () => {
    const base = { id: "liquidGlass", wallpaper: "aurora", tint: 0.3, blur: 20 } as const;
    expect(windowEffectFor(base)).toBe("none");
    expect(windowEffectFor({ ...base, wallpaper: "desktopBlur" })).toBe("blur");
    expect(windowEffectFor({ ...base, wallpaper: "desktopAcrylic" })).toBe("acrylic");
    expect(windowEffectFor({ ...base, id: "classic", wallpaper: "desktopBlur" })).toBe("none");
  });
});
