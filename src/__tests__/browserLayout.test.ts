import { describe, expect, it } from "vitest";
import { autoToolbarSide, avoidFloats, supportsWideVideo } from "../lib/browserLayout";

describe("ブラウザの配置", () => {
  it("横長のタイルは左、縦長・16:9 以下のタイルは上にツールバーを置く", () => {
    expect(autoToolbarSide(1280, 480)).toBe("left");
    expect(autoToolbarSide(1280, 720)).toBe("left");
    expect(autoToolbarSide(800, 700)).toBe("top");
    expect(autoToolbarSide(400, 900)).toBe("top");
  });
  it("ボタンと重なる分だけ、動画が大きく残る側を削る", () => {
    const wide = { left: 0, top: 0, right: 1800, bottom: 460 };
    expect(avoidFloats(wide, [{ left: 1750, top: 420, right: 1790, bottom: 460 }])).toEqual({ ...wide, right: 1746 });
    const tall = { left: 0, top: 0, right: 700, bottom: 1200 };
    expect(avoidFloats(tall, [{ left: 650, top: 1150, right: 690, bottom: 1190 }])).toEqual({ ...tall, bottom: 1146 });
    expect(avoidFloats(tall, [{ left: 800, top: 0, right: 850, bottom: 50 }])).toEqual(tall);
    expect(avoidFloats(wide, [{ left: 0, top: 0, right: 1800, bottom: 60 }])).toEqual({ ...wide, top: 64 });
  });
  it("動画の拡大は YouTube 本体だけ", () => {
    expect(supportsWideVideo("https://www.youtube.com/watch?v=abc")).toBe(true);
    expect(supportsWideVideo("https://music.youtube.com/")).toBe(false);
    expect(supportsWideVideo("https://www.youtube.com.example.com/")).toBe(false);
    expect(supportsWideVideo("")).toBe(false);
  });
});
