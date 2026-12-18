/**
 * Studio Trends phase 1: manual public link intake.
 *
 * Validates and normalizes one pasted URL. No network call, no redirect following.
 * A recognised URL implies no monitoring, embedding, download or transcription:
 * those need their own capability grants (see MANUAL_LINK_IMPLIES).
 */
import { youtubeVideoId } from "../../google/youtube-policy";
import type { TrendsPlatform, TrendsPostFormat } from "./contract";

export const MANUAL_LINK_IMPLIES = { monitoring: false, media: false, score: false, processing: false } as const;

export interface TrendsLink {
  platform: TrendsPlatform;
  kind: "post" | "profile" | "short_link";
  externalId: string | null;
  canonicalUrl: string;
  format: TrendsPostFormat;
  author: string | null;
}

export type TrendsLinkResult =
  | { ok: true; link: TrendsLink }
  | { ok: false; reason: "invalid_url" | "unsupported_platform" | "not_a_post_or_profile" };

const MAX_URL_LENGTH = 2048;
const fail = (reason: "invalid_url" | "unsupported_platform" | "not_a_post_or_profile"): TrendsLinkResult => ({ ok: false, reason });
const ok = (link: TrendsLink): TrendsLinkResult => ({ ok: true, link });
const NOT_FOUND = fail("not_a_post_or_profile");

const IG_HOSTS = new Set(["instagram.com", "www.instagram.com"]);
const TIKTOK_HOSTS = new Set(["tiktok.com", "www.tiktok.com", "m.tiktok.com"]);
const TIKTOK_SHORT_HOSTS = new Set(["vm.tiktok.com", "vt.tiktok.com"]);
const FB_HOSTS = new Set(["facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com"]);
const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]);

const igCode = /^[A-Za-z0-9_-]{5,64}$/;
const igUser = /^[A-Za-z0-9._]{1,30}$/;
const IG_RESERVED = new Set([
  "explore", "accounts", "direct", "stories", "p", "reel", "reels", "tv", "about", "developer", "legal", "web", "directory",
  "challenge", "emailsignup", "login", "oauth", "press", "api", "privacy", "graphql", "nametag", "session", "static",
]);
const ttUser = /^@[A-Za-z0-9._]{1,64}$/;
const ttShortCode = /^[A-Za-z0-9_-]{4,64}$/;
const digits = /^\d{5,25}$/;
const fbSlug = /^[A-Za-z0-9.\-]{1,100}$/;
const fbPostId = /^[A-Za-z0-9_-]{5,100}$/;
const fbStory = /^[A-Za-z0-9]{3,100}$/;
const FB_RESERVED = new Set([
  "groups", "login", "share", "events", "messages", "watch", "reel", "marketplace", "gaming", "stories", "pages", "friends",
  "hashtag", "help", "policies", "privacy", "settings", "notifications", "photo", "photo.php", "permalink.php", "profile.php",
  "dialog", "sharer", "sharer.php", "plugins", "ads", "business", "public", "search", "bookmarks", "saved", "memories",
  "fundraisers", "jobs", "live", "videos", "places", "recover", "r.php", "login.php", "home.php", "ajax", "l.php",
]);
const ytHandle = /^@[\w.%-]{1,300}$/;
const ytChannelId = /^UC[A-Za-z0-9_-]{22}$/;

function segmentsOf(url: URL): string[] {
  return url.pathname.split("/").filter(Boolean);
}

function instagram(url: URL): TrendsLinkResult {
  const s = segmentsOf(url);
  const kinds: Record<string, { path: string; format: TrendsPostFormat }> = {
    p: { path: "p", format: "unknown" }, reel: { path: "reel", format: "reel" },
    reels: { path: "reel", format: "reel" }, tv: { path: "tv", format: "long_video" },
  };
  // /p/{code}, /reel/{code}, /reels/{code}, /tv/{code}, and the legacy /{user}/p/{code} form.
  const withUser = s.length === 3 && igUser.test(s[0]) && !IG_RESERVED.has(s[0].toLowerCase());
  const [kindSeg, code] = withUser ? [s[1], s[2]] : [s[0], s[1]];
  if ((s.length === 2 || withUser) && kindSeg && Object.hasOwn(kinds, kindSeg) && code && igCode.test(code)) {
    const k = kinds[kindSeg];
    return ok({ platform: "instagram", kind: "post", externalId: code, canonicalUrl: `https://www.instagram.com/${k.path}/${code}/`,
      format: k.format, author: withUser ? s[0].toLowerCase() : null });
  }
  if (s.length === 1 && igUser.test(s[0]) && !IG_RESERVED.has(s[0].toLowerCase())) {
    const user = s[0].toLowerCase();
    return ok({ platform: "instagram", kind: "profile", externalId: user, canonicalUrl: `https://www.instagram.com/${user}/`, format: "unknown", author: user });
  }
  return NOT_FOUND;
}

function tiktok(url: URL): TrendsLinkResult {
  const s = segmentsOf(url);
  if (TIKTOK_SHORT_HOSTS.has(url.hostname)) {
    if (s.length === 1 && ttShortCode.test(s[0])) {
      return ok({ platform: "tiktok", kind: "short_link", externalId: null, canonicalUrl: `https://${url.hostname}/${s[0]}/`, format: "unknown", author: null });
    }
    return NOT_FOUND;
  }
  if (s.length === 2 && s[0] === "t" && ttShortCode.test(s[1])) {
    return ok({ platform: "tiktok", kind: "short_link", externalId: null, canonicalUrl: `https://www.tiktok.com/t/${s[1]}/`, format: "unknown", author: null });
  }
  if (s.length === 3 && ttUser.test(s[0]) && s[1] === "video" && digits.test(s[2])) {
    return ok({ platform: "tiktok", kind: "post", externalId: s[2], canonicalUrl: `https://www.tiktok.com/${s[0]}/video/${s[2]}`, format: "unknown", author: s[0].slice(1) });
  }
  if (s.length === 1 && ttUser.test(s[0])) {
    return ok({ platform: "tiktok", kind: "profile", externalId: s[0].slice(1), canonicalUrl: `https://www.tiktok.com/${s[0]}`, format: "unknown", author: s[0].slice(1) });
  }
  return NOT_FOUND;
}

