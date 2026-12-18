# Phase 4 ranking evidence reader

Call `readTrendsRankingEvidence(access, query)` with server-resolved Studio access for the active Location. Pass a fixed `asOf` timestamp and optional observation filters. An unavailable result lets the caller keep the Phase 2 Latest and Shortlisted views. A successful result contains the complete currently permitted observation window.

The SQL function orders each page by `observed_at, id`. The reader passes both values unchanged to the next page. Observation IDs, metric values and database timestamps retain their stored precision. Each scan continues until SQL returns an empty page.

The database checks the app, Location, membership and Location opt-in. It checks active consent, current connection and share, provider visibility, source provenance and expiry. After the scan, the server reissues the member's `score.derive` grant and each source's scheduled collection grants. One final database statement verifies every page and the empty terminal page under the same database snapshot. A change to a page during the scan makes the result unavailable. The server checks deployment opt-in again before it returns results.

Use `availableAt` for the later of the recorded observation and run finish. Replay excludes rows without a retained committed run. It excludes rows whose publication or run finish follows the cutoff. The reader exposes the observation's stored publication time only when the current source grant allows it.

## Historical metadata

The worker passes the evidence ID, operation, field names and read time after it rechecks the issued post grant. A commit overload calls the original fenced commit. After a successful commit, it stores selected provider fields for a visible post with an observation in that same run. The snapshot links to the run and contender. It takes its deadline from the earliest post, observation or known connection deadline. The existing scheduled purge deletes expired snapshots in batches. Run or contender deletion also deletes its snapshots.

The reader checks the stored metadata operation, evidence ID, connection version, consent and provider fields against current issued grants. It returns only the fields needed by ranking and patterns. A shorter current grant deadline can restrict the result further.

| Field | Consumer contract |
| --- | --- |
| `metadataSnapshot` | `null` if no supported and permitted field survives. Otherwise contains `version` (currently `1`), `observedAt`, `availableAt`, `deleteBy`, `usableUntil`, `evidenceId` and `operation`. |
| `format` | A provider-supported format. Null means the format is unknown or unavailable. |
| `authorExternalId` | Permitted stable provider account ID. Qualify it by platform and scope when counting creators. A display name does not supply an account ID. |
| `author`, `title`, `caption` | Bounded provider names and text. Apply each field only when present. |
| `sponsored`, `audience` | Sponsored status uses an explicit provider boolean. No current adapter supplies an audience label. Use `scope` to preserve the monitored audience boundary. |
| `deleteBy`, `usableUntil` | `deleteBy` is the stored observation deadline. `usableUntil` also applies the current grants, connection and any returned snapshot. Take the earliest deadline of the inputs to any derived result. Recheck access and expiry before serving persisted derived data. |

Phase 3 rows retain null metadata fields. The Phase 3 observation stores the publication timestamp but does not identify its original metadata grant. Current visibility fences all replay. A new counts-only run has null metadata fields because it has no same-page post metadata. The reader does not enrich these rows from the current contender or from another run.

Keep pattern groups separate by platform and scope. Instagram needs an explicit `business_discovery.id` field grant for stable rival creator IDs. YouTube can supply a live format and a stable channel ID when the source grants those inputs. The API evidence used here does not classify ordinary uploads as Shorts or long videos. TikTok format remains unknown. The sponsorship mapping requires the provider to return `brand_content_toggle` and the grant to name it. The production capability register still denies ranking, and no new provider field received approval.

## Verification

The verification used disposable PostgreSQL 17.10 databases on private Unix sockets. The runners set `LC_ALL=C` and supply explicit local values for `DATABASE_URL` and `DIRECT_URL`. Tests use synthetic provider data.

| Command | Result |
| --- | --- |
| `bash scripts/test-studio-trends-monitor.sh` | SQL assertions, six concurrency scenarios and 13 database tests passed. The private `estio_app` role read all 20,017 eligible observations in microsecond keyset order. |
| `TRENDS_SERVICE_ONLY=1 bash scripts/test-studio-trends-monitor.sh` | The private worker used both commit signatures. Replay preserved original fields after a contender edit and retry. The tests covered field and consent revocation, consent version changes, an interrupted scan, current visibility, expiry and physical pruning. |
| `bash scripts/test-studio-trends-monitor-migration.sh` | Both Phase 4 migrations applied with the app and legacy roles absent. The ranking reader, validation and snapshot commit ACLs contained only the database owner. |
| Focused worker, retention, Instagram adapter and provider transport tests | 76 tests passed. The Instagram request included the creator ID only with an explicit field grant. |
| `LC_ALL=C node_modules/.bin/tsx --test scripts/postgres/handover.test.ts` | All three claim-hold and handover tests passed. |
| Targeted strict TypeScript check and `git diff --check` | Passed. |

## Files

- `lib/studio/trends/ranking/evidence.ts`
- `lib/studio/trends/ranking/evidence.db.test.ts`
- `prisma/migrations/20261219299000_studio_trends_ranking_evidence/migration.sql`
- `prisma/migrations/20261219300000_studio_trends_ranking_metadata/migration.sql`
- `scripts/test-studio-trends-monitor.sh`
- `scripts/test-studio-trends-monitor-migration.sh`
