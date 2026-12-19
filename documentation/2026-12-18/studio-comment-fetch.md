# Studio comment fetch investigation

## Production before the fix

- A signed-in Substo browser sent `POST /api/studio/library/source-details` with `mode: comments` on both sources. Each POST returned HTTP 200 and `queued`. Subsequent GET requests returned HTTP 200. The first source already had five rows. The second had zero.
- PostgreSQL recorded `studio.source_details` jobs. The earlier job for YouTube `9Wwi9zzH5kA` had one attempt and failed with `source_details_save_failed`. Its result retained four comments and one reply. The Caddy journal records HTTP 502 on `/api/studio/device/source_details_batch` at 13:13:37 UTC after the upstream connection reset. The Mac recorded the failure at 13:13:38 UTC. The collector stopped at the rejected write. It had no final collection result.
- The paired device sent a fresh heartbeat as `studio-companion-107` with `sourceCommentsVersion: 1` and `sourceDetailsReady: true`. Both new jobs had zero attempts while the heartbeat and Mac log reported memory pressure. The page gave the same generic wait message during this resource hold.
- After the resource gate cleared, the Mac completed the first retry at 13:20:23 UTC. The read endpoint returned 17 comments and 11 replies. The browser displayed those counts. The existing read query retained the earlier five rows across jobs. A read-only probe under `estio_app` also ran the revised query and returned the assigned device’s resource hold for the second source.
- YouTube's desktop page displayed 62 comments for the first video. Its sort menu offered **Newest**. The old collector only recognized **Newest first**. A separate headless run against the same video returned 32 rows, including 14 replies, and incorrectly marked the read as complete. It used the default sort and a top-level continuation was still present when Chrome was inspected.

## Checks

The focused tests cover a proxy reset, replay of the same batch, a permanent rejection, an offline or resource-blocked Mac, the new sort label, wrapped comment pagination and partial results. The persistence schema and record-scoped YouTube ID uniqueness are unchanged. Production release and post-release counts belong to the release smoke check.

## Release smoke and follow-up

Release `a10645ee` served from green with Companion 108. The two signed-in fetches for the first video returned `unavailable` and left all 28 saved IDs intact. The second video's first fetch failed to read the page. Its repeat first waited for Mac resources, then failed at the companion's hourly request limit. Both records retained their previous counts.

A read-only call to the Mac's installed yt-dlp returned 62 unique IDs for `9Wwi9zzH5kA`, including 21 replies. It returned 95 unique IDs for `14dHmsTnBpk`, including 28 replies. Both calls used a bounded comment request with no media download. The second video’s older number in Studio was 57.

Companion 109 uses the bounded extractor when Chrome returns an incomplete or unavailable result. The extractor shares the existing YouTube request limit. Replaying both captures through the new companion handler and device parser with a local test writer kept totals at 62 and 95 on the repeat. Every reply had a saved parent. The PostgreSQL fixture verified the existing record-scoped insert and persisted the reported YouTube count. The reports contain aggregate counts only. Raw captures were stored in temporary directories during the check.

Verification includes 94 focused tests and the disposable PostgreSQL 17 suite. The follow-up live save and duplicate smoke still need the new release and companion version.

## Companion 111 follow-up

Comments-only fetches now start with bounded yt-dlp. A complete extraction skips Chrome. An incomplete extraction saves its rows before Chrome tries to fill the gap. Both operations share one hourly slot and retain the shared cooldown. An empty failure leaves earlier rows available and shows an error.

The installed yt-dlp reports the number of extracted rows in JSON. Companion reads the separate YouTube estimate from the extractor's progress output. A matching estimate, stable IDs and a clean extraction establish completion. Chrome checks reply continuations and uses an exact visible count when available.

A local read of `9Wwi9zzH5kA` returned a YouTube estimate of 65 and 65 distinct IDs, including 21 replies. The repeat fixture added overlapping IDs, a new comment and a new reply. A further repeat inserted zero rows. The PostgreSQL 17 fixture kept five saved rows while advancing the reported count from five to seven. A fresh render of the Source Details panel showed separate YouTube, saved and current fetch totals. The signed-in production smoke remains part of release acceptance.
