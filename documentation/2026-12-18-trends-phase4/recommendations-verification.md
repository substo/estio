# Studio Trends recommendations verification

The shared Phase 4 branch was based on `bf7e0360`. The fixtures used PostgreSQL 17.10 on a disposable private Unix socket. The runners set `LC_ALL=C`, `DATABASE_URL` and `DIRECT_URL`. The database suite checked the socket marker and the real `estio_app` role before seeding data.

| Check | Result |
| --- | --- |
| `bash scripts/test-studio-trends-monitor.sh` | Monitoring SQL assertions, six concurrency scenarios and 24 database service tests passed. The service-only rerun also passed all 24 after the final cursor and Rising checks. |
| `bash scripts/test-studio-trends-monitor-migration.sh` | The additive preferences and feedback migration applied with the app and legacy roles absent. Each of its four public entry points had an owner-only function ACL in that cluster. |
| Focused scorer, pattern, selection, inbox, request handler and Studio route context tests | 71 passed. |
| Targeted strict TypeScript check | Passed for the three new API routes, the ranking and pattern runtime entry points, and the new fixtures. |
| `git diff --check` | Passed. |

The Estio and Substo fixtures exercised the same ranking path through current direct membership, provider permission, observations and hydrated inbox records. The service reproduced 24,000 views against a 6,000 age-matched median. It checked higher relevance, separate metric and scope groups, the eight proven and two exploration limits, creator and creative caps, and deterministic ties. Filtering considered all 533 fixture IDs across bounded candidate batches. The evidence regression read 20,017 observations without a page cap.

Cursor checks covered pagination, the fixed visit cutoff, channel scope and fallback after a permission loss. The fixtures also removed visibility during hydration, expired observations and checked Latest for dismissed and imported records. They exercised independent ranking and pattern switches, optional pattern and preference failures, channel Best recent and Latest, team and personal rules, confirmed suggestions, and the team aliases used by pattern evaluation.

Feedback tests covered simultaneous duplicate requests, stale review and feedback versions, reused keys, actor and realm scope, impersonation, origin and private database privileges. Receipt replay did not add events. The before and after counts verified no change to sources, jobs, observations, seen state or review events from reads or feedback. The existing dismiss decision kept its own reason.

See [API contract](recommendations-api.md) for routes, switches, cursors and explanation expiry. Current providers do not supply a confirmed per-post market or linked cross-account creator identity. Provider approval, pilot recommendation quality and browser presentation remain outside these fixtures. No production service or provider was contacted. The changes remain local and uncommitted.
