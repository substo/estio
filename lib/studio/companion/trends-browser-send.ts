/**
 * Studio Trends phase 5 (subtask 2): "Send to Trends" from the companion.
 *
 * The user chooses one page. The companion sends that one URL and nothing else: no other tab, no history, no cookies, no page content,
 * no screenshot. The URL is checked here only so an obviously unsafe address never leaves the Mac; the server validates it again with the
 * Phase 2 link intake and decides the Location from the device's grant.
 */
import { randomUUID } from "node:crypto";
import type { ShareOutcome, TrendsDeviceApi } from "./trends-browser-api";
import type { ActiveTab } from "./trends-browser-chrome";

export type SendRefusal = "invalid_url" | "credentials_in_url" | "not_https";
export function checkSendableUrl(raw: unknown): { ok: true; url: string } | { ok: false; reason: SendRefusal } {
  if (typeof raw !== "string") return { ok: false, reason: "invalid_url" };
  const text = raw.trim();
  if (!text || text.length > 2048 || /[\x00-\x20\x7f]/.test(text)) return { ok: false, reason: "invalid_url" };
  let url: URL;
  try { url = new URL(text); } catch { return { ok: false, reason: "invalid_url" }; }
  if (url.protocol !== "https:") return { ok: false, reason: "not_https" };
  if (url.username || url.password) return { ok: false, reason: "credentials_in_url" };
  url.hash = "";
  return { ok: true, url: url.href };
}

export type SendResult =
  | { ok: true; created: boolean; contenderId: string }
  | { ok: false; reason: SendRefusal | "no_active_tab" | "ambiguous" | "not_a_web_page" | "browser_closed" | "server_denied" | "unreachable"; serverReason?: string; linkReason?: string };

export interface SendDeps {
  api: Pick<TrendsDeviceApi, "share">; activeTab?: () => Promise<ActiveTab>; newKey?: () => string;
  /** The local URL check. Tests replace it to send a local http fixture; production always uses checkSendableUrl. */
  check?: typeof checkSendableUrl;
}

/** Sends `url` when given, else the active tab of the Trends browser window. The same request key is used for the one retry. */
export async function sendToTrends(deps: SendDeps, input: { url?: string }): Promise<SendResult> {
  let candidate = input.url;
  if (candidate === undefined) {
    if (!deps.activeTab) return { ok: false, reason: "browser_closed" };
    const tab = await deps.activeTab();
    if (!tab.ok) return { ok: false, reason: tab.reason };
    candidate = tab.url;
  }
  const checked = (deps.check ?? checkSendableUrl)(candidate);
  if (!checked.ok) return { ok: false, reason: checked.reason };
  const requestKey = (deps.newKey ?? randomUUID)();
  let outcome: ShareOutcome = await deps.api.share({ url: checked.url, requestKey });
  if (!outcome.ok && outcome.kind === "unreachable") outcome = await deps.api.share({ url: checked.url, requestKey });
  if (outcome.ok) return { ok: true, created: outcome.created, contenderId: outcome.contenderId };
  if (outcome.kind === "unreachable") return { ok: false, reason: "unreachable" };
  return { ok: false, reason: "server_denied", serverReason: outcome.reason, ...(outcome.linkReason ? { linkReason: outcome.linkReason } : {}) };
}

/** Plain words for a refusal. Never includes the URL. */
export function sendMessage(result: SendResult): string {
  if (result.ok) return result.created ? "Sent to Trends. It is in the inbox for review." : "Already in Trends. Your team's inbox has it.";
  switch (result.reason) {
    case "invalid_url": case "not_https": return "That is not a public https link.";
    case "credentials_in_url": return "That link has a user name or password in it. Remove them and try again.";
    case "no_active_tab": return "No tab is open in the Trends browser window.";
    case "ambiguous": return "More than one tab is showing. Click the page you want to send, then try again.";
    case "not_a_web_page": return "The tab you are looking at is not a web page.";
    case "browser_closed": return "The Trends browser window is not open. Run trends-browser first, or give a link with --url.";
    case "unreachable": return "Could not reach Studio. Check your connection and try again.";
    case "server_denied": switch (result.serverReason) {
      case "grant_not_found": case "grant_expired": case "grant_revoked": return "Send to Trends is not approved for this Mac. Approve it in Studio first.";
      case "companion_update_required": return "Update the Studio companion on this Mac, then try again.";
      case "invalid_link": return "Trends cannot use that link. Send a public post or profile on a supported platform.";
      case "platform_not_granted": return "This Mac is not approved to send links from that platform.";
      case "operation_disabled": case "devices_disabled": case "trends_disabled": return "Send to Trends is not turned on for this Location.";
      case "limit_reached": return "Too many links were sent. Wait a few minutes and try again.";
      default: return "Studio did not accept the link.";
    }
  }
}