function facebook(url: URL): TrendsLinkResult {
  const s = segmentsOf(url);
  const post = (externalId: string, canonicalUrl: string, format: TrendsPostFormat, author: string | null) =>
    ok({ platform: "facebook", kind: "post", externalId, canonicalUrl, format, author });
  if (url.hostname === "fb.watch") {
    return s.length === 1 && ttShortCode.test(s[0])
      ? ok({ platform: "facebook", kind: "short_link", externalId: null, canonicalUrl: `https://fb.watch/${s[0]}/`, format: "unknown", author: null })
      : NOT_FOUND;
  }
  if (s.length === 0) return NOT_FOUND;
  const first = s[0].toLowerCase();
  if (first === "share") {
    const rest = s.slice(1);
    return rest.length >= 1 && rest.length <= 2 && rest.every(x => /^[A-Za-z0-9_-]{1,64}$/.test(x))
      ? ok({ platform: "facebook", kind: "short_link", externalId: null, canonicalUrl: `https://www.facebook.com/share/${rest.join("/")}/`, format: "unknown", author: null })
      : NOT_FOUND;
  }
  if (first === "permalink.php" && s.length === 1) {
    const story = url.searchParams.get("story_fbid");
    const id = url.searchParams.get("id");
    if (story && id && fbStory.test(story) && digits.test(id)) {
      return post(`${id}_${story}`, `https://www.facebook.com/permalink.php?story_fbid=${story}&id=${id}`, "unknown", null);
    }
    return NOT_FOUND;
  }
  if (first === "reel" && s.length === 2 && digits.test(s[1])) return post(s[1], `https://www.facebook.com/reel/${s[1]}`, "reel", null);
  if (first === "watch" && s.length === 1) {
    const v = url.searchParams.get("v");
    return v && digits.test(v) ? post(v, `https://www.facebook.com/watch/?v=${v}`, "unknown", null) : NOT_FOUND;
  }
  if (FB_RESERVED.has(first) || !fbSlug.test(s[0])) return NOT_FOUND;
  if (s.length === 3 && s[1] === "posts" && fbPostId.test(s[2])) return post(s[2], `https://www.facebook.com/${s[0]}/posts/${s[2]}`, "unknown", s[0]);
  if (s.length === 3 && s[1] === "videos" && digits.test(s[2])) return post(s[2], `https://www.facebook.com/${s[0]}/videos/${s[2]}`, "unknown", s[0]);
  if (s.length === 1) {
    return ok({ platform: "facebook", kind: "profile", externalId: s[0], canonicalUrl: `https://www.facebook.com/${s[0]}`, format: "unknown", author: s[0] });
  }
  return NOT_FOUND;
}

function youtube(url: URL, raw: string): TrendsLinkResult {
  let id: string | null = null;
  try { id = youtubeVideoId(raw); } catch { id = null; }
  if (id) {
    const path = url.pathname;
    if (path.startsWith("/shorts/")) {
      return ok({ platform: "youtube", kind: "post", externalId: id, canonicalUrl: `https://www.youtube.com/shorts/${id}`, format: "short", author: null });
    }
    return ok({ platform: "youtube", kind: "post", externalId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}`,
      format: path.startsWith("/live/") ? "live" : "unknown", author: null });
  }
  if (url.hostname === "youtu.be") return NOT_FOUND;
  const s = segmentsOf(url);
  if (s.length === 1 && ytHandle.test(s[0])) {
    return ok({ platform: "youtube", kind: "profile", externalId: s[0], canonicalUrl: `https://www.youtube.com/${s[0]}`, format: "unknown", author: s[0] });
  }
  if (s.length === 2 && s[0] === "channel" && ytChannelId.test(s[1])) {
    return ok({ platform: "youtube", kind: "profile", externalId: s[1], canonicalUrl: `https://www.youtube.com/channel/${s[1]}`, format: "unknown", author: null });
  }
  return NOT_FOUND;
}

/**
 * Parse one pasted public link. HTTPS only, no credentials or port, at most 2048 characters.
 * Only query parameters that identify a post survive; the hash is always dropped.
 */
export function parseTrendsLink(input: unknown): TrendsLinkResult {
  if (typeof input !== "string") return fail("invalid_url");
  const raw = input.trim();
  if (!raw || raw.length > MAX_URL_LENGTH || /[\x00-\x1f\x7f\s]/.test(raw)) return fail("invalid_url");
  let url: URL;
  try { url = new URL(raw); } catch { return fail("invalid_url"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return fail("invalid_url");
  url.hostname = url.hostname.replace(/\.$/, "").toLowerCase();
  const host = url.hostname;
  if (IG_HOSTS.has(host)) return instagram(url);
  if (TIKTOK_HOSTS.has(host) || TIKTOK_SHORT_HOSTS.has(host)) return tiktok(url);
  if (FB_HOSTS.has(host) || host === "fb.watch") return facebook(url);
  if (YT_HOSTS.has(host)) return youtube(url, raw);
  return fail("unsupported_platform");
}
