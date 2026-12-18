# Studio Trends Phase 4

Estio and Substo use the same Trends inbox, account authority and observation store. Phase 4 adds recommendations to that inbox. See the [product plan](studio-trends-plan.md), [delivery order](studio-trends-delivery.md) and [monitoring read contract](studio-trends-phase3.md#phase-4-read-contract).

Latest led the synthetic historical replay. It found five useful cards and four of six later breakouts. Phase 4 and the simple same-format median each found four useful cards and two later breakouts at the same depth. Each method showed 11 cards across three windows. Keep Latest as the production default while the ranking and pattern switches are off. [Historical replay](2026-12-18-trends-phase4/historical-replay.md)

## Integration base

The Phase 4 task merges canonical release `f5a26297341a03c523614d62097b07182087c1de` and Phase 3 `78fc3a461f75e28eaf4bcb3ec93d868cc50d103d`. Merge `e1534c11` adds canonical revision `52236e53` with the Phase 2 private runtime grants. Merge `9ed35160` includes Phase 3 release integration `614b5357df0827f7aff52c609e821e6a386d1632` and Phase 4 evidence commit `18bfe6b0`. The hosted worker uses the canonical claim hold and registers `studio.trends_monitor`. Earlier migration files match the Phase 3 integration branch byte for byte.

Merge `40d39ad5` includes canonical revision `73857a903b90acecee1841be547ab0200fde68a9` after the Phase 3 release merge. It also retains the intervening System Health work.

## Verification scope

The local database checks use synthetic data, PostgreSQL 17.10 and private Unix sockets. They set `LC_ALL=C` and explicit values for `DATABASE_URL` and `DIRECT_URL`. Chrome fixtures exercise the application components with synthetic account and API responses. Production capability approval and sign-in acceptance require separate evidence for each edition.

## Earlier phase regression checks

| Check on the integration base | Result |
| --- | --- |
| Phase 2 disposable inbox and migration tests | SQL assertions, eight concurrency scenarios and 13 service tests passed. The migration test also passed with legacy roles absent. |
| Phase 3 disposable connection, monitoring and migration tests | SQL assertions, six monitor concurrency scenarios, eight connection service cases across two role layouts and seven monitor and worker service tests passed. |
| Trends inbox and monitor Chrome fixtures | All 14 passed. They cover both editions, desktop and mobile, keyboard review, link intake and monitor consent. |
| Library import, Studio route context and PostgreSQL claim hold | All 22 focused tests passed. |

The Phase 2 regression command used a scratch copy of its runner to set `LC_ALL=C` and stop at the Phase 3 runtime grant migration. Browser screenshots went to a temporary directory. The integrated Library branch test now checks the entire Trends branch because the Phase 3 coverage read moved the return statement beyond its previous text limit.

The canonical Phase 2 runner also passed after merge `e1534c11`. It verified `estio_app` reads, grant reapplication, absent-role behavior, eight concurrency scenarios and all 13 inbox service tests. The focused Trends and host-routing run passed 480 tests with 28 database-only cases skipped.

See the [ranking evidence contract](2026-12-18-trends-phase4/ranking-evidence.md) for the read permissions, expiry and pagination checks. The disposable scan returned all 20,017 eligible observations.

See [scoring](2026-12-18-trends-phase4/ranking-score.md) for the age-matched lift and pace rules, and [patterns](2026-12-18-trends-phase4/ranking-patterns.md) for creator independence, stable-panel coverage and split decisions.

See the [recommendations API contract](2026-12-18-trends-phase4/recommendations-api.md) for feed cursors, channel views, preferences and feedback. The [API verification](2026-12-18-trends-phase4/recommendations-verification.md) covers both editions, tenant fences, persistence and fallback.

After merge `9ed35160`, the monitoring runner checked Phase 2 privileges before it applied the Phase 3 and Phase 4 migrations. The SQL assertions, six concurrency scenarios, four monitor service tests, four worker tests and six ranking evidence tests passed. The two ranking migrations also applied in a database without legacy roles. A separate disposable Prisma rehearsal marked the existing Phase 3 schema as applied, deployed the two Phase 4 migrations in order and found no pending migrations on a repeat deploy. The replay and worker suites ran against the upgraded test database.

After merge `40d39ad5`, a second disposable Prisma rehearsal applied all four Phase 4 migrations. The repeated deploy found no pending migrations. The full database runner passed 24 service tests and six concurrency scenarios. The independent focused run passed 540 tests and skipped 41 database-only cases. A delivery regression also passed when visibility changed after the final inbox read. The response reverted to Latest without including the affected recommendation.

The guarded repository typecheck ran with a 4608 MiB Node heap. It reported 236 diagnostics across 63 files. None came from the Phase 4 evidence changes. The focused run passed 503 tests and skipped 31 cases that need the database runner.

The guarded API-stage typecheck after the canonical merge reported 237 diagnostics across 64 files. The added diagnostic came from `scripts/health/t3.ts`. No diagnostic came from a Phase 4 file.

All 14 inbox and monitoring browser fixtures passed on the serial rerun after merge `9ed35160`. The Substo mobile keyboard fixture timed out in the initial combined run. It passed on its own and in the full serial rerun.

See the [Phase 4 browser verification](2026-12-18-trends-phase4/ui-verification.md) for the ranked, unranked, channel, keyboard and mobile layouts. The guarded UI-stage typecheck reported the same 237 diagnostics across the same 64 files as the API-stage run.

The final focused run passed 547 tests. Its 41 database-only cases ran through the disposable suites. The final UI rerun passed all 19 Chrome fixtures. The focused UI and replay compiler checks passed. The database checks passed 24 monitoring and ranking service tests, 13 inbox service tests and eight connection service cases across two role layouts. They also passed the Phase 2 and 3 SQL and concurrency checks. The four additive Phase 4 migrations applied in order and the Prisma check found no pending migrations on repeat.

## Migration and activation

Apply the Phase 2 and 3 migrations first. The Phase 4 migrations follow them in this order.

1. `20261219299000_studio_trends_ranking_evidence` adds the scoped evidence page read.
2. `20261219300000_studio_trends_ranking_metadata` adds forward-only snapshots, scan confirmation and snapshot expiry cleanup.
3. `20261219301000_studio_trends_pattern_splits` adds replayable pattern split decisions.
4. `20261219302000_studio_trends_recommendation_preferences_feedback` adds personal and team rule storage and versioned feedback.

The original Trends allowlist and Location opt-in still apply. The recommendations and patterns switches have separate allowlists. Both default off. Enable a switch only for an approved test Location. Confirm current provider permissions for the app, operation, fields, data scope, consent and retention before enabling a real pilot. A verified ranking grant is required for scores. Patterns and creative matching need the additional verified `patterns` field. [Activation controls](2026-12-18-trends-phase4/recommendations-api.md#activation)

Known cohort, creator and region coverage depends on the provider. The current connectors supply no confirmed per-post market or linked cross-account creator IDs. Historical Phase 3 rows have no time-fenced format or author snapshot. Ordinary YouTube uploads and TikTok videos have no verified format classification in this reader. The pilot gain floors and ranking quality require permissioned data. [Evidence limits](2026-12-18-trends-phase4/ranking-evidence.md)

If the ranked views must stop, turn off their switches and leave the retention sweep running. Keep the existing Trends inbox switch available for Latest and Shortlisted. Leave the additive migrations in place if application code rolls back. The original observation commit signature remains available. Keep import links, decisions, saved sources and user notes. Follow the [canonical release workflow](release-workflow.md) for rollback of the application.

## Phase 5 handoff

Use the existing provider capability and consent checks for each new observation route. Preserve the active Location and app fences, exact observation timestamps, field permissions, metric definitions and evidence deadlines. Retain the Latest review path whenever a capability denies ranking or patterns.

Verify browser permissions and device isolation before enabling a browser route. Add route-specific evidence and separate media and processing permissions. A ranking or pattern result grants no automation action. The Trends browse path reads existing evidence. The existing explicit Library import remains the entry point for creating a source.
