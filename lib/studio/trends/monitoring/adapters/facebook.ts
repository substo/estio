/**
 * Studio Trends phase 3: Facebook Pages monitor adapter.
 *
 * - Managed Page (own account, `account.read_own_media`): the Page's posts with its Page token. Shares, reactions and
 *   comments are public counts. A reel is recognised only from the permalink the provider returns (`/reel/`).
 * - Another public Page (rival, `account.discover_public`): needs Page Public Content Access (the policy checks the product
 *   access before issuing the grant). The phase 1 connector reads posts only for a public Page, so a rival monitor records
 *   posts and their visibility but no metrics; the metrics grant is not supported by the connector yet.
 * - Personal profiles, groups and feeds are refused before any call. Insights (`account.read_own_insights`) stay a separate
 *   grant and this adapter refuses one: the connector has no Facebook insights read.
 * - A post the provider no longer returns on a page that covers it is reported removed. A post the provider marks
 *   `is_hidden` or not `is_published` (when the grant allows those fields) is `hidden`.
 */
import { MonitorAdapterError } from "../errors";
import { classifyFacebookFormat } from "../classify";
import type { MonitorAdapter, MonitorPage } from "../types";
import { LIST_PAGE_SIZE, NUMERIC_ID, assemblePage, checkGrant, checkRequest, cursorOut, guarded, publishedMsOf, readOnce, removedByCoverage, runContext } from "./shared";

const PAGE_NAME = /^[A-Za-z0-9.\-]{1,80}$/;
/** Facebook paths that name a person's profile, a group, a feed or a section rather than a Page. */
const NOT_A_PAGE = new Set(["me", "profile.php", "groups", "group", "feed", "home", "watch", "marketplace", "events", "pages", "people", "friends", "stories", "reel", "reels", "photo", "photos", "login", "share", "sharer.php"]);
const OWN_EXPECTED = ["created_time", "permalink_url"] as const;
const PUBLIC_EXPECTED = ["posts.created_time", "posts.permalink_url"] as const;

export const facebookAdapter: MonitorAdapter = async (grant, request, deps) => {
  checkRequest(request, "facebook");
  const m = request.monitor;
  // Profiles, groups and feeds are never collected unattended.
  if (m.accountType !== "facebook_page") throw new MonitorAdapterError("scope_refused");
  if (deps.insightsGrant !== undefined) throw new MonitorAdapterError("grant_mismatch");
  const own = m.scope === "own_account";
  if (own ? !NUMERIC_ID.test(m.externalAccountId) : (!PAGE_NAME.test(m.externalAccountId) || NOT_A_PAGE.has(m.externalAccountId.toLowerCase()))) {
    throw new MonitorAdapterError("scope_refused");
  }
  checkGrant(grant, request, { platform: "facebook", operation: own ? "account.read_own_media" : "account.discover_public", scope: m.scope });

  const ctx = runContext(request, deps);
  return guarded(request, { platform: "facebook" }, ctx.counter, async (): Promise<MonitorPage> => {
    const observe = request.mode === "observe";
    const cursor = request.mode === "discover" ? request.cursor : null;
    const result = await readOnce(grant, own
      ? { pageId: m.externalAccountId, limit: LIST_PAGE_SIZE, cursor }
      : { page: m.externalAccountId, limit: LIST_PAGE_SIZE }, ctx);
    const due = new Set(request.dueExternalIds);
    const assembled = assemblePage({
      platform: "facebook", result, allowedFields: grant.allowedFields,
      formatOf: post => classifyFacebookFormat(post.canonicalUrl),
      keepIds: observe ? due : undefined,
      expectedFields: own ? OWN_EXPECTED : PUBLIC_EXPECTED,
    });
    const publishedMs = publishedMsOf(result.posts);
    const head = observe || request.cursor === null;
    // A public Page read has no paging in the connector: assume older posts exist, so only the timestamp rule applies.
    const hasMore = own ? result.nextCursor !== null : true;
    const removed = head && due.size ? removedByCoverage({ request, returnedIds: assembled.returnedIds, publishedMs, hasMore }) : [];
    return {
      posts: assembled.posts,
      observations: assembled.observations,
      removedExternalIds: removed,
      hiddenCount: assembled.hiddenCount,
      missingCount: assembled.missingCount,
      droppedFields: result.droppedFields,
      nextCursor: own ? cursorOut(request, result.nextCursor, publishedMs) : (observe ? request.cursor : null),
      calls: ctx.counter.count(),
    };
  });
};
