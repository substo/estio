# Studio Trends Phase 4

Estio and Substo use the same Trends inbox, account authority and observation store. Phase 4 adds recommendations to that inbox. See the [product plan](studio-trends-plan.md), [delivery order](studio-trends-delivery.md) and [monitoring read contract](studio-trends-phase3.md#phase-4-read-contract).

## Integration base

The Phase 4 task merges canonical release `f5a26297341a03c523614d62097b07182087c1de` and Phase 3 `78fc3a461f75e28eaf4bcb3ec93d868cc50d103d`. Merge commit `049c57a9` retains the migrations from both parents. The hosted worker uses the canonical claim hold and registers `studio.trends_monitor`. Merge `e1534c11` adds canonical revision `52236e53` with the Phase 2 private runtime grants.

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
