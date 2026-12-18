# Studio comment fetch investigation

## Production before the fix

- A signed-in Substo browser sent `POST /api/studio/library/source-details` with `mode: comments` on both sources. Each POST returned HTTP 200 and `queued`. Subsequent GET requests returned HTTP 200. The first source already had five rows. The second had zero.
- PostgreSQL recorded `studio.source_details` jobs. The earlier job for YouTube `9Wwi9zzH5kA` had one attempt and failed with `source_details_save_failed`. Its result retained four comments and one reply. The Caddy journal records HTTP 502 on `/api/studio/device/source_details_batch` at 13:13:37 UTC after the upstream connection reset. The Mac recorded the failure at 13:13:38 UTC. The collector stopped at the rejected write. It had no final collection result.
- The paired device sent a fresh heartbeat as `studio-companion-107` with `sourceCommentsVersion: 1` and `sourceDetailsReady: true`. Both new jobs had zero attempts while the heartbeat and Mac log reported memory pressure. The page gave the same generic wait message during this resource hold.
- After the resource gate cleared, the Mac completed the first retry at 13:20:23 UTC. The read endpoint returned 17 comments and 11 replies. The browser displayed those counts. The existing read query retained the earlier five rows across jobs. A read-only probe under `estio_app` also ran the revised query and returned the assigned device’s resource hold for the second source.
- YouTube's desktop page displayed 62 comments for the first video. Its sort menu offered **Newest**. The old collector only recognized **Newest first**. A separate headless run against the same video returned 32 rows, including 14 replies, and incorrectly marked the read as complete. It used the default sort and a top-level continuation was still present when Chrome was inspected.

## Checks

The focused tests cover a proxy reset, replay of the same batch, a permanent rejection, an offline or resource-blocked Mac, the new sort label, wrapped comment pagination and partial results. The persistence schema and record-scoped YouTube ID uniqueness are unchanged. Production release and post-release counts belong to the release smoke check.
