/**
 * Studio Trends phase 2: share intake. Pure.
 *
 * A phone's share sheet sends a title, some text and a URL. Pick the first https URL in that order
 * (url, then text, then title), check it with parseTrendsLink and return the clean canonical URL.
 * No network call: a short link stays a short link and is never followed.
 * Nothing is saved here. The person confirms in the intake dialog.
 */
import { parseTrendsLink } from "./link-intake";

export const SHARE_PARAM_MAX = 2048;

export type ShareIntakeReason = "no_link" | "invalid_url" | "unsupported_platform" | "not_a_post_or_profile";

export interface ShareIntakeResult {
  /** The canonical, tracking-free URL when the shared link is a supported public post or profile. */
  url: string | null;
  /** The raw link that was picked, so a dialog can show what could not be used. Null when none was found. */
  candidate: string | null;
  /** Null when `url` is set. */
  reason: ShareIntakeReason | null;
}

export interface ShareParams {
  share_url?: string | string[] | null;
  share_text?: string | string[] | null;
  share_title?: string | string[] | null;
}

const HTTPS = /https:\/\/[^\s<>"'`]+/i;
const HTTP = /http:\/\/[^\s<>"'`]+/i;
// A sentence often ends right after a pasted link.
const TRAILING = /[.,;:!?)\]}>'"]+$/;

const first = (value: string | string[] | null | undefined): string => {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one : "";
};

function find(pattern: RegExp, values: string[]): string | null {
  for (const value of values) {
    const match = pattern.exec(value);
    if (match) return match[0].replace(TRAILING, "");
  }
  return null;
}

export function pickShareLink(params: ShareParams): ShareIntakeResult {
  // A value over the limit is ignored whole: it is not a share the app can read safely.
  const values = [params.share_url, params.share_text, params.share_title]
    .map(first)
    .map(value => (value.length <= SHARE_PARAM_MAX ? value : ""));
  const https = find(HTTPS, values);
  if (!https) {
    const http = find(HTTP, values);
    return http ? { url: null, candidate: http.slice(0, SHARE_PARAM_MAX), reason: "invalid_url" } : { url: null, candidate: null, reason: "no_link" };
  }
  const parsed = parseTrendsLink(https);
  return parsed.ok
    ? { url: parsed.link.canonicalUrl, candidate: https, reason: null }
    : { url: null, candidate: https, reason: parsed.reason };
}
