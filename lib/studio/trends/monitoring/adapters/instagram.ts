/**
 * Studio Trends phase 3: Instagram monitor adapter (professional accounts, Facebook Login path).
 *
 * - Own account (`account.read_own_media`): the connected account's media, newest first, 25 per page.
 * - Rival professional account (`account.discover_public`): Business Discovery, 25 per page, `media.after(cursor)` paging.
 * - Owner-only Insights (`account.read_own_insights`) only through their own grant (`deps.insightsGrant`), only for an own
 *   account, at most `INSIGHTS_MEDIA_PER_RUN` media per run, stored under `insights_*` metric names and the
 *   `instagram.insights.<metric>.v1` definitions. A rival monitor refuses an insights grant; rival data never carries insights.
 * - Formats from `media_product_type` and `media_type` (REELS, STORY, CAROUSEL_ALBUM, IMAGE). Likes stand alone: plays and
 *   reach are not exposed for another account, so no plays metric exists for a rival. A hidden like count is `hidden`, never 0.
 * - Discover reads the cursor's page. Observe re-reads the newest page and keeps only the due ids; an id missing from a page
 *   that covers it is reported removed.
 */
import { instagramFormatFromFields, insightsMetricName } from "../classify";
import { INSIGHTS_MEDIA_PER_RUN } from "../budget";
import { MonitorAdapterError } from "../errors";
import type { MonitorAdapter, MonitorObservation, MonitorPage } from "../types";
import {
  LIST_PAGE_SIZE, NUMERIC_ID, assemblePage, checkGrant, checkRequest, cursorOut, guarded, publishedMsOf, readOnce, removedByCoverage, runContext, withPrecision,
} from "./shared";

const USERNAME = /^[A-Za-z0-9._]{1,30}$/;
const OWN_EXPECTED = ["permalink", "timestamp", "media_type", "media_product_type"] as const;
const RIVAL_EXPECTED = OWN_EXPECTED.map(name => `media.${name}`);

export const instagramAdapter: MonitorAdapter = async (grant, request, deps) => {
  checkRequest(request, "instagram");
  const m = request.monitor;
  // A personal account has no API coverage; refused before any grant or network work.
  if (m.accountType !== "instagram_professional") throw new MonitorAdapterError("scope_refused");
  const own = m.scope === "own_account";
  // Insights are owner-only: a rival monitor can never hold an insights grant.
  if (deps.insightsGrant !== undefined && !own) throw new MonitorAdapterError("scope_refused");
  checkGrant(grant, request, { platform: "instagram", operation: own ? "account.read_own_media" : "account.discover_public", scope: m.scope });
  if (deps.insightsGrant !== undefined) checkGrant(deps.insightsGrant, request, { platform: "instagram", operation: "account.read_own_insights", scope: "own_account" });

  // Identity: own = the connected account's user id (the monitor id, or the connection's account when the monitor names a username).
  let igUserId: string;
  let username: string | undefined;
  if (own) {
    const named = NUMERIC_ID.test(m.externalAccountId) ? m.externalAccountId : undefined;
    if (named && deps.callerAccountId && deps.callerAccountId !== named) throw new MonitorAdapterError("grant_mismatch");
    const id = named ?? deps.callerAccountId;
    if (!id || !NUMERIC_ID.test(id)) throw new MonitorAdapterError("missing_input");
    igUserId = id;
  } else {
    if (!deps.callerAccountId || !NUMERIC_ID.test(deps.callerAccountId) || !USERNAME.test(m.externalAccountId)) throw new MonitorAdapterError("missing_input");
    igUserId = deps.callerAccountId;
    username = m.externalAccountId;
  }

  const ctx = runContext(request, deps);
  return guarded(request, { platform: "instagram" }, ctx.counter, async (): Promise<MonitorPage> => {
    // Observe always reads the newest page; only discover continues from the saved cursor.
    const cursor = request.mode === "discover" ? request.cursor : null;
    const result = await readOnce(grant, own
      ? { igUserId, limit: LIST_PAGE_SIZE, cursor }
      : { igUserId, username, limit: LIST_PAGE_SIZE, cursor }, ctx);
    const due = new Set(request.dueExternalIds);
    const observe = request.mode === "observe";
    const assembled = assemblePage({
      platform: "instagram", result, allowedFields: grant.allowedFields,
      formatOf: post => instagramFormatFromFields(post.fields),
      keepIds: observe ? due : undefined,
      expectedFields: own ? OWN_EXPECTED : RIVAL_EXPECTED,
    });
    const publishedMs = publishedMsOf(result.posts);
    const head = observe || request.cursor === null;
    const removed = head && due.size ? removedByCoverage({ request, returnedIds: assembled.returnedIds, publishedMs, hasMore: result.nextCursor !== null }) : [];
    const dropped = new Set(result.droppedFields);
    const observations: MonitorObservation[] = [...assembled.observations];
    let hidden = assembled.hiddenCount;

    if (deps.insightsGrant !== undefined && assembled.posts.length) {
      // Owner-only Insights: a separate grant, separate metric names, and a failure here never costs the public page.
      const ids = assembled.posts.map(p => p.externalId as string).slice(0, Math.min(INSIGHTS_MEDIA_PER_RUN, Math.max(0, m.reservedCalls - 1)));
      try {
        const insights = await readOnce(deps.insightsGrant, { mediaIds: ids }, ctx);
        for (const o of insights.observations) {
          const typed = withPrecision({ ...o, metric: insightsMetricName(o.metric) }, "instagram");
          observations.push(typed);
          if (o.state === "hidden") hidden += 1;
        }
        for (const name of insights.droppedFields) dropped.add(name);
      } catch {
        dropped.add("insights");
      }
    }

    return {
      posts: assembled.posts,
      observations,
      removedExternalIds: removed,
      hiddenCount: hidden,
      missingCount: assembled.missingCount,
      droppedFields: [...dropped].sort(),
      nextCursor: cursorOut(request, result.nextCursor, publishedMs),
      calls: ctx.counter.count(),
    };
  });
};

