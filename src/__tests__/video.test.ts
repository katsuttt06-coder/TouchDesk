import { describe, expect, it } from "vitest";
import { embedUrl, parseVideo, parseVideoOrChannel } from "../lib/video";

describe("video", () => {
  it("YouTube の各種 URL", () => {
    expect(parseVideo("https://www.youtube.com/watch?v=dQw4w9WgXcQ")?.kind).toBe("youtube");
    expect(parseVideo("https://youtu.be/dQw4w9WgXcQ")).toMatchObject({ videoId: "dQw4w9WgXcQ" });
    expect(parseVideo("youtube.com/live/dQw4w9WgXcQ")).toMatchObject({ videoId: "dQw4w9WgXcQ" });
    expect(parseVideo("https://www.youtube.com/playlist?list=PL1234567890ab")).toMatchObject({ listId: "PL1234567890ab" });
    expect(parseVideo("https://www.youtube.com/watch?v=bad")).toBeNull();
  });
  it("Twitch のチャンネル・動画", () => {
    expect(parseVideo("https://www.twitch.tv/SomeChannel")).toMatchObject({ kind: "twitch", channel: "somechannel" });
    expect(parseVideo("twitch.tv/videos/123456")).toMatchObject({ videoId: "123456" });
    expect(parseVideoOrChannel("some_channel", "twitch")).toMatchObject({ channel: "some_channel" });
    expect(parseVideo("https://evil.example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });
  it("埋め込み URL", () => {
    const yt = parseVideo("https://youtu.be/dQw4w9WgXcQ")!;
    expect(embedUrl(yt, { autoplay: false, muted: true, parent: "tauri.localhost" })).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=0&mute=1&playsinline=1&rel=0");
    const tw = parseVideo("twitch.tv/abc_def")!;
    expect(embedUrl(tw, { autoplay: true, muted: false, parent: "tauri.localhost" })).toBe("https://player.twitch.tv/?parent=tauri.localhost&autoplay=true&muted=false&channel=abc_def");
  });
});
