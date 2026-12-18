# Studio Trends · Phase 2: review inbox and safe import

18 December 2026 · Estio and Substo · Plan: [studio-trends-plan.md](studio-trends-plan.md) · Delivery: [studio-trends-delivery.md](studio-trends-delivery.md) phase 2 · Prerequisite: [phase 1](studio-trends-phase1.md) at `b218534c`.

This page records the Phase 2 contract and release evidence.

## Scope in one paragraph

A team member pastes or shares one public post or profile link into the active Location's Trends inbox. The server validates it with phase 1 `authorizeManualLink`, stores a **contender** (no network call), and records who added it and how. The team reviews contenders: each member has their own *seen* state; the team has one decision per contender (`new`, `shortlisted`, `dismissed`, `imported`) with an optimistic version. **Import link** creates or reuses exactly one Library source and starts no work. Browsing, shortlisting and dismissing create no sources and no jobs. There are no observations in phase 2, so the inbox shows **Latest** and never a rank or top picks. Trends is off unless the server kill switch allows the Location **and** a Location admin turns it on.

## Non-goals (phase 3 and later)

No monitors, schedules, observations, scores, browser routes, media access or processing. No change to existing YouTube discovery, Knowledge watches or schedules. No automatic fetching of titles or thumbnails for contenders.

## 1. Data (migration `20261219295000_studio_trends_review_inbox`)

Additive, in schema `studio`, following the existing Studio migration conventions (`BEGIN/COMMIT`, `SET search_path=''` functions, `REVOKE ALL … FROM PUBLIC`, `GRANT EXECUTE … TO service_role`, Location FKs with `ON DELETE CASCADE`).

Apply `20261219295500_studio_trends_inbox_runtime_reads` after the inbox migration and before Phase 3's `20261219296000_studio_trends_connections`. The private PostgreSQL restore grants reads to `estio_app` on Studio tables that exist at restore time. The follow-up grants `SELECT` on the six new tables the inbox reads directly. The alias table stays private. The five membership-fenced commands use the original `service_role` grants, which `estio_app` inherits. Phase 3 can repeat the six read grants in `20261219298000_studio_trends_runtime_reads`.

| Table | Purpose and key rules |
| --- | --- |
| `studio_trends_settings` | One row per Location: `location_id` PK → Location, `app`, `enabled boolean`, `version bigint`, `updated_by_clerk_user_id`, `updated_at`. Missing row = off. |
| `studio_trends_contenders` | `location_id`, `id uuid`, `app`, `platform` (`instagram`/`tiktok`/`facebook`/`youtube`), `link_kind` (`post`/`profile`/`short_link`), `external_id text null`, `canonical_url`, `format`, `author text null`, `evidence_id`, `provenance` (`manual_link`), `topic`/`language`/`market` (optional, user-entered only), `created_by_clerk_user_id`, `created_at`, `updated_at`. PK `(location_id,id)`. Unique `(location_id,platform,link_kind,external_id)` where `external_id is not null`; unique `(location_id,canonical_url)`. Indexes for the feed (`location_id, created_at desc, id desc`) and creator queries (`location_id, platform, lower(author)`). |
| `studio_trends_contender_aliases` | Normalized URL aliases: `(location_id, alias_url)` unique → `(location_id, contender_id)` composite FK. The canonical URL and every distinct normalized pasted URL are aliases. |
| `studio_trends_origins` | One row per intake: `location_id`, `contender_id`, `origin` (`paste`/`share`), `request_key uuid`, `submitted_url` (normalized, no tracking params), `actor`, `created_at`. Unique `(location_id, request_key)`. Distinct origins are kept even for one contender. |
| `studio_trends_reviews` | One team decision per contender: PK `(location_id, contender_id)`, `state` (`new`/`shortlisted`/`dismissed`/`imported`), `version bigint` (starts 1), `previous_state` (for undo), `decided_by`, `decided_at`, `dismiss_reason text null` (`off_topic`/`already_seen`/`low_quality`/`other`), `source_record_id uuid null` → `studio_records(location_id,id)` with `ON DELETE SET NULL` on purge. Index `(location_id, state)`. |
| `studio_trends_review_events` | Append-only: `location_id`, `contender_id`, `action`, `from_state`, `to_state`, `reason`, `actor`, `created_at`. Feedback for phase 4; never read for ranking now. |
| `studio_trends_seen` | Per member: PK `(location_id, contender_id, clerk_user_id)`, `app`, `seen_at`. Seeing never changes the team decision. |

