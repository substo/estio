import { DEVICE_ROUTES } from "@/lib/settings/device-routes";
/**
 * Studio Trends inbox: wording and small formatters shared by the client components. Pure; no network.
 * Scoring and evidence authorization stay on the server.
 */
import { LINK_MESSAGES } from "@/lib/studio/trends/inbox-policy";
import type { ContenderItem, ContenderState } from "@/lib/studio/trends/inbox-service";

export const trendsDevicesHref = `${DEVICE_ROUTES.computer}?trends=1#trends-devices`;

export const PLATFORM_LABELS: Record<string, string> = { instagram: "Instagram", tiktok: "TikTok", facebook: "Facebook", youtube: "YouTube" };
export const FORMAT_LABELS: Record<string, string> = {
  reel: "Reel", short: "Short", long_video: "Video", video: "Video", live: "Live", image: "Photo", carousel: "Carousel", story: "Story", text: "Post", unknown: "Post",
};
export const STATE_LABELS: Record<ContenderState, string> = { new: "New", shortlisted: "Shortlisted", dismissed: "Dismissed", imported: "Imported" };
export const DISMISS_REASONS = [
  { value: "", label: "No reason" }, { value: "off_topic", label: "Off topic" }, { value: "already_seen", label: "Already seen" },
  { value: "low_quality", label: "Low quality" }, { value: "other", label: "Other" },
] as const;
export const LANGUAGE_LABELS: Record<string, string> = {
  en: "English", el: "Greek", ru: "Russian", de: "German", fr: "French", es: "Spanish", it: "Italian", pt: "Portuguese", nl: "Dutch",
  pl: "Polish", tr: "Turkish", ar: "Arabic", uk: "Ukrainian", he: "Hebrew", ro: "Romanian", bg: "Bulgarian",
};
export const platformLabel = (value: string) => PLATFORM_LABELS[value] ?? value;
export const formatLabel = (value: string) => FORMAT_LABELS[value] ?? "Post";
export const languageLabel = (value: string) => LANGUAGE_LABELS[value] ?? value;
export const stateLabel = (value: string) => STATE_LABELS[value as ContenderState] ?? value;

/** `instagram.com/reel/abc` from a canonical URL: host and path, no scheme, no `www.`, no trailing slash. */
export function urlHostPath(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.hostname.replace(/^www\./, "")}${path}`;
  } catch { return url; }
}
export const creatorName = (item: Pick<ContenderItem, "author">) => item.author ? (item.author.startsWith("@") ? item.author : `@${item.author}`) : "Unknown creator";

/** "5 min ago", "3 h ago", "2 days ago", then a short date. Server and client can differ by a minute, so callers set suppressHydrationWarning. */
export function relativeTime(iso: string, now = Date.now()): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return days === 1 ? "yesterday" : `${days} days ago`;
  return new Date(time).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function originAction(origin: NonNullable<ContenderItem["originSummary"]["latest"]>): string {
  return { paste: "Pasted", share: "Shared", monitor: "Found by monitoring", mac_browser: "Sent from a Mac" }[origin];
}

export function originLabel(summary: ContenderItem["originSummary"]): string {
  if (!summary.latest) return "";
  const how = originAction(summary.latest);
  return summary.count > 1 ? `${how} · added ${summary.count} times` : how;
}

/** The plain text for a link refusal. The server message is the fallback. */
export function linkErrorText(reason: string | undefined, fallback: string): string {
  if (reason && Object.hasOwn(LINK_MESSAGES, reason)) return LINK_MESSAGES[reason];
  return fallback;
}
export const SHARE_MESSAGES: Record<string, string> = {
  no_link: "No link was found in what you shared. Paste the link to one post or profile.",
  ...LINK_MESSAGES,
};

/** Does a new item belong in the list for these filters? Used after intake to decide whether to show it at the top. */
export function matchesFilters(item: ContenderItem, filters: { state: string; platform: string | null; q: string | null; since: string | null; topic: string | null; language: string | null; market: string | null }): boolean {
  if (filters.state !== "all" && filters.state !== item.review.state) return false;
  if (filters.platform && filters.platform !== item.platform) return false;
  if (filters.q && !(item.author ?? "").toLowerCase().includes(filters.q.replace(/^@+/, "").toLowerCase())) return false;
  if (filters.topic && (item.topic ?? "").toLowerCase() !== filters.topic.toLowerCase()) return false;
  if (filters.market && (item.market ?? "").toLowerCase() !== filters.market.toLowerCase()) return false;
  if (filters.language && item.language !== filters.language) return false;
  return true;
}
