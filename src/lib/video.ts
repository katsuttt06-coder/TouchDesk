// YouTube / Twitch の URL・チャンネル名から埋め込み用 URL を作る（公式の埋め込みプレーヤーのみ）
export type VideoSource =
  | { kind: "youtube"; videoId?: string; listId?: string; watchUrl: string }
  | { kind: "twitch"; channel?: string; videoId?: string; watchUrl: string };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_LIST = /^[A-Za-z0-9_-]{10,64}$/;
const TW_NAME = /^[A-Za-z0-9_]{3,25}$/;

export function parseVideo(input: string): VideoSource | null {
  const s = input.trim();
  if (!s) return null;
  if (YT_ID.test(s) && !TW_NAME.test(s)) return { kind: "youtube", videoId: s, watchUrl: `https://www.youtube.com/watch?v=${s}` };
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
    let id: string | undefined;
    if (host === "youtu.be") id = parts[0];
    else if (parts[0] === "watch") id = u.searchParams.get("v") ?? undefined;
    else if (["live", "shorts", "embed"].includes(parts[0])) id = parts[1];
    const list = u.searchParams.get("list") ?? undefined;
    const videoId = id && YT_ID.test(id) ? id : undefined;
    const listId = list && YT_LIST.test(list) ? list : undefined;
    if (!videoId && !listId) return null;
    const watchUrl = videoId ? `https://www.youtube.com/watch?v=${videoId}${listId ? `&list=${listId}` : ""}` : `https://www.youtube.com/playlist?list=${listId}`;
    return { kind: "youtube", videoId, listId, watchUrl };
  }
  if (host === "twitch.tv") {
    if (parts[0] === "videos" && /^\d{1,15}$/.test(parts[1] ?? "")) return { kind: "twitch", videoId: parts[1], watchUrl: `https://www.twitch.tv/videos/${parts[1]}` };
    if (parts[0] && TW_NAME.test(parts[0])) return { kind: "twitch", channel: parts[0].toLowerCase(), watchUrl: `https://www.twitch.tv/${parts[0].toLowerCase()}` };
    return null;
  }
  return null;
}

/** チャンネル名だけを入力した場合は Twitch として扱う */
export function parseVideoOrChannel(input: string, prefer: "youtube" | "twitch"): VideoSource | null {
  const s = input.trim();
  if (prefer === "twitch" && TW_NAME.test(s)) return { kind: "twitch", channel: s.toLowerCase(), watchUrl: `https://www.twitch.tv/${s.toLowerCase()}` };
  return parseVideo(s);
}

export function embedUrl(v: VideoSource, opts: { autoplay: boolean; muted: boolean; parent: string }): string {
  if (v.kind === "youtube") {
    const q = new URLSearchParams({ autoplay: opts.autoplay ? "1" : "0", mute: opts.muted ? "1" : "0", playsinline: "1", rel: "0" });
    if (v.listId) q.set("list", v.listId);
    const path = v.videoId ? v.videoId : "videoseries";
    return `https://www.youtube-nocookie.com/embed/${path}?${q}`;
  }
  const q = new URLSearchParams({ parent: opts.parent, autoplay: String(opts.autoplay), muted: String(opts.muted) });
  if (v.channel) q.set("channel", v.channel);
  if (v.videoId) q.set("video", `v${v.videoId}`);
  return `https://player.twitch.tv/?${q}`;
}
