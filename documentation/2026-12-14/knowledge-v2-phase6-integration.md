# Knowledge v2 Phase 6 integration

14 December 2026. Release base `7448ae801496e3c2874a825154beaf4745d5e91a`. The clean build input was `cb6be1f16e60ccad04742ffac69ce769c2bbc4b9`. The production guard verified `da9a59c1eb5d25f4c8d41be46358830969dbebc9` on green. Estio returned the same serving build ID.

## Disposable checks

- All 165 focused tests passed. They covered rendered screens, dated prompt receipts, scoped project learning, maintenance bounds, device policy and offline Orchard scoring.
- The complete [routing suite](../../scripts/test-studio-ai-routing.sh) passed on PostgreSQL 17.10 and pgvector 0.8.0. It ran 121 TypeScript tests, SQL checks and race fixtures. The final schema passed paste dispute and Undo, membership and role restrictions, current and expired evidence, former topic links, editorial rules, maintenance sections and quality reporting.
- The lexical regression forced a caller threshold of 1. The typo still matched through the helper, and the caller's setting returned to 1 after the read.
- The [independent overlap check](knowledge-v2-phase6-overlap.md) covered 120 synthetic pastes and replay. The [section fixture](knowledge-v2-phase6-maintenance-sections.md) covered 78 nodes and selective rechecks. These fixtures used simulated decisions. They did not measure live model quality.

## Production rollback rehearsal

The ledger had 246 rows, zero unfinished entries and a matching checksum for `20261219240000`. The original 25 pending migrations exposed a cold-connection error at `20261219260000`. PostgreSQL rejected reapplying the saved `pg_trgm.similarity_threshold` setting.

Fix `cb6be1f1` adds `20261219259500` before the failing migration. The existing search keeps its indexed trigram comparison and threshold through a scoped SQL helper. Every previously committed migration stayed intact.

The first rehearsal of the fix applied all 26 migrations and timed out during verification. A fresh connection confirmed full rollback. A second rehearsal sent the same statements as a single request to reduce network round trips. It verified zero running Studio jobs, used NOWAIT table locks and kept the 2-second lock and 10-second statement limits. All 26 migrations ran in order inside one transaction. Explicit rollback and fresh verification took 5.34 seconds.

- All 246 ledger entries and the original Studio schema, data and privilege fingerprints matched after rollback. The comparison covered 337 Statements, 356 revisions, 431 evidence rows, 48 effects and 82 topics. All 431 saved citations matched their evidence and SHA-256 inside the transaction and on a fresh connection.
- Six new Phase 6 tables had row-level security and denied direct access to anonymous, authenticated and service roles. Only the service role among those roles could execute the tested entry functions. The lexical helper denied direct execution to all three. Coding grants kept the same access boundaries.
- Schema readiness remained 29. Erasure remained inactive. The rehearsal produced no usage or stop notices.

## Build and companion continuity

`npm run build` passed with release public configuration and database placeholders. Build `iI-_Q9jGPcdafAc3x-4kD` generated 110 static pages. TypeScript used a 4,608 MiB heap and matched all 361 source diagnostics by file and code. Changed modules had zero diagnostics. Generated diagnostics totaled 8 versus 8 at baseline.

The paired Mac and build checkout share one APFS volume. Both paths exceeded the applied 10 decimal GB floor plus 12 GiB before the build. The cache preflight reclaimed no cache. The Phase 5 preview remains staged at `/private/tmp/estio-phase6-gate.M9xeYt/phase5-next`.

| Sample (UTC+02) | Build volume free bytes | Companion volume free bytes |
| --- | ---: | ---: |
| Before build, 20:56:36 | 27,025,817,600 | 27,025,817,600 |
| Peak disk use, 21:01:15 | 20,382,789,632 | 20,382,789,632 |
| After build, 21:01:54 | 22,535,434,240 | 22,535,434,240 |

Before, during and after the build, both editions had zero paid holds and zero settlements in the preceding hour. Estio had no paired device. The same Substo Companion 77 process kept Setup 14 applied and processing enabled. It reported 27.5, 27.1, 22.5 GB free across the three samples. Signed-in readiness remains open.

## Handoff

The checkout stays active with a keep decision. Drain Companion 77 before migration. The fixtures reject unsupported claims and legacy project lease access, and accept Companion 83's project and maintenance capabilities. Start 83 only after the server rollout and verify a fresh heartbeat with the required capabilities. The new admission check can probe Claude independently of the Location order. Keep the upgrade on hold while that probe is disallowed.

The release owner deploys only from the clean canonical tip in `~/Projects/Estio-release` with `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh`. Production deployment, the companion upgrade, signed-in checks and the owner's multi-day quality acceptance remain open. No provider calls ran for integration.
