# Studio Trends Phase 3 release integration

18 December 2026 · Estio and Substo · `t3/phase-three-release-integration`

The fetched release tip `52236e53a6bb3ca66a8ba38c2895731fb9543570` includes the Phase 2 grant branch and System Health at `f5a26297`. The candidate merges Phase 3 at `78fc3a46`. It preserves the existing hosted worker claim hold and registers `studio.trends_monitor`. Phase 4 is outside this candidate.

## Migration order

1. `20261219295000_knowledge_watch_collectors`
2. `20261219295000_studio_trends_review_inbox`
3. `20261219295500_studio_trends_inbox_runtime_reads`
4. `20261219296000_studio_trends_connections`
5. `20261219297000_studio_trends_monitoring`
6. `20261219298000_studio_trends_runtime_reads`

The release candidate preserves the SQL files byte for byte. The Phase 3 runner asserts the exact Phase 2 inbox grants before it applies Phase 3. It uses `estio_app` for service, dispatch, worker and WebSub operations. It uses the fixture owner to seed and inspect synthetic data.

## Verification

| Check | Result |
| --- | --- |
| `bash scripts/test-studio-trends-inbox.sh` | Phase 2 runtime grants, SQL assertions, eight concurrency scenarios and 13 service tests passed. The included migration runner passed the role-free apply and 13 role-free service tests. |
| `bash scripts/test-studio-trends-connections.sh` | Atomic apply, repeat rejection, SQL assertions and four service tests passed in each role layout. |
| `bash scripts/test-studio-trends-monitor-migration.sh` | Atomic apply, repeat rejection and role-free SQL assertions passed. The runtime grant migration applied without the app or legacy roles. |
| `bash scripts/test-studio-trends-monitor.sh` | Phase 2 grant checkpoint, Phase 3 runtime ACLs, SQL assertions, six concurrency scenarios, four monitor service tests and four worker tests passed. |
| Prisma 6.19.2 `migrate deploy` | On a separate synthetic Studio database, the two Phase 2 migrations were already present and marked applied in the test ledger. Prisma applied the three Phase 3 migrations in order. A second deploy found no pending migrations. The Phase 3 SQL, service and worker checks passed against the upgraded database. |
| Focused TypeScript tests | 535 passed. The non-database run skipped 25 cases that the disposable database runners exercised separately. |
| Chrome browser fixtures | All 14 passed, with Estio and Substo at desktop and mobile widths. The inbox fixture builds its assets before it starts timed navigation. |
| `npm run typecheck` | The canonical build held the local heavy-work gate. The typecheck stopped while waiting for the gate. |

PostgreSQL 17.10 ran in disposable clusters on private Unix sockets with `LC_ALL=C`. Prisma used explicit local `DATABASE_URL` and `DIRECT_URL` values. Fixtures supplied every provider and hub response.

With empty environment switches, both Locations stayed off and the Trends sweep claimed no work. The test kept a due legacy YouTube schedule and its recurring configuration intact. With a queued monitor, the production capability register denied the run before any provider request. The cron installation, legacy schedule code and worker claim hold remained in place.

## Release smoke checks

- Open `/studio/library?view=trends` and `/studio/library?view=channels` in both editions. Check the default-off state and access for an existing opted-in Location, if available.
- Open `/studio/schedules`. Check an existing schedule and the Trends controls or coverage available to the signed-in role.
- Open `/account/connections`. Check configured or pending provider states and sharing visibility for the active Location or Brand.

Confirm Phase 2 deployment before handing off Phase 3. Signed-in acceptance, live provider approvals and live signed callback delivery remain open. No deployment took place from this checkout.