Composite tenant constraints: every child table references `(location_id, contender_id)` of contenders, so no row can point across Locations.

### SQL functions (all take `p_location_id text, p_app text, p_user text` first and fence membership)

A shared helper `studio.studio_trends_require_member(p_location_id, p_app, p_user, p_admin boolean)` locks (`FOR SHARE`) the same-realm `UserLocationRole`, `User` and `Location` rows (as `importStudioLibrary`'s fence does), calls `studio.platform_require_active_profile`, requires `ADMIN` when `p_admin`, and raises `42501` otherwise. Platform-admin access without a membership row does not count. Mutating functions also require `studio_trends_settings.enabled` for the Location (raise `55000` `trends_disabled`).

- `studio_trends_set_enabled(…, p_enabled boolean, p_expected_version bigint) → jsonb {enabled, version}`: admin only. Version conflict raises `40001`. Turning it off keeps all data.
- `studio_trends_submit_link(…, p_request_key uuid, p_origin text, p_platform, p_link_kind, p_external_id, p_canonical_url, p_submitted_url, p_format, p_author, p_evidence_id, p_topic, p_language, p_market) → jsonb {contenderId, created boolean, state, version}`: one transaction under `pg_advisory_xact_lock(hashtextextended('trends-intake:'||location,0))`. Same request key with the same URL returns the original result; with another URL raises `23505` `request_key_reused`. Match by `(platform, link_kind, external_id)`, then canonical URL, then alias. Reuse adds the origin and alias only. A new contender gets a `new` review at version 1.
- `studio_trends_decide(…, p_contender_id uuid, p_action text, p_expected_version bigint, p_reason text) → jsonb {state, version}`: `shortlist` (from `new`/`dismissed`), `dismiss` (from `new`/`shortlisted`), `restore` (undo: back to `previous_state`, or `new`). Locks the review row. Wrong version or an illegal transition raises `40001` with the current `{state, version}` in the error detail (JSON). `imported` is final for `decide`.
- `studio_trends_mark_seen(…, p_contender_ids uuid[]) → integer`: upserts seen rows for contenders of this Location only; at most 100 ids.
- `studio_trends_import_link(…, p_contender_id uuid, p_expected_version bigint) → jsonb {recordId, reused boolean, state, version}`: locks the review row `FOR UPDATE`; when already `imported` with a live source, returns that source (concurrent clicks return the same source, whatever the version). Otherwise checks the version, takes the **same** advisory lock as direct import (`hashtextextended('library-import:'||location,0)`), then looks for an existing non-deleted `reference` by `source_url`/`payload->>'url'`/`payload->>'sourceUrl'` equal to the canonical URL or any alias, or, for YouTube, the same video id (same regex as `importStudioLibrary`). Archived sources are reused and stay archived. A reused source is not modified. Matching covers `reference` and `channel` records, as direct import does. Without a match it inserts a record through `studio.studio_save_record`: a profile link becomes a `channel`, anything else a `reference`. The payload is `{url, platform, format (Library label: short, reel, video, post or channel), trendsFormat, channelName?, summaryStatus:'not_generated', linkOnly:true, trendsContenderId, importEvidence:{origin:'studio_trends', enrichmentStatus:'link_only'}}`; the title comes from author and platform. Import is allowed from `new`, `shortlisted` or `dismissed`. A purged or binned source leaves the review `imported`; the next import creates a new source. Then sets the review to `imported` with `source_record_id`, appends an event, and returns. No `studio_jobs` row, summary request or notification is created. A binned (`deleted_at`) source is not reused. A failure rolls back and leaves the contender reviewable.

Before writing, check every trigger on `studio.studio_records` insert (search indexing, erasure guards, Knowledge watch imports) and record whether any creates a `studio_jobs` row; the release gate requires zero.

## 2. Server (TypeScript)

- `lib/studio/trends/opt-in.ts`: add `studioOptInSource(db)` reading `studio_trends_settings`, and `combinedOptInSource(env, db)`: enabled only when the env kill switch allows the Location (unchanged phase 1 rule) **and** the row is enabled. `defaultTrendsAuthority()` uses the combined source.
- `lib/studio/trends/share-intake.ts` (pure): extract one URL from share `url`/`text`/`title` params; strip tracking parameters through `parseTrendsLink`; never follow short links.
- `lib/studio/trends/inbox-policy.ts` (pure): filter parsing (`state` = `new`|`shortlisted`|`dismissed`|`imported`|`all`, default `new`; `platform`; `q` creator search ≤ 80 chars; `since` = `24h`|`7d`|`30d`; `topic`/`language`/`market`), cursor encode/decode (base64url of `{t: created_at text, id}`; invalid cursor = first page), limit clamp 1–50 (default 24), error-code → user message mapping.
- `lib/studio/trends/inbox.ts` (`server-only`): `getTrendsInboxAccess(locationId)` (getStudioAccess → authority actor + combined opt-in; returns `{access, role, enabled, available, settingsVersion}`), `listContenders`, `getContender`, `submitContender`, `decideContender`, `importContenderLink`, `markContendersSeen`, `setTrendsEnabled`. Actor always from the session. Every write goes through the SQL function; the intake first calls `authorizeManualLink` and stores `grant.evidenceId`. List order: `created_at desc, id desc`, keyset on `(created_at, id)`.
- API routes under `app/api/studio/trends/` using `withStudioRoute`, `X-Studio-Tenant`, the same Origin check and 8 KiB body bound as `/api/studio/library/import`, zod strict schemas, `Cache-Control: no-store`: `GET contenders`, `POST contenders`, `GET contenders/[id]`, `POST contenders/[id]/decision`, `POST contenders/[id]/import`, `POST seen`, `POST settings`. Conflicts return `409` with `{error, current:{state,version}}`; disabled returns `403 {error, reason:'trends_disabled'}`.
- Enrichment guard for link-only sources: `LibraryAutoEnrich` skips `importEvidence.enrichmentStatus === 'link_only'`; its request adds `automatic: true`; `importStudioLibrary` with `automatic` returns `{recordId, summaryStatus:'not_requested'}` without network or enqueue when the matched source has `linkOnly: true`. A user's explicit **Add source** or summary request keeps today's behavior. Audit source-page auto requests on open and guard any for `linkOnly`.

## 3. Library and presentation

- `app/(main)/studio/(tenant)/library/page.tsx` branches early: `view=trends` (or any `share_url`/`share_text`/`share_title` param) renders `TrendsInbox` and never runs `listStudioLibrary`, saved-source search or `LibraryAutoEnrich`. `sources` stays the default and is labelled **Imported**; `channels` stays **Watched channels**. Existing search, archive toggle, platform filters, paging, readiness and back navigation are unchanged.
- Tabs: Imported · Trends (only when the kill switch allows the Location) · Watched channels. When off for the Location: admins see a compact opt-in card ("Turn on Trends inbox", explains that it only collects links people add and that nothing is monitored); members see "Ask an admin to turn on Trends". When the kill switch denies, `?view=trends` shows "Trends is not available for this {Location|Brand}" with a link back to Imported.
- `TrendsInbox` (client): compact header with **Add link** (Dialog) and **Manage channels** (link to `?view=channels`). Filters: New, Shortlisted, Dismissed, Imported, All; platform; creator search; added-within; topic/language/market when any contender has them. A **Latest** heading (no rank). Cards: platform, format, creator (or "Unknown creator"), canonical URL host/path, added by/when, origin, optional topic/language/market chips, unseen dot for this member, state badge. A neutral placeholder replaces thumbnails (none are fetched). Card detail Dialog: original post link (`target=_blank rel="noopener noreferrer"`), facts above, origins, review history, "No observations yet. This link was added by hand." Actions: Shortlist, Dismiss (optional reason), Undo, **Import link** (states plainly that nothing is transcribed or summarized), Open source after import. Opening a card marks it seen.
- Stability: decisions update cards in place during a visit; items leave the filtered list only on reload or "Show updated list". Undo after dismiss is available inline. On `409`, the card reloads its current state and says a teammate changed it. Focus returns to the active card after the dialog closes or after dismiss.
- `TrendsTopPicks`: horizontally scrollable row with previous/next buttons and arrow-key navigation, rendered only when the server supplies picks. Phase 2 never supplies picks.
- Intake Dialog: URL field, optional topic, language and market, then a confirmation that names the destination ("Add to {locationName} Trends"). Share entries pre-fill the field and save nothing until confirmed. Validation errors stay in the dialog.
- `public/manifest.webmanifest`: add `share_target` (`GET`, action `/studio/library`, params `share_title`, `share_text`, `share_url`).
- Follow the existing `fm-*` components, the `--studio-*` tokens and the UI design principles: populated, empty, filtered-empty, denied and disabled states; mobile scrolling; keyboard; visible focus.

## 4. Proof

- Disposable PostgreSQL 17: `scripts/test-studio-trends-inbox.sh` applies every Studio migration, runs `studio/tests/trends-inbox-assertions.sql` and `studio/tests/trends-inbox-concurrency.sh`. Cover tenant rejection, cross-realm members, removed membership, platform admin without membership, disabled switch, alias and request-key duplicates, simultaneous submits, simultaneous imports, import racing a direct Library save of the same URL, archived and binned sources, an existing edited source (unchanged after import), malformed input, rollback, and `studio_records`/`studio_jobs` counts before and after every action.
- Unit tests for the pure modules and the enrichment guard.
- Browser fixtures (Playwright, installed Chrome, esbuild bundle like `studio/tests/creator-memory-browser.test.ts`): desktop 1280 and mobile 390, both editions, populated, empty, filtered-empty, denied and disabled states, keyboard review (open card, shortlist, dismiss, undo, import, focus return), conflict reload, intake with share pre-fill and destination confirmation, no horizontal overflow.
- Regressions: existing Library tests, phase 1 trends tests, strict typecheck through `npm run typecheck` after `python3 scripts/local-heavy-work.py status`.

## Release report (2026-12-18)

**State: Phase 2 release candidate.** The verified private PostgreSQL handover shipped `0969fe10`, which includes Phase 1 (`b218534c`). The earlier Phase 1 timeout is historical. The owner cleared the hold for Phase 2. This candidate merges canonical `f5a26297` and the Phase 2 inbox at `46a65265`.

### What was built

| Part | Files |
| --- | --- |
| Data | `20261219295000_studio_trends_review_inbox` adds seven tables, five commands and two internal helpers. `20261219295500_studio_trends_inbox_runtime_reads` adds six reads for the private runtime role. Both migrations handle absent roles. PostgreSQL 15 or later supports `ON DELETE SET NULL (column)`. |
| Server | `lib/studio/trends/{opt-in,share-intake,inbox-policy,inbox-service,inbox,route-guard,route-handlers}.ts`, `app/api/studio/trends/**`. The actor always comes from the session. Impersonation cannot write. Platform admins without a membership row are not members. |
| Guard | `library-auto-enrich.tsx` skips `link_only` sources and marks its requests `automatic`. `importStudioLibrary` returns early with no fetch, save or summary for an automatic request on a `linkOnly` source. `RelatedYoutubeVideos` does not search by itself on a `linkOnly` source. Explicit **Add source** is unchanged. |
| Library | `library/page.tsx` branches to Trends before any Library query. Tabs: Imported · Trends (only when the kill switch allows the Location) · Watched channels. New `trends-*.tsx` components, `trends-inbox.css`, and `share_target` in `public/manifest.webmanifest`. |

### Tests (all on the tested commit)

| Command | Result |
| --- | --- |
| `bash scripts/test-studio-trends-inbox.sh` | Passed on disposable PostgreSQL 17.10. The filtered chain applied 208 migrations through the runtime grant. Passed the 65-call denial matrix, eight concurrency scenarios and all 13 service tests as `estio_app`. The separate migration runner passed the same 13 service tests on a role-free cluster. |
| `npx tsx --test lib/studio/trends/*.test.ts lib/studio/trends/probes/*.test.ts "app/(main)/studio/_components/library-auto-enrich.test.ts" lib/studio/library-import*.test.ts lib/studio/library-presentation.test.ts studio/tests/trends-inbox-static.test.ts scripts/postgres/handover.test.ts` | 289 passed and 13 DB tests ran separately. Includes the PostgreSQL claim hold checks. |
| `npx tsx --test studio/tests/trends-inbox-browser.test.ts` | 8 of 8 pass. Both editions at 1280×800 and 390×844. See [browser evidence](2026-12-18-trends-phase2/browser-evidence.md). |
| `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | The guarded repository typecheck reported 236 diagnostics. All 63 files with diagnostics are outside the Phase 2 diff. |

Evidence: [migration](2026-12-18-trends-phase2/migration-evidence.md), [browser](2026-12-18-trends-phase2/browser-evidence.md). Idle network: the Trends view makes no API call on load and no request in a 5 s idle window at both widths and in both editions. No `setInterval` or `EventSource` runs. A static test confirms the Trends branch never mounts `LibraryAutoEnrich`, `AutoRefresh` or saved-source search.

Earlier failures that are not phase 2 work: `library-browse.test.tsx` and `library-cards.test.tsx` fail on a `server-only` import (`form-polish-tracker.md`). `scripts/test-studio-library-bin-search.sh` stops at `20261219280000_studio_transcript_correction_batches` because its migration filter leaves out the Knowledge v2 chain.

### Deployment and later activation

Keep Trends off for this deployment. Leave the environment and Location settings as they are for the keeper smoke.

1. Deploy through the canonical release. Confirm that `prisma migrate deploy` applies the inbox migration and then the runtime read migration.
2. Verify signed-in smoke on Estio and Substo before any rollout.

Smoke on estio.co and substo.com: `/studio/library` (Imported unchanged, no Trends tab while the kill switch is off), `/studio/library?view=trends` (the "not available" state while off), `/studio/library?view=channels` (unchanged).

For a separately authorized rollout, set `STUDIO_TRENDS_ENABLED=1` and `STUDIO_TRENDS_LOCATION_IDS=<location id>[,<id>…]` in the server environment and restart the web process. Open the Trends view as an admin of an allowed Location and select **Turn on Trends inbox**.

To stop the rollout, select **Turn off Trends**, remove the Location from the allowlist or unset `STUDIO_TRENDS_ENABLED`. Saved contenders, decisions and imported sources stay.

### Rollback

Revert the phase 2 commits and redeploy. The migration is additive. Its tables can stay. A reverted app never reads them. Sources imported from Trends remain ordinary Library sources.

### Remaining live checks and limits

- Signed-in Next.js navigation, the real Origin check, `router.refresh()`, Safari, Firefox, dark mode, a screen reader and a real phone share sheet were not tested. The browser tests use fixtures.
- The keeper verifies the production migration ledger during deployment. The local tests cover the `KW010` erasure guard with a stand-in trigger.
- No platform API capability is verified (phase 1). Trends shows **Latest** only. Top picks render only when observations support them (phase 3 and 4).
