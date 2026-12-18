/**
 * Studio Trends phase 3: TikTok monitor adapter (Display API, the authorizing user's own videos only).
 *
 * Rival monitoring is blocked: TikTok offers no approved route for unattended metrics of another account. This adapter refuses
 * a rival monitor before any grant check or request; rival links stay manual contenders.
 * Discover pages `video/list` by cursor (20 per page). Observe asks `video/query` for the due ids (at most 20); an id that
 * comes back absent is reported removed. `sponsored` is `true` or `false` only when the provider returns its own
 * `brand_content_toggle` marker and the grant allows it; otherwise `null`.
 */
import { MonitorAdapterError } from "../errors";
import { classifyTikTokFormat } from "../classify";
import { OBSERVE_BATCH_SIZE } from "../budget";
import type { MonitorAdapter, MonitorPage } from "../types";
import { assemblePage, checkGrant, checkRequest, cursorOut, emptyPage, guarded, publishedMsOf, readOnce, runContext } from "./shared";

const OWN_EXPECTED = ["create_time", "share_url"] as const;
const TIKTOK_ID = /^\d{1,30}$/;

export const tiktokAdapter: MonitorAdapter = async (grant, request, deps) => {
  checkRequest(request, "tiktok");
  const m = request.monitor;
  if (m.scope !== "own_account" || m.accountType !== "tiktok_user") throw new MonitorAdapterError("scope_refused");
  if (deps.insightsGrant !== undefined) throw new MonitorAdapterError("grant_mismatch");
  checkGrant(grant, request, { platform: "tiktok", operation: "account.read_own_media", scope: "own_account" });

  const observe = request.mode === "observe";
  // The query endpoint reads at most 20 ids per call. More due ids wait for the next run.
  const ids = observe ? request.dueExternalIds.filter(id => TIKTOK_ID.test(id)).slice(0, OBSERVE_BATCH_SIZE.tiktok) : [];
  if (observe && ids.length === 0) return emptyPage(request, 0);

  const ctx = runContext(request, deps);
  return guarded(request, { platform: "tiktok" }, ctx.counter, async (): Promise<MonitorPage> => {
    const result = await readOnce(grant, observe ? { videoIds: ids } : { cursor: request.cursor, limit: 20 }, ctx);
    const assembled = assemblePage({
      platform: "tiktok", result, allowedFields: grant.allowedFields, formatOf: () => classifyTikTokFormat(),
      keepIds: observe ? new Set(ids) : undefined, expectedFields: OWN_EXPECTED,
    });
    const publishedMs = publishedMsOf(result.posts);
    // An id the query endpoint does not return is gone (deleted, private or no longer the user's).
    const removed = observe ? ids.filter(id => !assembled.returnedIds.has(id)) : [];
    return {
      posts: assembled.posts,
      observations: assembled.observations,
      removedExternalIds: removed,
      hiddenCount: assembled.hiddenCount,
      missingCount: assembled.missingCount,
      droppedFields: result.droppedFields,
      nextCursor: cursorOut(request, result.nextCursor, publishedMs),
      calls: ctx.counter.count(),
    };
  });
};
