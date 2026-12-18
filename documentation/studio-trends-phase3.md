# Studio Trends · Phase 3: monitor selected channels and record observations

18 December 2026 · Estio and Substo · Plan: [studio-trends-plan.md](studio-trends-plan.md) · Delivery: [studio-trends-delivery.md](studio-trends-delivery.md) phase 3 · Prerequisites: [phase 1](studio-trends-phase1.md) (`b218534c`) and [phase 2](studio-trends-phase2.md) (`46a65265`).

This page is the build contract for phase 3. It becomes the phase record when the release report is added at the end. Every sub-agent reads it fully before writing code.

## Scope in one paragraph

A Location admin selects watched channels (existing `studio_records` of kind `channel`, matched by validated platform identity) and explicitly starts a **monitor** for each. A monitor binds a consent version, a connection (the admin's own or one its owner shared with this Location), permitted fields, route (`api_hosted` only), cadence, call budget and topic/language/market preferences. The existing 5-minute `studio-schedules` cron claims due monitors through an indexed, fenced SQL claim and enqueues bounded `studio.trends_monitor` jobs on the existing hosted worker. The worker re-authorizes at dispatch, before each provider call and at commit, reads one bounded page through the phase 1 connector, and commits the page, its cursor, new contenders and observations in one SQL transaction. Observations store actual observation time, the post's actual age, metric definition, precision, provenance, evidence id, grant version and delete-by date. A retention sweep deletes expired data on every tick, even when monitoring is paused or Trends is off. Nothing in phase 3 creates a Library source, a `studio_jobs` row of any other kind, a transcription, a summary or any AI call. No production capability is `verified`, so in production every monitor shows its actual blocked coverage and cannot start until a provider approval is probed and recorded (phase 1 procedure). Tests use injected fixture registers and fixture grants only.

## Non-goals

No scores, lift, pace, ranking, top picks or patterns (phase 4). No browser or device routes, media access or processing (phase 5). No change to existing YouTube discovery schedules, Knowledge watches, Library automation or phase 2 import semantics. No new cron entry, `setInterval`, long-poll or constant polling. No production bypass, test-only env flag that grants capabilities, or "fixture mode" in runtime code.

## Hard rules (every task)

1. **Default deny.** Only `defaultTrendsAuthority()` / `createTrendsAuthority()` issue grants. Production uses the default `CAPABILITY_REGISTER`. This phase verifies no provider entry. Tests inject a fixture register through `createTrendsAuthority({ register })` or the equivalent dependency. A missing provider approval, missing app config (client id/secret) or missing env key is a disabled capability with an actionable reason, never a working connection.
2. **Three checks.** `authorize(stage:"dispatch")` when claiming/enqueueing, `authorize(stage:"pre_external")` immediately before each provider call, `recheck(grant, …)` immediately before the commit RPC. The commit SQL also fences membership, monitor status, consent version, connection version and share state. Grants are never serialized into payloads; job payloads hold only ids.
3. **No legacy side effects.** Trends code never calls `studio_save_youtube_bookmark`, `studio_finish_youtube_discovery`, `enqueueDiscoveredVideos`, `studio_attach_youtube_knowledge_intake`, `importStudioLibrary`, `studio_save_record`, transcription, summary, Knowledge or any AI provider. Tests count `studio_records` and non-Trends `studio_jobs` rows before and after every action and require no change.
4. **Portable SQL.** Additive migrations in schema `studio`, `BEGIN/COMMIT`, `SET search_path=''` on functions, `REVOKE ALL … FROM PUBLIC`, legacy roles (`anon`, `authenticated`, `service_role`) granted/revoked only where they exist (copy the phase 2 `DO` loop), PostgreSQL 15+. Composite tenant keys `(location_id, …)` on every child table.
5. **Local only.** Tests use a disposable PostgreSQL 17 cluster on a private Unix socket under `mktemp -d`, `LC_ALL=C LANG=C`, `initdb --no-locale`, a unique port, and explicit local `DATABASE_URL` and `DIRECT_URL` for any Prisma/TS step. Never read `.env`, `.env.local`, `.env.prod` or any shared database. No network calls (fetchers are injected fakes). Before heavy work run `python3 scripts/local-heavy-work.py status` and follow the canonical local-heavy-work rules (one heavy job at a time, `NODE_OPTIONS=--max-old-space-size=8192` for typecheck).
6. **Do not disturb** Knowledge behavior, existing schedules, Library, phase 1/2 tests and other worktrees. Do not touch files owned by another task unless this contract says so.
7. **Commit locally** on the current branch when your task passes its tests (`git add` only your files; message ends with the attribution line given in your brief). Do not push, deploy, call the ship skill, or contact the keeper.

## Data model (logical)

Two additive migrations, in this order:

### A. `20261219296000_studio_trends_connections` (task T1)

| Table | Purpose |
| --- | --- |
| `studio.platform_trends_connections` | One row per `(app, clerk_user_id, provider)` where provider is `meta` (serves `instagram` and `facebook`) or `tiktok`. Columns: `version uuid` (new on every connect/reconnect/permission change), `client_id`, `granted_scopes text[]`, `product_access text[]` (from app config, never from the client), `account_type` per platform as discovered (`instagram_professional`, `facebook_page`, `tiktok_user`), `external_accounts jsonb` (ids and display names of the user's Pages/IG professional accounts/TikTok open_id; no tokens), `access_cipher jsonb`, `refresh_cipher jsonb null` (both `encryptStudioSecret` ciphertexts with a context bound to app, user, provider and purpose), `expires_at`, `status` (`active`/`needs_reconnect`/`revoked`), `connected_at`, `updated_at`. |
| `studio.platform_trends_oauth_states` | Short-lived OAuth state rows (hashes only), same begin/consume/commit pattern as the YouTube profile flow. |
| `studio.studio_trends_connection_shares` | Owner-controlled sharing of one connection with one Location: `location_id` → Location, `app`, `connection_id text` (the phase 1 id format), `platform`, `owner_clerk_user_id`, `connection_version`, `shared_at`, `revoked_at`, `version bigint`. Unique active share per `(location_id, connection_id)`. Works for the existing YouTube profile connection too (`google_youtube:<app>:<user>`). |

Connection ids: `google_youtube:<app>:<user>` (existing), `meta_instagram:<app>:<user>`, `meta_facebook:<app>:<user>`, `tiktok:<app>:<user>`. Both Meta ids map to the same `meta` row.

SQL commands (owner only, actor from session): begin/consume/commit OAuth state, `platform_trends_clear_connection` (deletes ciphertext, sets `revoked`, revokes every share, and marks monitors that use it `paused` with reason `connection_revoked` once T2's table exists: T2 adds that hook), `studio_trends_share_connection(p_location_id, p_app, p_user, p_connection_id, p_share boolean)` (owner must be a same-realm member of the Location; unsharing revokes; never lets a non-owner share). Reads for the authority: share lookup by `(location_id, connection_id)` that also requires the owner to still be an active same-realm member.

### B. `20261219297000_studio_trends_monitoring` (task T2)

| Table | Purpose |
| --- | --- |
| `studio_trends_monitors` | `location_id`, `id uuid`, `app`, `channel_record_id uuid` → `studio_records(location_id,id)` (kind `channel`), `platform`, `account_type`, `scope` (`own_account`/`rival_public`), `external_account_id` (validated platform identity: YouTube channel id `UC…`, Instagram username or IG user id, Facebook Page id, TikTok open_id), `connection_id text null`, `route` (`api_hosted`), `status` (`draft`/`active`/`paused`/`revoked`), `status_reason`, `consent_version bigint`, `fields text[]`, `languages text[]`, `markets text[]`, `topics text[]`, `cadence_minutes int` (60–1440), `daily_call_budget int`, `next_run_at`, `idle_streak int`, `backoff_until`, `last_success_at`, `last_error_code`, `last_error_at`, `started_by`, `version bigint`, timestamps. Unique active monitor per `(location_id, platform, scope, external_account_id)`. Index `(status, next_run_at)` where status='active' for due work. |
| `studio_trends_monitor_consents` | Append-only consent versions: `(location_id, monitor_id, version)` PK, `granted_by`, `granted_at`, `connection_id`, `connection_version`, `evidence_ids text[]`, `fields`, `operations`, `route`, `daily_call_budget`, `revoked_at`, `revoked_by`. Starting or changing fields/route/budget/connection creates a new version; watching a channel never creates one. |
| `studio_trends_monitor_runs` | One bounded unit of work: `location_id`, `id`, `monitor_id`, `job_id` → `studio_jobs`, `mode` (`discover`/`observe`), `cursor_in`, `cursor_out`, `status` (`queued`/`running`/`committed`/`failed`/`cancelled`), `consent_version`, `connection_version`, `calls_used`, `posts_seen`, `observations_written`, `error_code`, timestamps. At most one queued/running run per monitor (partial unique index). |
| `studio_trends_monitor_cursors` | `(location_id, monitor_id)` PK, `cursor`, `version bigint`, `updated_at`. Only the commit function changes it, together with the page. |
| `studio_trends_budget_usage` | Calls per day: `(location_id, day, budget_key)` where key is `monitor:<id>`, `connection:<id>`, `location:<provider>`; `units int`. Provider caps live in TS constants and are passed to the claim function. |
| `studio_trends_observations` | `location_id`, `id`, `contender_id` (composite FK), `monitor_id`, `run_id`, `metric`, `definition`, `precision` (`exact`/`rounded`/`abbreviated`/`unknown`), `state` (`observed`/`hidden`/`unavailable`), `value numeric null` (null unless observed), `observed_at`, `published_at`, `age_seconds bigint` (actual), `checkpoint_hours int null` (the planned checkpoint this sample satisfies within ±15%, else null), `is_backfill boolean` (first sight of a post older than its first checkpoint tolerance), `provenance` (`scheduled_monitor`), `evidence_id`, `connection_version`, `consent_version`, `delete_by timestamptz not null`. Unique `(location_id, run_id, contender_id, metric)` (retry dedupe). Indexes for the phase 4 query: `(location_id, contender_id, metric, observed_at)`, `(location_id, monitor_id, observed_at)`, `(delete_by)`. |
| `studio_trends_observation_plan` | Planned checks: `(location_id, contender_id, checkpoint_hours)` PK, `monitor_id`, `due_at`, `status` (`planned`/`done`/`missed`/`skipped_budget`), `observation_run_id`. Checkpoints 1, 3, 6, 12, 24, 48, 72, 168 h for every post with a publication time, ordinary or not. Past checkpoints outside tolerance at first sight are not planned (no reconstruction). |
| `studio_trends_youtube_subscriptions` | WebSub leases per `(location_id, monitor_id)`: `topic_url`, `callback_token_hash`, `secret_cipher`, `lease_expires_at`, `status`. |
| `studio_trends_notifications` | Received YouTube notifications: `(location_id, monitor_id, video_id, published_or_updated)` unique for dedupe, `received_at`, `processed_at`. A notification only marks the monitor due soon; it never writes contenders or observations itself. |

Contender changes (additive, same migration): widen `studio_trends_contenders.provenance` to allow `scheduled_monitor`; add `author_external_id`, `published_at`, `display_fields jsonb`, `display_delete_by timestamptz null`, `deleted_at_provider timestamptz null`, `visibility` (`visible`/`hidden`/`removed`); widen `studio_trends_origins.origin` to allow `monitor` with `monitor_id` and nullable `request_key` (a monitor origin is keyed by `(location_id, contender_id, monitor_id)`). Add Location-level preference columns to `studio_trends_settings` (`languages`, `markets`, `topics` text[]) as defaults for new monitors.

### SQL commands (T2)

All take `p_location_id, p_app, p_user` and fence membership like phase 2 (`studio_trends_require_member`). Admin-only: create/update draft, start (new consent version; requires Trends enabled, an active connection share or own connection when required; the TS service has already authorized `monitor.schedule` with stage `dispatch`), pause, resume (same consent if nothing changed), revoke (records revocation, cancels queued runs, clears cursor, stops WebSub), refresh (sets `next_run_at = now()` unless budget or backoff forbids). Member read: list monitors with coverage fields and `last_success_at`.

Worker functions (service role, fenced by job lease like `studio_begin_youtube_discovery`):
- `studio_trends_claim_due_monitors(p_now, p_limit, p_caps jsonb)`: indexed due query, `FOR UPDATE SKIP LOCKED`, skips monitors in backoff or over any budget (`skipped_budget` with next day), inserts a run and a `studio.trends_monitor` job through the existing enqueue function, advances `next_run_at` (idle backoff: cadence × 2^min(idle_streak,4), capped at 24 h), returns `{location_id, monitor_id, run_id, job_id, started_by, connection_id}` for the TS dispatch check. A monitor whose earliest planned check is due becomes due as well (mode `observe`).
- `studio_trends_begin_run(p_location, p_run, p_job, p_worker, p_lease)`: verifies lease, monitor active, consent and connection version unchanged; returns the run input (monitor fields, cursor, due checks ≤ 50).
- `studio_trends_commit_page(p_location, p_run, p_job, p_worker, p_lease, p_expected_cursor_version, p_next_cursor, p_posts jsonb, p_observations jsonb, p_calls int, p_meta jsonb)`: one transaction. Re-fences lease, membership of `started_by` (admin), monitor status, consent version, connection version and share. Upserts contenders by `(location, platform, link_kind 'post', external_id)` and adds a `monitor` origin; never touches review state, imported sources or user-entered topic/language/market. Inserts observations idempotently (unique key), computes `age_seconds` and `checkpoint_hours`, plans checkpoints for newly seen posts, marks satisfied plan rows `done`, records `visibility`/`deleted_at_provider` for removed or hidden posts (deletion is not a count of zero), advances the cursor only if `p_expected_cursor_version` matches (a stale retry returns `{outcome:'already_committed'}` without writes), adds budget units, sets `last_success_at`, resets `idle_streak` when new posts arrived. Raises distinct SQLSTATEs for lease lost, authority lost, consent changed and budget exhausted.
- `studio_trends_fail_run(…, p_code, p_retryable, p_retry_after)`: records error, sets `backoff_until` for rate limits, pauses the monitor with a reason for permanent authority/connection errors.
- `studio_trends_record_youtube_notification(p_token_hash, p_video_id, p_updated)`: dedupes, marks the monitor due within 1 minute (respecting budget/backoff). Duplicate notifications are no-ops.
- `studio_trends_purge_expired(p_now, p_limit)`: runs regardless of monitor status or opt-in. Deletes observations past `delete_by`; clears `display_fields` past `display_delete_by`; marks missed plan rows; deletes monitor-only contenders that are past retention, have no manual origin and whose review state is `new` or `dismissed` (cascade removes their seen/aliases); never deletes shortlisted or imported contenders, review history, Library sources or user notes (those keep the canonical URL the team chose). Returns counts.
- **Phase 4 query contract:** `studio_trends_observation_series(p_location_id, p_app, p_user, p_filters jsonb, p_as_of timestamptz)` returns only non-expired observations with `observed_at <= p_as_of` (no look-ahead), with platform, format, channel, metric, definition, precision, state, value, observed_at, published_at, age_seconds, checkpoint_hours, is_backfill, evidence_id. Members may read. Documented in the release report.

## TypeScript layout and file ownership

| Task | Owns |
| --- | --- |
| **T1 Connections** | Migration A and its SQL tests; `lib/studio/trends/connections/**` (config, Meta and TikTok OAuth, encrypted store, share service); `app/(main)/account/connections/meta-trends/**`, `app/(main)/account/connections/tiktok-trends/**`; edits to `app/(main)/account/connections/page.tsx` (and its components) for the two new cards and per-Location sharing; `app/api/studio/trends/connections/**` (share/unshare, list shareable for the active Location); `lib/studio/trends/connection-sources.ts`, `lib/studio/trends/authority.ts` (load a connection owned by another user only through an active share for this Location whose owner is still a member); `scripts/test-studio-trends-connections.sh`; their tests. |
| **T2 Monitoring SQL** | Migration B; `studio/tests/trends-monitor-fixture.sql`, `trends-monitor-assertions.sql`, `trends-monitor-concurrency.sh`; `scripts/test-studio-trends-monitor.sh` (all Studio migrations in order, both new migrations, assertions, concurrency, then any `lib/studio/trends/monitoring/*.db.test.ts`), `scripts/test-studio-trends-monitor-migration.sh` (atomic apply, second apply rejected, with and without legacy roles). Optional: a real KW010 erasure guard check through the real erasure command with `studio_trends_import_link`. |
| **T3 Adapters and planner** | `lib/studio/trends/monitoring/{types,planner,budget,classify,adapters/instagram,adapters/facebook,adapters/tiktok,adapters/youtube,adapters/index}.ts` and tests. Pure TS over the phase 1 `runTrendsConnector` and platform clients (they may extend `platforms/*.ts` and `connectors.ts` additively with tests). |
| **T4 Worker and dispatch** | `lib/studio/trends/monitoring/{worker,dispatch,retention-sweep,websub,credentials}.ts`, `app/api/webhooks/youtube-trends/route.ts`, registration in `scripts/studio-worker.ts` and `studioJobKindLabels`, the dispatch and retention calls in `app/api/cron/studio-schedules/route.ts`, `lib/studio/trends/monitoring/*.db.test.ts` (run by T2's script). |
| **T5 Monitor service, API and UI** | `lib/studio/trends/monitor-service.ts`, `lib/studio/trends/monitors.ts` (server-only), `app/api/studio/trends/monitors/**`, monitor UI in the Watched channels view and Trends coverage strip, a Trends section on `/studio/schedules`, `studio/tests/trends-monitor-browser.test.ts`, `studio/tests/trends-monitor-static.test.ts`. |
| **Lead** | Integration, full regression run, this document's release report. |

### Adapter page contract (T3 produces, T4 consumes)

```ts
interface MonitorPageRequest { monitor: MonitorRunInput; mode: "discover" | "observe"; cursor: string | null; dueExternalIds: string[]; now: Date }
interface MonitorPage {
  posts: Array<TrendsPost & { linkKind: "post"; sponsored: boolean | null; visibility: "visible" | "hidden" | "removed" }>;
  observations: Array<TrendsObservation & { precision: "exact" | "rounded" | "abbreviated" | "unknown" }>;
  removedExternalIds: string[];   // asked for but not returned / reported deleted
  hiddenCount: number;            // metrics the provider hides (recorded as hidden, never zero)
  missingCount: number;           // requested fields absent from the response
  droppedFields: string[];
  nextCursor: string | null;
  calls: number;                  // provider calls used for budget accounting
}
type MonitorAdapter = (grant: CapabilityGrant, request: MonitorPageRequest, deps: TrendsConnectorDeps) => Promise<MonitorPage>;
```

Platform rules: **Instagram** — Business Discovery for rival professional accounts, own media for own accounts, classify `REELS`/`VIDEO`/`IMAGE`/`CAROUSEL_ALBUM` using `media_product_type`; likes stand alone when plays are unavailable; owned Insights isolated behind their own grant and never mixed into rival data. **TikTok** — Display API own videos only (rival polling is blocked: preserve rival links as manual contenders); separate sponsored/branded posts when the provider marks them, otherwise `sponsored: null`. **Facebook** — managed Page posts and Reels with Page grants; public Pages only with Page Public Content Access; insights behind a separate grant; exclude profiles, groups and feeds; handle deleted posts and visibility changes. **YouTube** — uploads playlist or channel search via official API key or the owner's OAuth, `videos.list` in batches of ≤ 50 for statistics; `short` only from verified `/shorts/` signal, never from duration; reconcile WebSub notifications with scheduled reads.

Provider errors map to: `rate_limited` (retry after provider instruction, backoff), `transient` (retry with backoff), `auth` (pause with `connection_needs_reconnect`), `permission` (pause with deny reason), `not_found` (record removal), `invalid` (fail run, no retry).

## Release gate (from the delivery plan)

Each enabled connector passes its own tests. Expose actual per-account coverage. Show last successful observation when interrupted. Check Trends, channel management and `/studio/schedules`. Provide per-connector stop controls while retaining mandated expiry jobs.

## T1 as built: connections and sharing

Migration `20261219296000_studio_trends_connections` (additive, PostgreSQL 15+, portable legacy-role loops). Tables: `studio.platform_trends_connections` (PK `(app, clerk_user_id, provider)`, `provider` is `meta` or `tiktok`), `studio.platform_trends_oauth_states`, `studio.studio_trends_connection_shares` (PK `(location_id, id)`, one active share per `(location_id, connection_id)`). Added to the contract's columns: `provider_user_id`, `refresh_expires_at` (the TikTok grant end), `revoked_at`, and `account_types text[]` (one entry per platform the row serves: `instagram_professional`, `facebook_page`, `tiktok_user`). A revoked row keeps no ciphertext, scope or account.

SQL commands (all `SECURITY DEFINER`, `search_path=''`, execute only for `service_role` where it exists; they take the advisory key `platform-youtube:<app>:<user>` that YouTube connect and profile deletion already use):

| Function | Use |
| --- | --- |
| `platform_trends_oauth(p_action, p_app, p_user, p_provider, p_session_hash, p_state_hash, p_client_id, p_access_cipher, p_refresh_cipher, p_scopes, p_product_access, p_account_types, p_external_accounts, p_provider_user_id, p_expires_at, p_refresh_expires_at) → boolean` | `begin` / `consume` / `commit`. One pending state per user and provider, hashes only, session bound, 10 minutes, consumed once. `commit` validates ciphertext shape, stores the row with a new `version` uuid and deletes the state. |
| `platform_trends_clear_connection(p_app, p_user, p_provider) → jsonb {cleared, sharesRevoked}` | Revokes: deletes ciphertext, scopes and accounts, `status='revoked'`, new version, revokes every share of the provider's connection ids, calls the revoke hook. Idempotent. Also run by a trigger when a profile deletion is recorded. |
| `platform_trends_store_refreshed(p_app, p_user, p_provider, p_expected_version, p_access_cipher, p_refresh_cipher, p_expires_at, p_refresh_expires_at) → boolean`, `platform_trends_mark_needs_reconnect(p_app, p_user, p_provider, p_expected_version) → boolean` | Token upkeep by the worker. Keep the version; refuse a stale version. |
| `studio_trends_share_connection(p_location_id, p_app, p_user, p_connection_id, p_share) → jsonb {shared, changed, connectionVersion, version}` | Owner only (the id must name the caller and app; else `42501 connection_not_owned`). Sharing needs the owner to be a same-realm member of the Location (`studio_trends_require_member`) and a live connection (`55000 connection_not_active`). Sharing again after a reconnect binds the share to the new version. Unsharing needs no membership. |
| `studio_trends_connection_shared_locations(p_app, p_connection_id, p_connection_version) → text[]` | The authority's only share lookup: active share, same connection version, owner still an active same-realm member of that Location, owner profile not deleted. |
| `studio_trends_connections_revoked(p_app, p_location_id, p_connection_ids text[])` | **Hook for T2.** A no-op here, called whenever access is removed (`p_location_id` NULL = every Location). T2 replaces it with `CREATE OR REPLACE` (same signature) to pause monitors with reason `connection_revoked`. |

Removing the YouTube profile connection (`platform_clear_youtube_connection`, disconnect and profile deletion) fires an `AFTER DELETE` trigger that revokes its shares and calls the hook. YouTube discovery code is unchanged.

Environment (server only; nothing comes from the client). `<APP>` is `ESTIO` or `SUBSTO`:
`STUDIO_TRENDS_META_<APP>_APP_ID`, `_APP_SECRET`, optional `_PRODUCT_ACCESS`, `_SCOPES` (subset of the allowlist in `connections/config.ts`), `_APPROVAL=approved`; `STUDIO_TRENDS_META_GRAPH_VERSION`. `STUDIO_TRENDS_TIKTOK_<APP>_CLIENT_KEY`, `_CLIENT_SECRET`, optional `_PRODUCT_ACCESS` (for example `display_api`), `_APPROVAL=approved`. `STUDIO_SECRETS_KEY` must also be set. Missing id, secret or key is "not configured": no connect form, and a stored row reads as `needs_reconnect`.

Connection ids: `meta_instagram:<app>:<user>`, `meta_facebook:<app>:<user>` (both the one `meta` row; each loads only when the row holds that platform's account type), `tiktok:<app>:<user>`, and the existing `google_youtube:<app>:<user>`. `connectionOwnerFromId` parses all four; `trendsConnectionId(platform, app, user)` builds them.

Behavior to rely on:
- Tokens are stored only as `encryptStudioSecret` ciphertext with context `platform:trends:<provider>:<app>:<user>:<access|refresh|oauth>`. No reader of connection state selects a cipher column except `credentials.ts`.
- The authority loads a connection owned by another user only when its `sharedLocationIds` (from the SQL lookup above) names the request's Location; otherwise it is `connection_missing` (existence is not revealed). A reconnect gives a new version, so grants fail at `recheck` with `connection_version_changed`, and the owner's old share stops matching until they share again (the account page shows "share again").
- Grant end: `expiresAt` is the refresh-token end for TikTok and the long-lived token end for Meta. Product access comes from the configuration, never from the stored row or the client.
- OAuth: Origin check, consent form, sealed state cookie bound to session, user, app, provider and origin, state consumed once in SQL, no tokens or codes in logs, redirects or SQL arguments in clear. Neither Meta's server flow nor TikTok's web flow uses PKCE (TikTok documents it for desktop and mobile only).
- **Worker reader for T4:** `readTrendsCredential({ db, fetcher?, now?, env? }, { app, ownerUserId, platform, expectedVersion })` in `lib/studio/trends/connections/credentials.ts` returns `{ accessToken, version, expiresAt, grantedScopes, refreshed }` or throws `TrendsCredentialError` with `needs_reconnect` (final; the row is marked), `not_configured`, `version_changed` or `unavailable` (transient). It refreshes TikTok when the access token is expired and extends a Meta token that ends within 7 days, storing the new ciphertext under the same version. Pass the grant's `connectionVersion` as `expectedVersion`.
- API: `GET /api/studio/trends/connections` lists the connections the active Location may use (own plus shared, no secrets, no versions, owner display names that are never emails); `POST /api/studio/trends/connections/share` body `{ connectionId, share }`, owner only. Account page: `/account/connections/{meta-trends,tiktok-trends}/{start,callback,remove}`, and `/account/connections/trends-sharing` (form POST) for per-Location sharing of Locations the user belongs to.

Tests and results (2026-12-18, disposable PostgreSQL 17.10, `LC_ALL=C LANG=C`, `initdb --no-locale`):
- `bash scripts/test-studio-trends-connections.sh`: atomic apply, second apply rejected, SQL assertions (`studio/tests/trends-connections-assertions.sql`), and `lib/studio/trends/connections/connections.db.test.ts` (4 tests) on a cluster with the legacy roles and again on one without them. Passed.
- `npx tsx --test lib/studio/trends/*.test.ts lib/studio/trends/connections/*.test.ts`: 283 pass, 0 fail, 17 skipped (the two DB test files without a disposable URL).
- `bash scripts/test-studio-trends-inbox.sh` (phase 2 regression): passed (13 service tests).
- Two phase 2 test files were adjusted because a later migration now exists: `scripts/test-studio-trends-migration.sh` applies only migrations before its own and no longer requires its migration to be the last, and the "service_role commands" assertion in `studio/tests/trends-inbox-assertions.sql` leaves out the two phase 3 commands. T2 must do the same for its own functions.

## T2 as built: monitoring migration and SQL commands

Migration `20261219297000_studio_trends_monitoring` (additive, one `BEGIN … COMMIT`, PostgreSQL 15+, legacy-role grants only where `service_role` exists). All functions are `SECURITY DEFINER`, `search_path=''`, closed to `PUBLIC`. Every command re-reads membership: `studio_trends_require_member` (admin or member), same realm, no platform-admin shortcut. Lock order everywhere is membership (share) → monitor → run → job.

### Tables and columns added beyond the contract

- `studio_trends_monitors`: `failure_streak`, `budget_hold_until` (set to the next UTC midnight when a budget skips the monitor), `created_by`, `started_by` (the admin whose authority every run uses).
- `studio_trends_monitor_runs`: `budget_day`, `budget_keys jsonb` (the keys and caps reserved), `reserved_units`, `meta`, `connection_id`, `connection_version`. Partial unique indexes: one `queued`/`running` run per monitor, one run per job.
- `studio_trends_observation_plan.window_end` (`due_at + 15 % of the checkpoint`), `studio_trends_youtube_subscriptions.unsubscribed_at`, `studio_trends_contenders.monitor_delete_by`, `studio_trends_origins.monitor_id` (unique with the contender).
- The job is `studio.trends_monitor`, `route` NULL, payload `{"runId","monitorId"}` only, idempotency key `trends-monitor:<run_id>`, `max_attempts 3`, `created_by` = the starting admin. It is never AI-routed. `studio_claim_jobs` has no kind filter, so no allowlist change was needed; the kind is dispatched in TypeScript.

### Error codes

| SQLSTATE | Messages |
| --- | --- |
| `42501` | `not_member`, `admin_required` (membership), `authority_lost` (the starter is no longer an admin), `monitor_not_active`, `run_not_active`, `connection_unavailable`, `share_revoked` |
| `40001` | `lease_lost` (worker, token, expiry, job or kind mismatch), `version_conflict` (`DETAIL` is JSON `{status|enabled, version}`) |
| `TR001` | `consent_changed` (consent version or connection id differs from the run), `connection_version_changed` |
| `TR002` | `budget_exhausted` (commit would pass a cap; the whole commit rolls back) |
| `55000` | `trends_disabled`, `monitor_active`, `monitor_revoked`, `monitor_not_paused`, `consent_required`, `start_again`, `channel_not_found`, and the connection reasons `connection_unavailable`, `connection_version_changed`, `share_revoked` on start and resume |
| `22023` | malformed input (`invalid_monitor`, `invalid_start`, `invalid_claim`, `invalid_fence`, `invalid_page`, `invalid_post`, `invalid_observation`, `invalid_failure`, `invalid_notification`, `invalid_subscription`, `invalid_purge`, `invalid_filters`, `invalid_dispatch`, `invalid_preferences`, `identity_immutable`) |
| `23505` | `monitor_exists` (`DETAIL` `{monitorId,status}` of the live monitor for the same platform, scope and account) |
| `P0002` | `monitor_not_found`, `run_missing` |

### Commands (all `service_role`, all `RETURNS jsonb` unless noted)

Admin commands take `(p_location_id, p_app, p_user, …)`; member reads need only membership. Trends must be on for everything except pause, revoke, list and the worker purge.

| Function | Result |
| --- | --- |
| `studio_trends_set_preferences(p_location_id, p_app, p_user, p_languages text[], p_markets text[], p_topics text[], p_expected_version bigint)` | `{enabled, version, languages, markets, topics}`; `40001` on a stale version |
| `studio_trends_monitor_save(…, p_monitor_id uuid, p_expected_version bigint, p_channel_record_id uuid, p_platform, p_account_type, p_scope, p_external_account_id, p_connection_id, p_fields text[], p_languages text[], p_markets text[], p_topics text[], p_cadence_minutes int, p_daily_call_budget int)` | `{monitorId, status, version, consentVersion}`. NULL id creates a draft (arrays default to the Location preferences, cadence 60, budget 100). Identity is fixed once consent exists. Account types: `instagram_professional`, `facebook_page`, `tiktok_user`, `youtube_channel`; cadence 60–1440, budget 1–10000 |
| `studio_trends_monitor_start(…, p_monitor_id, p_expected_version, p_connection_version uuid, p_evidence_ids text[], p_operations text[])` | `{monitorId, status, version, consentVersion, changed, nextRunAt}`. Writes a new consent version bound to the connection version; the version must be NULL exactly when the monitor has no connection. Already active: `changed false` |
| `studio_trends_monitor_pause(…, p_monitor_id, p_expected_version)` | `{monitorId, status, version, changed}`. Cancels queued runs and their queued jobs (refunding reservations); a running run keeps going and is stopped by its next fence |
| `studio_trends_monitor_resume(…)` | as start; only with the same consent (fields, route, budget, connection and connection version unchanged) and the starter still an admin, else `start_again` or `consent_required` |
| `studio_trends_monitor_revoke(…)` | `{monitorId, status, version, changed, runsCancelled}`. Revokes the consent, cancels queued and running runs, clears the cursor (version +1), marks the WebSub subscription `revoked`, clears the schedule. The same account can be monitored again afterwards |
| `studio_trends_monitor_refresh(…, p_monitor_id)` | `{monitorId, outcome: running|backoff|budget|scheduled, until|nextRunAt}` |
| `studio_trends_monitor_list(…, p_monitor_id uuid default null)` | array of monitors with `status`, `statusReason`, `consentVersion`, fields, cadence, budget, `callsToday`, `nextRunAt`, `backoffUntil`, `lastSuccessAt`, `lastErrorCode`, `idleStreak`, `connectionOwnedByCaller`, `connectionId` (admins only), `trendsEnabled`, and `coverage {postsTracked, observations, lastObservedAt, checksPlanned, checksDone, checksMissed, checksSkippedBudget, nextCheckAt}` |
| `studio_trends_claim_due_monitors(p_now timestamptz, p_limit int 1–100, p_caps jsonb)` | `{claimed:[{location_id, monitor_id, run_id, job_id, started_by, connection_id, connection_version, mode, platform, account_type, scope, app}], skipped_budget, paused, reaped_runs}` |
| `studio_trends_dispatch_denied(p_location_id, p_run_id, p_reason, p_pause boolean)` | `{cancelled}`. TypeScript's dispatch check denied a claimed run: cancels it and its queued job, optionally pauses the monitor with the reason (`^[a-z][a-z0-9_]{0,63}$`) |
| `studio_trends_begin_run(p_location, p_run, p_job, p_worker, p_lease)` | `{outcome:'ready', runId, monitorId, mode, app, platform, accountType, scope, externalAccountId, connectionId, connectionVersion, route, fields, languages, markets, topics, cadenceMinutes, dailyCallBudget, consentVersion, startedBy, evidenceIds, operations, cursor, cursorVersion, reservedCalls, dueChecks:[{externalId, checkpointHours, dueAt, contenderId}]}` (≤ 50 due checks) or `{outcome:'already_committed'}` |
| `studio_trends_commit_page(p_location, p_run, p_job, p_worker, p_lease, p_expected_cursor_version bigint, p_next_cursor text, p_posts jsonb, p_observations jsonb, p_calls int, p_meta jsonb)` | `{outcome:'committed', postsNew, postsUpdated, postsConflicting, removed, observationsWritten, observationsSkipped, checksPlanned, checksDone, cursorVersion, nextRunAt}`; or `{outcome:'already_committed'}` (run already committed) or `{outcome:'already_committed', reason:'stale_cursor'}` (cursor version moved): neither writes anything |
| `studio_trends_fail_run(p_location, p_run, p_job, p_worker, p_lease, p_code, p_retryable boolean, p_retry_after_seconds int, p_calls int default 0, p_pause_reason text default null)` | `{outcome:'failed', paused, pauseReason, backoffUntil}`, `{outcome:'already_committed'}` or `{outcome:'already_closed'}`. Needs the lease only: a worker can always report a failure |
| `studio_trends_record_youtube_notification(p_token_hash text, p_video_id text, p_updated timestamptz)` | `{outcome: accepted|duplicate|unknown_subscription|inactive, dueAt?}` |
| `studio_trends_youtube_subscription_save(p_location_id, p_monitor_id, p_topic_url, p_callback_token_hash, p_secret_cipher jsonb, p_lease_expires_at, p_status 'pending'\|'active') → boolean`, `…_lookup(p_token_hash) → jsonb|null`, `…_subscriptions_due(p_now, p_within_seconds 0–604800, p_limit 1–200) → jsonb [{locationId, monitorId, externalAccountId, action: subscribe|renew|unsubscribe}]`, `…_subscription_mark(p_location_id, p_monitor_id, p_status, p_lease_expires_at, p_unsubscribed boolean) → boolean` | Subscription upkeep for T4 (the contract lists them under the notification command). The secret is stored only as ciphertext |
| `studio_trends_purge_expired(p_now timestamptz, p_limit int 1–5000)` | `{planMissed, observationsDeleted, displayCleared, contendersDeleted, notificationsDeleted, usageDeleted, runsDeleted}` |
| `studio_trends_observation_series(p_location_id, p_app, p_user, p_filters jsonb, p_as_of timestamptz)` | `TABLE` (phase 4 contract below) |

The T1 hook `studio_trends_connections_revoked(p_app, p_location_id, p_connection_ids)` is replaced with `CREATE OR REPLACE`: it cancels queued and running runs of every monitor that used a revoked connection id (all Locations when `p_location_id` is NULL) and pauses active ones with reason `connection_revoked`. A share removal pauses every monitor of that Location on that connection id, the owner's own included.

### Budget model and the claim caps

`p_caps` is `{"callsPerRun": 1..50 (default 1), "connectionDaily": int, "locationDaily": {"google": int, "meta": int, "tiktok": int}}`. **A missing cap is a zero cap**: with no `connectionDaily` a connection-bound monitor is skipped; with no `locationDaily.<provider>` any monitor of that provider is skipped. Providers: `google` (YouTube), `meta` (Instagram, Facebook), `tiktok`.

A claim reserves `callsPerRun` units on up to three keys of the UTC day: `connection:<id>` (summed across all Locations, serialized by `pg_try_advisory_xact_lock`), `location:<provider>` and `monitor:<id>` (cap `daily_call_budget`). A claim that does not fit sets `budget_hold_until` and `next_run_at` to the next UTC midnight, counts `skipped_budget`, and marks due plan rows `skipped_budget` only when their window ends before that midnight. `commit_page` settles `p_calls` against the reservation and raises `TR002` when it would pass a cap; `fail_run` settles without enforcing (a provider call already happened); a cancelled queued run is refunded in full. Idle backoff: `next_run_at = now + least(24 h, cadence × 2^min(idle_streak, 4))`; a discover claim moves it at once, the commit sets the final value (immediate when the page returns a next cursor). Failure backoff: `rate_limited` waits `retry_after` (default 900 s, 60 s to 24 h); another retryable failure waits `retry_after` or 5 min × 2^failure_streak (6 h cap); `auth` pauses with `connection_needs_reconnect`, `permission` with `permission_denied` (or `p_pause_reason`).

### Posts and observations (page JSON)

Post: `externalId`, `canonicalUrl` (https), `format` (`reel|short|long_video|live|image|carousel|text|story|unknown`), `author`, `authorExternalId`, `publishedAt`, `visibility` (`visible|hidden|removed`), `displayFields` (object, cleared at `deleteBy`), `deleteBy` (≤ 400 days), `evidenceId`. Observation: `externalId`, `metric` (`^[a-z][a-z0-9_]{0,39}$`), `value` (number only with state `observed`, else NULL: hidden and unavailable are never zero), `state` (`observed|hidden|unavailable`), `precision`, `definition`, `observedAt` (between run creation − 5 min and now + 1 min), `deleteBy`, `evidenceId`. `p_meta.removedExternalIds` (≤ 200) marks removals for posts this monitor tracks. Observations for posts the monitor does not track are skipped (`observationsSkipped`). Age is `observedAt − publishedAt`; `checkpoint_hours` is the one of 1, 3, 6, 12, 24, 48, 72, 168 whose ±15 % window contains the age; `is_backfill` is true for the first observation of a post older than 1.15 h. Plan rows are created at first sight only for checkpoints whose window has not closed. A correction is a new observation (unique per run, contender and metric). A post matched by id, canonical URL or alias keeps its review state, topic, language, market and imported source; a link pasted without a post id learns its id; a different post on a known URL counts in `postsConflicting`.

### Purge

Runs whatever the monitor status and whether Trends is on. Deletes observations past `delete_by`; clears display fields; marks plan rows missed after `window_end`; deletes monitor-only contenders (provenance `scheduled_monitor`, no paste or share origin, review state `new` or `dismissed`, past `monitor_delete_by`, no live observation) with their review rows and aliases; deletes notifications older than 14 days, usage rows older than 8 days and finished runs older than 90 days. Shortlisted, imported and manually added contenders and all Library records are never touched.

### Phase 4 series contract

`studio_trends_observation_series(p_location_id, p_app, p_user, p_filters jsonb, p_as_of timestamptz)`: members may read; Trends must be on (`55000`). Returns only observations with `observed_at <= p_as_of` (no look-ahead), `delete_by > now()` and an unrevoked consent version, ordered by `contender_id, metric, observed_at, observation_id`. Columns: `observation_id bigint, contender_id uuid, monitor_id uuid, platform, format, channel` (the monitor's account id)`, author, metric, definition, "precision", state, value numeric, observed_at, published_at, age_seconds bigint, checkpoint_hours int, is_backfill boolean, evidence_id`. Filters (all optional): `platform`, `format`, `channel`, `metric`, `monitorId`, `contenderId`, `checkpointHours`, `backfill`, `since`, `until` (on `observed_at`), `limit` (1–20000, default 5000). Anything else malformed is `22023 invalid_filters`.

### KW010 (real Knowledge v2 erasure) result

Checked with the real `studio_request_knowledge_erasure` on a Library source created by `studio_trends_import_link` (the recovery journal position is marked in the same transaction, as `knowledge-erasure-client-assertions.sql` does). Result: the guard fences the erased Library record **id**, not the URL. After erasure the record is gone, the contender keeps its `imported` review row with `source_record_id` NULL, `studio_save_record` with the erased id fails with `KW010`, and a new `studio_trends_import_link` of the same link creates a new source with a new id (`reused false`). Monitoring jobs carry no Knowledge ids, so the job guard never matches them. This is recorded in section 20 of the assertions; no code was changed. Product decision for the owner: whether an erased link should be refused on re-import.

### Tests (2026-12-18, disposable PostgreSQL 17.10, `LC_ALL=C LANG=C`, `initdb --no-locale`, private sockets)

- `bash scripts/test-studio-trends-monitor.sh` (port 55491): every Studio migration in order through 297000, `studio/tests/trends-monitor-fixture.sql`, `studio/tests/trends-monitor-assertions.sql` (denial matrix of 12 principals × 9 commands, consent versions, lifecycle, claim, budgets, backoff, every fence with its SQLSTATE, commit, observe mode, notifications, hook, retention, series, privileges, KW010) and `studio/tests/trends-monitor-concurrency.sh` (6 scenarios: overlapping claimers, six commit/revoke races, same page from two workers, 40-notification storm, four purge/commit races). Then any `lib/studio/trends/monitoring/*.db.test.ts` against a copy of the database (none exists yet: skipped with a message). Passed.
- `bash scripts/test-studio-trends-monitor-migration.sh` (ports 55492, 55493): forced failure before `COMMIT` leaves nothing (8 → 17 tables only on the real apply), second apply rejected, and a cluster without `anon`, `authenticated` and `service_role` restored from a no-owner, no-privileges dump, the migration applied and the full assertions run on it. Passed.
- `bash scripts/test-studio-trends-connections.sh` and `bash scripts/test-studio-trends-inbox.sh` (with `scripts/test-studio-trends-migration.sh`): passed. The only earlier-test change in T2: the "service_role commands" assertion in `studio/tests/trends-inbox-assertions.sql` also excludes the monitoring commands.
- Test tooling note: `psql` treats a function named `begin` as the start of a `BEGIN ATOMIC` body and swallows the rest of the file into one transaction, so the assertions helper is `mt.begin_run`.

Contract deviations: (1) extra columns and the four WebSub subscription helpers above; (2) `fail_run` has the extra `p_calls` and `p_pause_reason` arguments; (3) `claim_due_monitors` also returns `mode`, `platform`, `account_type`, `scope`, `app`; (4) a share removal pauses every monitor of that Location on the connection, not only those started by another admin. A bug found by the tests and fixed in the migration: a retryable failure without `retry_after` backed off one second instead of 5 minutes × 2^failures.

## T3 as built: adapters, planner, budget

Pure TypeScript under `lib/studio/trends/monitoring/`. No database, no network, no environment read, no flag that grants anything. Every adapter calls only the phase 1 `runTrendsConnector` with a `pre_external` grant the real policy issued; the connector's own `assertGrant` (issued by the policy, frozen, `pre_external`, `api_hosted`) runs before any request.

### Files

| File | Purpose |
| --- | --- |
| `types.ts` | `MonitorRunInput` (mirror of the `ready` begin_run JSON) with `parseMonitorRunInput`; `MonitorPageRequest`, `MonitorPage`, `MonitorAdapter`, `MonitorAdapterDeps`; `toCommitArgs(page, ctx)` (the page-dependent arguments of `studio_trends_commit_page`: `p_expected_cursor_version`, `p_next_cursor`, `p_posts`, `p_observations`, `p_calls`, `p_meta`); `validateCommitArgs` / `assertValidCommitArgs` (mirrors every SQL check and rejects unknown keys); `MonitorPayloadError` (problem paths only) |
| `planner.ts` | checkpoints, age, backfill, due and missed checks, priority, `selectDueIds` |
| `budget.ts` | call costs per adapter, claim caps (`buildClaimCaps`), observe batch sizes |
| `classify.ts` | formats, visibility, sponsorship, versioned metric definitions and precision |
| `errors.ts` | `classifyMonitorError`, `failRunArgs`, `MonitorRunError`, `MonitorAdapterError`, `PAUSE_REASONS` |
| `adapters/{instagram,facebook,tiktok,youtube}.ts`, `adapters/index.ts` | the four adapters, `MONITOR_ADAPTERS`, `adapterFor`, `grantRequirements`, `grantFieldsFor`, `mergeNotifiedVideoIds` |
| `adapters/shared.ts` | counting fetcher, grant and request checks, page assembly, coverage rule, horizon (extra file) |
| `test-support.ts` | test-only: fixture register, fixture authority, grant issuing through the real policy, invented provider payloads (extra file, imported by tests only) |

Additive edits to phase 1 files (all phase 1 tests stay green): `http/read-only-fetch.ts` (`TrendsFetchError.retryAfterSeconds` from the `Retry-After` header, new `parseRetryAfter`); `platforms/instagram.ts` (`businessDiscovery(..., after?)`); `platforms/tiktok.ts` (`queryVideos(ids ≤ 20)`); `platforms/youtube.ts` (`playlistVideos`, `uploadsPlaylistId`, `isYoutubeChannelId`); `connectors.ts` (input `channelId` for YouTube public discovery, `videoIds` for YouTube own reads and TikTok, Instagram discovery cursor in and out, Instagram `STORY`, Facebook `is_hidden` / `is_published` and TikTok `brand_content_toggle` carried only when the grant names them).

### Adapter contract and what the worker (T4) must do

`MonitorAdapter(grant, request, deps)` returns one bounded `MonitorPage`; `calls` is counted at the fetcher (exact, failed requests included). Any failure is thrown as `MonitorRunError` carrying a `MonitorFailure` (no provider text); the worker passes `failRunArgs(error.failure)` to `studio_trends_fail_run` and adds location, run, job, worker and lease. A success goes through `toCommitArgs(page, { platform, grant, now: request.now, expectedCursorVersion: monitor.cursorVersion })` and then `studio_trends_commit_page`. `grantRequirements(monitor)` lists the grants to issue (stage `pre_external`, provenance `scheduled_monitor`, route `api_hosted`) and the credential (`token` or `apiKey`); it throws `scope_refused` for a monitor no adapter serves (TikTok rival, Facebook or Instagram personal profile).

`request.dueExternalIds` comes from `selectDueIds(monitor.dueChecks, now, dueSelectionFor(platform))`. `deps` adds optional `callerAccountId` (Instagram rival, and own when the monitor names a username: the connected professional account's user id from the connection's stored accounts), `metadataGrant` (YouTube public: the `post.read_public_metadata` grant; `grant` is then `post.read_public_metrics`), `insightsGrant` (Instagram own only).

| Platform and scope | Grant(s) | Discover | Observe |
| --- | --- | --- | --- |
| Instagram own | `account.read_own_media` (+ optional `account.read_own_insights` for at most 3 media) | `media` page of 25 with `after` | newest page, only due ids kept |
| Instagram rival professional | `account.discover_public` | Business Discovery, `media.after(cursor).limit(25)` | newest page, only due ids kept |
| Facebook own Page | `account.read_own_media` | Page token + `posts` page of 25 | newest page, only due ids kept |
| Facebook rival Page | `account.discover_public` (needs `page_public_content_access`) | public Page posts, no metrics, no paging | same, posts and removal only |
| TikTok own | `account.read_own_media` | `video/list`, 20 per page | `video/query` for ≤ 20 due ids |
| TikTok rival | none | refused (`scope_refused`) before any grant check or request | refused |
| YouTube own | `account.read_own_media` (OAuth) | uploads playlist (`channels` + `playlistItems` + `videos`) | `videos` by id |
| YouTube public | `post.read_public_metrics` + `post.read_public_metadata` (app API key) | `playlistItems` of `UU…` + `videos` for metadata + `videos` for counts | `videos` for counts (≤ 50 ids), metadata only for notified new ids |

Behavior that applies to all adapters:
- **Cursor.** Discover returns the provider cursor, or `null` at the end of the list or when the page's oldest post is older than 30 days (`DISCOVERY_HORIZON_DAYS`). Observe returns the saved `request.cursor` unchanged, because `commit_page` stores whatever `p_next_cursor` is. Observe never pages.
- **Hidden and missing.** A count the provider leaves out is `hidden` with value `null`; a metric a provider did not return (insights) is `unavailable`. Neither is ever 0, and a real provider 0 stays 0. `hiddenCount` counts hidden observations; `missingCount` counts expected allowed fields that did not arrive and posts left out for having no id or no https URL.
- **Removed.** YouTube and TikTok: a requested id the provider does not return. Instagram and Facebook (no read by id for another account): a due id absent from the newest page only when the page covers it (the list ended, or the post is newer than the page's oldest post, derived from `dueAt − checkpoint`). An id older than the page is left planned.
- **Visibility.** Facebook `is_hidden: true` or `is_published: false` is `hidden` (only when the grant names the field). Other platforms report `visible` or `removed` (through `removedExternalIds`).
- **Formats** from provider statements only: Instagram `REELS` → reel, `STORY` → story, `CAROUSEL_ALBUM` → carousel, `IMAGE` in the `FEED` → image, a feed `VIDEO` stays `unknown`; Facebook `/reel/` or `/reels/` in the permalink → reel, `/photo(s)` → image; YouTube `short` only when `request.shortsVideoIds` holds the id, `live` when `liveBroadcastContent` is `live`, never from duration; TikTok `unknown`.
- **Sponsored** is `true` or `false` only for a TikTok `brand_content_toggle` the grant allows; `null` everywhere else.
- **YouTube notifications.** `mergeNotifiedVideoIds(request, ids)` returns a new request with `notifiedVideoIds` (invalid, duplicate and already-due ids dropped; at most 25 in discover, and due plus notified ≤ 50 in observe). A notified id the playlist page does not hold is read in the same run; one the provider does not return is reported removed. A notification never writes anything by itself.
- **Insights isolation.** The insights grant is checked as `account.read_own_insights` on an own-account monitor; a rival monitor refuses one before any request. Insights are stored as `insights_<metric>` with `instagram.insights.<metric>.v1` and their own evidence id, so they cannot collide with `likes` and `comments` in one run. An insights failure keeps the public page and adds `insights` to `droppedFields`. Facebook insights are refused (the connector has no Facebook insights read).

### Metric definitions (versioned, one provider each)

| Provider | Metric: definition | Precision |
| --- | --- | --- |
| Instagram | `likes`: `instagram.like_count.v1`; `comments`: `instagram.comments_count.v1`; own insights `insights_views`, `insights_reach`, `insights_saved`, `insights_likes`, `insights_comments`, `insights_shares`, `insights_total_interactions`: `instagram.insights.<metric>.v1` | exact |
| Facebook | `shares`: `facebook.shares.v1`; `reactions`: `facebook.reactions_total.v1`; `comments`: `facebook.comments_total.v1` | exact |
| TikTok | `views`: `tiktok.view_count.v1`; `likes`: `tiktok.like_count.v1`; `comments`: `tiktok.comment_count.v1`; `shares`: `tiktok.share_count.v1` | exact |
| YouTube | `views`: `youtube.viewCount.v1`; `likes`: `youtube.likeCount.v1`; `comments`: `youtube.commentCount.v1` | exact |

`withPrecision` throws `invalid_page` for a definition of another provider, and `validateCommitArgs` rejects a page that mixes providers. An unknown definition would be stored `unknown`, never `exact`. A change in what a provider counts needs a new `.v2` string in `METRIC_DEFINITIONS`.

### Error mapping (what `studio_trends_fail_run` receives)

| Source | `p_code` | `p_retryable` | `p_retry_after_seconds` | `p_pause_reason` |
| --- | --- | --- | --- | --- |
| rate limit (HTTP 429, Meta 4/17/32/613, TikTok `rate_limit_exceeded`, YouTube `quotaExceeded` and `rateLimitExceeded`) | `rate_limited` | yes | provider `Retry-After`, else Meta 3600, TikTok 60, YouTube quota until next Pacific midnight (else 60); clamped 60..86400 | none |
| provider 5xx or network failure (`unavailable`), unusable body on 5xx | `transient` | yes | `Retry-After` if sent, else SQL decides | none |
| `auth_invalid` (Meta 190, TikTok `access_token_invalid`, HTTP 401) | `auth` | no | none | `connection_needs_reconnect`; `credential_invalid` for a rejected YouTube API key |
| `permission_denied` (Meta 10 and 200..299, TikTok scope codes, HTTP 403, YouTube `forbidden`) | `permission` | no | none | `permission_denied` |
| `not_found` (Meta 100/33, TikTok `resource_not_found`, HTTP 404) | `not_found` | no | none | none |
| 200 with an unusable body, `blocked_request`, a 4xx the provider refused (for example HTTP 400) | `invalid` | no | none | none |
| `TrendsConnectorError` `missing_credential` | `auth` | no | none | `credential_missing` |
| `TrendsConnectorError` `grant_invalid`, `unsupported_operation`, `invalid_input`; `MonitorAdapterError` `grant_mismatch`, `missing_input`, `invalid_page`; any other throw | `invalid` | no | none | none |
| `MonitorAdapterError` `scope_refused` (TikTok rival, Facebook profile or group, Instagram personal, insights for a rival) | `permission` | no | none | `scope_not_permitted` |

`p_calls` is the count of requests sent before the failure. Messages are fixed strings; no provider text, URL, token or id is kept.

### Budget (`budget.ts`)

One request is one unit. Every YouTube request this phase makes costs 1 quota unit (`search.list` is never used). Worst-case calls per run: Instagram 1 (+3 with insights), Facebook own 2 and rival 1, TikTok 1, YouTube own 3 (discover) or 1 (observe), YouTube public 4 (discover, with a notified id the page lacks) or 2 (observe). `MAX_CALLS_PER_RUN = 4` is the claim's `callsPerRun` (the claim takes one number; unused reservation is refunded at commit).

| Constant | Value | Meaning |
| --- | --- | --- |
| `DEFAULT_CONNECTION_DAILY_CAP` | 1000 | calls per connection per UTC day, all Locations |
| `DEFAULT_LOCATION_DAILY_CAPS` | google 2000, meta 2000, tiktok 1000 | calls per Location and provider per UTC day |
| `DEFAULT_MONITOR_DAILY_BUDGET` | 100 | SQL default of `daily_call_budget` |
| `OBSERVE_BATCH_SIZE` | youtube 50, tiktok 20, instagram 50, facebook 50 | ids one observe call can read |

`buildClaimCaps()` returns exactly `{ callsPerRun, connectionDaily, locationDaily: { google, meta, tiktok } }`. `buildClaimCaps({ locationDaily: { meta: false } })` leaves a provider out, which SQL reads as a zero cap: the per-connector stop control. The defaults are Studio's own conservative numbers, not the providers' limits.

Ownership: SQL owns reservation, the three daily keys, settlement, refunds, idle backoff (`cadence × 2^min(idle_streak,4)`), failure backoff and the budget hold to the next UTC midnight. TypeScript owns only the numbers passed as `p_caps` and the cost of one adapter run. No idle or backoff logic is duplicated in TypeScript.

### Planner (`planner.ts`)

Checkpoints 1, 3, 6, 12, 24, 48, 72, 168 h. Age = `floor(observedAt − publishedAt)` in seconds (null when unknown or negative). Checkpoint = the one whose `[0.85 h, 1.15 h]` holds the age, both ends included (integer arithmetic, same as SQL). Backfill = first observation of a post older than 4140 s. A check is due from `publishedAt + h` to `+ 1.15 h`, missed after. At first sight only checkpoints with `now <= window end` are planned. Priority for a limited run: common checkpoints before any extra sample (phase 3 plans only common ones), then the window that closes soonest, then the smaller checkpoint, then the id. `selectDueIds` returns at most `min(maxIds, batchSize × maxCalls, 50)` distinct ids plus the deferred ids and the missed checks. `planner.test.ts` uses the boundary cases of the T2 assertions (6 h old post `21600|6|true`, 30 minute old post `1800|null|false`, 65 minute observation `3900 → 1 h`, 200 minute post planned from 3 h, `3:missed` an hour later) and the window ends.

### Tests (2026-12-18, no database, no network)

- `npx tsx --test lib/studio/trends/*.test.ts lib/studio/trends/monitoring/*.test.ts lib/studio/trends/monitoring/adapters/*.test.ts lib/studio/trends/connections/*.test.ts lib/studio/trends/probes/*.test.ts`: 393 tests, 376 pass, 0 fail, 17 skipped (the DB test files without a disposable URL). T3 adds 92 tests: planner 10, errors 8, budget 7, classify 6, types 8, Instagram 15, Facebook 9, TikTok 6, YouTube 13, grants 10.
- The tests inject `FIXTURE_REGISTER` (the real register with every API entry `verified`, a fixture review date, the two provider-marker fields the real register lacks, and own-account `monitor.schedule` entries) through `createTrendsAuthority({ register })` and issue real grants through the policy. A test asserts that with the production register all 144 combinations of platform, account type, scope, read or monitor operation and stage are denied, and that no monitoring source file reads the environment or has a fixture switch.
- Strict typecheck (`NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck`, after `local-heavy-work.py status`): 236 errors, the same unrelated count as before; none in a file T3 touched.

### Deviations, deferred and notes for the lead

- **Register (not changed).** The production register has no own-account `monitor.schedule` entry for any platform, so an own-account scheduled read is denied with `monitor_not_permitted` even after the read operation is verified. Before an own monitor can ever run, the register owner must add `monitor.schedule` entries for `instagram_professional`, `facebook_page`, `tiktok_user` and `youtube_channel` own scope (as `documented_unverified`) and probe them. The tests add them to the fixture register only.
- **Deviations from the contract.** `MonitorPageRequest` has two optional fields (`shortsVideoIds`, `notifiedVideoIds`); the adapter `deps` has three optional fields (`callerAccountId`, `metadataGrant`, `insightsGrant`). `http/read-only-fetch.ts` (not on the T3 list) got the additive `Retry-After` support, because the contract asks for it and the header was not exposed. Two extra files (`adapters/shared.ts`, `test-support.ts`).
- **Deferred.** Facebook Reels edge (`/video_reels`) and Facebook public-Page metrics (the connector reads no counts for a public Page; a rival Facebook monitor records posts, visibility and removals only); Facebook insights; YouTube `short` detection beyond the caller's `/shorts/` signal; TikTok sponsored flag until a probe shows the provider field and the register lists it (`brand_content_toggle` is a placeholder name used by the fixtures); YouTube OAuth for public reads (the public path uses the app's API key).
- **SQL notes (no change made).** (1) `commit_page` sets `display_fields = NULL` for a post sent without `displayFields`, so an observe page must not send such a post; the adapters send no post in YouTube observe runs and a full post elsewhere. (2) An observe run stores `p_next_cursor` and bumps the cursor version, so observe adapters return the saved cursor. (3) `not_found` on a whole target (a deleted channel) is recorded without backoff or pause, so the monitor retries at every cadence; `studio_trends_dispatch_denied(..., p_pause := true)` is the only way to pause it with a reason. (4) The claim takes one `callsPerRun` for every provider, so a monitor with `daily_call_budget` below 4 can never be claimed. (5) No cap protects the YouTube project quota shared by all Locations (only per Location and per connection); `quotaExceeded` backs the monitor off until the next Pacific midnight.

## T4 as built · dispatcher, hosted worker and WebSub

This section supersedes the earlier budget, provenance, subscription and worker details where they differ.

The existing `studio-schedules` cron runs Trends retention on each authorized tick. It then claims at most 25 due monitors and checks each grant as the admin who started the monitor. A permanent denial cancels the run and pauses the monitor. The environment kill switch cancels the run and keeps the monitor active. An unavailable check leaves a queued run for the hosted worker to check. The Trends sweep returns its own result, including failures, without changing the existing schedule response status. It stops starting work at its 20-second deadline. Started SQL calls and the hub client's 10-second request timeout can extend that deadline.

The hosted worker handles only `studio.trends_monitor`. The queue payload contains `{runId, monitorId}`. Claim and begin responses include consented fields, operations, evidence IDs and the connection version. The worker checks dispatch itself because it can claim a job before cron records its result. It checks scheduling and each required read separately. The consent must name the current evidence and the operation. Read grants contain only the intersection of the consented and permitted fields. Instagram Insights require their own optional consent and spare reserved units.

The worker checks authority again before each outbound request, including credential refreshes. `studio_trends_before_request` checks the current lease, starter membership, watched channel, opt-in, monitor, consent, connection and share. Each data request consumes one unit from the reservation before it starts. Failed requests and requests whose result is lost still count. OAuth refresh requests use the same fences and consume no data quota. This keeps retries within the same reservation, including after a worker crash. A confirmed commit releases unused units. Failures, cancellation and reaping a terminal job also release unused units. A retry after a confirmed or ambiguously acknowledged commit gets `already_committed` without fetching again. A stale cursor stores no page and the reaper settles the abandoned reservation. A removed provider account or channel pauses with `target_not_found`. A missing individual post has removal evidence and does not become a zero count.

The worker rechecks every grant before calling `studio_trends_commit_page`. SQL independently fences the write and requires each row's evidence ID to belong to the run's consent. YouTube metadata carries the metadata grant and its retention. Its counters carry the metrics grant and its own retention. Instagram Insights keep their own evidence and retention. YouTube filters returned videos by the monitor's channel. Own-channel discovery also checks that the OAuth account owns the requested channel before reading its uploads. The credentials reader matches monitored Instagram, Facebook and TikTok accounts to the connection's stored account list before opening credentials for an own-account monitor.

The production register remains closed to scheduled provider requests. It has four new own-account `monitor.schedule` rows, all `documented_unverified`. Tests use reviewed fixture rows and invented credentials. The existing policy still requires explicit Location sharing for a scheduled credential, including one owned by the starting admin. A future start/resume caller must collect the schedule grant and the read grants it intends to use, then pass their operation names and evidence IDs to SQL.

### Budget contract

- `callsPerRun` is the maximum reservation, currently four units. SQL reserves by platform, scope and mode. The minimum daily budget is one unit for TikTok, Instagram and Facebook rival Pages, two for Facebook own Pages and three for YouTube. The SQL save, start and resume commands return `daily_budget_too_low` with `minimum` and `given` when needed. A previously saved active monitor below its minimum pauses with the same reason.
- Discovery reserves up to three YouTube units. Public discovery batches notified IDs into the existing metadata request. Observe mode reserves one unit and reads due IDs. Notifications consumed by the worker go through discover mode. Instagram Insights can use up to three spare units after the base read. A smaller reservation reduces the number of Insights requests.
- Monitor, connection, Location and app caps use UTC days. Connection usage is summed across Locations. The separate `global:youtube_project` key uses the Pacific date and covers Estio and Substo together. The default `youtubeProjectDaily` cap is 8,000 units for Trends on the shared project. Existing YouTube paths do not debit this ledger. A project cap holds monitors until Pacific midnight. If another cap also applies, the later hold wins. A queued page cannot carry any reservation into a new quota day.
- Missing provider caps deny claims. `STUDIO_TRENDS_STOPPED_PROVIDERS` accepts `google`, `meta` and `tiktok`. It also stops requests from jobs that were already queued. Retention runs when Trends or collection is off. It clears expired display data and provider-derived metadata while retaining saved links, manual metadata and retained review state.

### WebSub contract

`STUDIO_TRENDS_YOUTUBE_WEBSUB=1` and `STUDIO_TRENDS_WEBSUB_ORIGIN` enable subscription upkeep on an HTTPS origin. The exact `/api/webhooks/youtube-trends` route can receive signed callbacks on the two first-party apps. Subscribe and renew require dispatch and pre-external checks. A public-channel subscription also needs the configured YouTube API key. The only hub destination is `https://pubsubhubbub.appspot.com/subscribe`. `studio_trends_youtube_subscription_save` binds a pending lease to the current consent version. Pending rows use a five-minute verification window. GET verifies the token, mode, topic and lease. It activates the pending lease through `studio_trends_youtube_subscription_mark`, which also fences the token hash. POST accepts an active lease, authenticates the exact request bytes with HMAC and reads at most 256 KiB and 50 Atom entries. It stores deduplicated IDs and timestamps and advances due time, subject to existing backoff and budgets. Stop is local. The hub's lease expires on its own.

A webhook never writes a contender or observation. The worker acknowledges only the notification IDs it reconciled and only rows received by the read cutoff. It leaves later notifications pending. Polling remains the source of truth when renewal, delivery or reconciliation fails.

### Focused verification

18 December 2026. All provider and hub requests used injected synthetic responses. PostgreSQL 17.10 ran in disposable clusters on private Unix sockets with `LC_ALL=C LANG=C` and `initdb --no-locale`. The worker integration suite checked the socket, disposable marker and explicit local database URLs before using the database.

| Check | Result |
| --- | --- |
| Trends, connections, adapters, probes and host routing unit tests | 470 passed. The runner skipped 20 DB-only tests without a disposable URL. |
| [Monitoring PostgreSQL runner](../scripts/test-studio-trends-monitor.sh) | SQL assertions and six concurrency scenarios passed. The three [worker integration tests](../lib/studio/trends/monitoring/worker.db.test.ts) passed. |
| [Monitoring migration runner](../scripts/test-studio-trends-monitor-migration.sh) | Forced rollback left the original catalog intact. The second raw apply failed with an unchanged catalog. Full SQL assertions passed on the cluster without legacy roles. |
| `npm run typecheck` | 236 diagnostics, the T3 baseline count. No diagnostic names a changed file. |

The DB tests cover production-register denial before any provider call, a three-unit page under the shared cross-app cap, loss of a commit reply and a retry with zero extra reads. They also cover signed callback deduplication and stable counts for Library records and non-Trends jobs. SQL tests cover consent, channel removal, per-attempt accounting, notification batches and retention. Live approval and callback delivery remain unverified. T5 must supply the monitor controls and bind consent to the schedule and read grants.

## T5 as built · monitor controls

Admins manage monitors from Watched channels or Schedules. Trends shows per-account coverage, retained observation counts and the last successful check. Members with direct membership can read coverage. An active legacy YouTube discovery schedule for the same channel produces a warning. Location defaults apply to new drafts. Substo calls the Location a Brand.

The monitor API uses the authenticated active Location, app and actor. Mutations require the matching tenant header, the shared origin check and strict JSON up to 8 KiB. Drafts bind to the saved channel identity. The browser selects fields and a connection reference. The server obtains schedule and read grants, checks required fields, and supplies evidence IDs and the connection version to SQL. Start requires explicit consent. Pause and revoke remain available when Trends is off. Resume uses the existing consent and starting admin's authority. Changes to consented fields, connection or budget require new consent. Refresh makes a check due under the existing backoff and quota rules.

Token routes require an active, configured connection with a current owner share. The start transaction checks sharing for the starter's own connection too. **My connections** controls sharing, including for YouTube connections already used for personal discovery. The service uses the same owner advisory lock as share changes and checks the watched record again under lock before saving or starting.

The production capability register still denies scheduled reads. YouTube handles require a canonical channel ID or matching saved Data API import evidence. Owned YouTube authorization uses the shared profile connection. T4 checks channel ownership at the first due discovery read. Facebook watches need a numeric target. TikTok OAuth stores an open ID and display name. It supplies no trusted match to a watched handle, so those watches remain blocked. An edit to the watched link leaves an existing consent bound to its original account. The controls show the changed link and the account originally approved.

[Focused T5 verification](2026-12-18-trends-phase3/t5-verification.md) records the disposable database, guarded route and browser results. Live provider approval and signed-in acceptance remain open.

## Phase 3 integration handoff

The branch `t3/phase-three-monitor-api` includes Phase 1 `b218534c`, Phase 2 `46a65265` and Phase 3 T1–T3 `218a9776`. The task checkout stays available for integration. The database release hold remains in place. No deploy or keeper request was made.

Apply the Phase 2 review inbox migration before the Phase 3 connections and monitoring migrations. `20261219298000_studio_trends_runtime_reads` follows them. It grants the private PostgreSQL app role the reads that the restore cannot grant to future tables. It adds a membership-fenced monitor version lock. The app role can lock a monitor without direct table write access. The earlier migration files retain their version names. A release that integrates Phase 2 separately after the PostgreSQL move also needs its read grants.

Revocation closes every consent version for the monitor. It keeps stored observations until expiry and excludes them from the series. Refresh returns the stored quota hold time. It also checks that the remaining monitor budget can cover a discovery run. The inbox identifies automatically found posts as monitoring results.

Watch setup uses the existing channel record. Keep the legacy YouTube claim hold when merging the worker registration into the release branch. The Trends quota ledger covers Trends requests across both editions. Legacy YouTube discovery has separate accounting.

The deployment allowlist and Location setting control Trends. Stopping a provider blocks queued reads too. Turn off WebSub separately to stop new subscription requests. Keep the scheduled retention sweep running when collection is off. Leave the additive migrations in place when rolling back the application. Review [the integration verification](2026-12-18-trends-phase3/integration-verification.md) before release.

### Phase 4 read contract

Use `studio_trends_observation_series` from the server with the session app, active Location and member ID. Pass the cutoff as `p_as_of`. The function checks membership and Location opt-in. The server also checks the deployment allowlist and permission for the operation that uses the series.

Read each observation's metric definition, precision, state, value, evidence ID, actual observation time, publication time and age. Group comparable definitions. A null count can be hidden or unavailable. A missing checkpoint can follow a closed window or a denied read. Backfill records the first actual observation of an older post. Corrections create new samples. Order equal-time samples by observation ID. Exclude unknown or future publication times from age-based comparisons.

The cutoff applies to `observed_at`. The query joins the current format and author. Treat those fields as current metadata during historical replay. The query excludes expired rows and revoked consent versions at read time. Scope long histories with the available filters. The result has a hard limit of 20,000 rows and has no pagination cursor. Detect truncation before treating a window as complete.

The series omits individual expiry deadlines and consent versions. Obtain those details through a scoped read before creating any derived result. Bound each derived expiry to the earliest input expiry. Check display permissions and current content visibility separately. Phase 3 leaves the scoring capability denied.
