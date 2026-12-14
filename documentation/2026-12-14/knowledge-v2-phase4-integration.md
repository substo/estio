# Knowledge v2 Phase 4 integration

14 December 2026. The release base was `d8b977ff645a0ca830abbec3fd3e552432cb75f4`. The clean build input was `cd4027eeb151adde181029abf08894caf517fdf1`. It includes the three Phase 4 implementation commits and the Phase 5 plan. The integration also enforces restricted source bindings on legacy direct import results and the direct status line.

## Test results

- 144 focused TypeScript tests passed across the Library, Review, bell, evidence, companion, worker and routing suites.
- One invocation of `scripts/test-studio-ai-routing.sh` ran on disposable PostgreSQL 17 with pgvector. Its 112 existing TypeScript tests, SQL checks and races passed. The new server-helper test initially hit missing Prisma columns in the synthetic CRM schema. After the fixture correction, a targeted replay of the SQL setup and the server-helper test passed. The watch wrapper and optional live evaluations stayed off.
- The [server-helper test](../../studio/tests/knowledge-phase4-server-results.test.ts) executes the Library result, scoped Review, bell delivery and saved bell result queries through Prisma. An authorized member can read shared direct and channel effects. Private records, restricted bindings, a different edition and a different Location block that access.
- Whole-project TypeScript used a 4,608 MiB heap. The candidate and `da9a59c1` each had 361 source diagnostics. The baseline also had eight generated diagnostics. Ten existing TS7016 hashes reflect the shared dependency path in unchanged SIMRelay files. File and diagnostic-code counts match the baseline.

## Production migration rehearsal

The ledger had 246 entries and no unfinished migration. The checksum for `20261219240000` matched. The ten pending files ran in release order, from `20261219241000` through `20261219250000`.

The rehearsal used one rollback transaction. It took affected table locks with NOWAIT and used short lock, statement and idle transaction timeouts. It finished in 23.96 seconds, including verification on a fresh connection. Phase 3 previously encountered lock contention. Table and index changes, triggers and backfills still need locks during the owned migration.

| Check | Result |
| --- | --- |
| Schema and ledger | Fresh schema fingerprints and all 246 ledger rows matched. |
| Knowledge data | 337 Statements, 356 revisions, 431 evidence rows, 431 anchors, 378 excerpts, 378 addresses, 27 answers and two owner decisions matched. |
| Historical citations | All 431 exact quotes matched their evidence and stored SHA-256 inside the rehearsal and after rollback. |
| Grants and usage | Production had zero historical grants. Disposable checks exercised four legacy grants. New run usage and stop notices each had zero rows in production. |
| Source privacy and erasure | Readiness schema 29 passed. The new raw source tables and query function denied anonymous, authenticated and service roles. Erasure readiness remained inactive. The request and installation tables stayed empty. |
| Production backfill | No channel associations or completed source cursor rows qualified. No old watch item maps remained in subject source cursors after the rehearsal. |

A disposable backfill fixture recovered one saved association with current approval and the matching grant. It excluded a binned record and a mismatched video ID. The matching Library record kept its existing payload. The backfill did not queue learning.

## Build and device readiness

`npm run build` passed with release public configuration and database placeholders. Build `G39dWJYMg8EddUteVsGXY` generated 110 static pages. Next reported the existing dependency and Browserslist warnings. The separate compiler comparison supplied type coverage.

The build checkout and companion home share one APFS volume. Both paths reported the same free space. The applied floor was 10 decimal GB. The prebuild check exceeded the required 22,884,901,888 bytes with 12 GiB of headroom. It fell below the default advisory threshold of 32,884,901,888 bytes. The cache preflight deferred unverified checkouts. The previous task build was preserved in the private gate directory for the clean build.

| Sample, local time UTC+02 | Free bytes on both paths |
| --- | ---: |
| 16:00:25 before build | 30,591,447,040 |
| 16:04:00 peak disk use | 22,987,730,944 |
| 16:05:27 after build | 24,519,729,152 |

Read-only checks showed zero paid holds and zero settlements in the preceding hour on both editions. Estio had no paired Mac. Substo reported the same recent companion 77 process before, during and after the build. Processing was on with Setup 14 applied. The report showed Source Assistant 1, synthesis 2, both CLIs authenticated and ready, and no local processing block. The reported disk reading went from 30.6 to 24.5 decimal GB. Signed-in Devices, AI Settings, and Source Assistant acceptance stays open on both editions.

## Release handoff

The integration is a fast-forward from `d8b977ff`. The built tree and the evidence commit differ only in this report. The phase tracker remains with its owner.

The pending ledger confirms that the Phase 3 release base is still awaiting migration. The installed companion remains 77. The optional source-intake marker fits the pending companion 78 release. The existing budget capability gate keeps older companions out of those new jobs. Use the integrated companion 78 artifact only after the server migration and API deploy, once the device is idle. No new companion version is required.

Production deployment, the companion upgrade, a signed-in Library and player check, and connected-channel acceptance remain open. The shared task checkout stays active.
