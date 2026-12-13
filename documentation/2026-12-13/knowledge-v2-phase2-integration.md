# Knowledge v2 Phase 2 A–F integration

The candidate starts at `98a72fd8`. Git verified that it contains Group F through `3277f68e` and the fetched release tip `95499c8e`. The rehearsal used the database serving the Phase 1 release `59418892`. Estio's public endpoint returned the recorded Phase 1 build ID. The Substo public version request was unavailable. The T3 worktree is registered and uses the canonical checkout's dependency symlink.

## Recovery

An inactive restore now checks the archive and the original installation's current primary in separate read-only connections. The drill checks both an inactive Phase 2 archive and a pre-Phase-2 archive at their original schema revisions. A missing live service and a newer activation both block inactive recovery. After activation, the journal replay verifies the authenticated head before the PostgreSQL target can serve. [Recovery runbook](../knowledge-erasure-recovery.md)

The disposable fixtures use PostgreSQL 17 with pgvector and a fake HTTPS S3 store. The production Studio adapter admits an ordinary readiness read and job claim with zero erasures and the journal disabled. A durable installation record blocks the same operations and an unchecked backup when the configuration is absent. The journal replay test restores an older archive, applies a newer authenticated entry and checks that no Studio row contains the original marker. Stale and tampered journal views fail. [Recovery fixture](../../studio/tests/knowledge-erasure-storage.test.ts)

## Production rollback rehearsal

All 19 pending migrations ran in ledger order, from `20261219220000` through `20261219238000`. One outer transaction ended in `ROLLBACK`. It used a two-second lock timeout, ten-second statement timeout and twenty-second idle transaction timeout.

Earlier attempts hit lock contention at the Group E change-notice foreign key. PostgreSQL reported a deadlock on the old paste-run reference. The successful outer transaction reserved the paste-run and job locks with `NOWAIT` before applying the first migration. This rehearsal reservation took no blocking wait and ended at rollback. The migration files were applied as written. Fresh connections verified rollback after each attempt.

| Check | Result |
| --- | --- |
| Prisma migration ledger | 225 rows before and after, with the same checksum digest |
| Studio schema | Relation and constraint digests matched before and after |
| Data count parity | 329 Statements, 345 revisions, 420 evidence rows and 420 anchors before and after |
| Saved quote parity | 420 snapshots, zero mismatches |
| Excerpt addresses | Zero mismatches |
| New answer turns, owner decisions and Library deletion receipts | Zero |
| Inactive readiness | Readiness schema 29, successful readiness check, zero journal installations and zero erasure requests |

## Release checks

- 301 focused tests passed, including 53 Knowledge screen tests and a disposable Chrome keyboard and reconnect fixture.
- The disposable PostgreSQL 17 and pgvector routing suite passed, including embedding generation, Review, and both paste-worker races. The optional live agent and on-device hybrid evaluations were disabled.
- The Studio schema and recovery suites passed. Two staged-creation tests skipped in the base schema suite and passed in the routing suite.
- The repository TypeScript check reported 361 diagnostics outside files changed since the serving release. It reported zero diagnostics in changed files.
- The full release-settings build passed with local database placeholders and generated 110 static pages. Build `gVDjMeDspMJ0Pi4pu5urU` reported the existing protobuf dependency warning. Next skipped type validation as configured. The separate TypeScript check supplied the diagnostics above.
- The task checkout and the companion home share the APFS volume. Preflight measured 33.80 GB free against a 32.88 GB threshold. The lowest observed free space was 25.69 GB at build exit. A follow-up measurement showed 30.07 GB free. The disposable test databases were stopped and removed before the build.

Signed-in desktop and mobile acceptance, live provider evaluation, companion reconnect on a real device, physical retention, archive expiry and a live journal restore remain unverified. No deploy, journal activation, production erasure, companion restart or paid provider call was made.
