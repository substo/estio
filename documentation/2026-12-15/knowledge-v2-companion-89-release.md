# Knowledge usage and maintenance consent release

15 December 2026. Clean candidate `5270c35c4413b94df27183963cdbd1a22438eca3` descends from the verified release `756223ab`. The current production build at the start of integration was `F6p2NZnBp84ASGcfsXgwH` with Companion 88.

## Combined tests

- [Failed attempts](knowledge-v2-failed-attempt-usage.md) record observed use separately from the token allowance. Historical totals remain unknown. [Native accounting](knowledge-v2-companion-88-native-accounting.md) covers exact-limit success and a one-token overrun.
- [Scheduled comparisons](knowledge-v2-maintenance-consent-verification.md) require a separate membership-bound grant. The previous paste permission grants no outline access. The disposable device case saved usage for an authorized attempt. Revoking the grant denied evidence reads and prevented an old lease from writing a new usage report.
- The final disposable PostgreSQL 17 and pgvector suite passed 135 tests and SQL assertions. Both changes passed their focused strict TypeScript checks. Both standalone starts passed again. The combined run passed 132 focused tests. Its first invocation lacked Node's `--experimental-test-module-mocks` flag. The permission suite could not load until the flag was supplied. No code change was needed.

## Rollback rehearsal

The initial read found 277 ledger rows with no unfinished migrations. All 269 applied files on disk matched. Only `20261219270000` and `20261219271000` were pending. No running job or active conversation lease existed. Both rehearsals used a single rollback transaction with bounded timeouts and immediate lock checks.

The first check compared full-row JSON hashes inside the transaction. An added nullable column changes JSON even if its value is null. The check rejected the changed representation. A fresh connection confirmed the original database state. The second rehearsal compared both full rows and projections of every original field. Only the usage table had different full-row hashes. All original fields matched. Both added columns contained no non-null values. The new permission table was empty. No outline candidate was selected. The live watch still used Ask first.

The second rehearsal checked the new helper privileges, row security and budget debit function. After explicit rollback, a new connection confirmed schema and privilege parity, all 97 existing Knowledge tables, the migration ledger and 431 exact citations. The measured rehearsal and fresh verification took 15.97 seconds.

## Build and handoff

One full `npm run build` on the clean task checkout produced `G5J0qrCZ5bVEPaYGlfSWP` and 110 static pages. The route list included AI Settings, its API and Studio Jobs. The build used public release configuration and loopback database placeholders. Next skipped its own type validation. The existing protobuf and browser data warnings repeated.

The preflight observed an idle paired Substo Mac with Codex and E5 ready. Estio had no paired Mac. Both editions showed zero paid holds or recent settlements. The shared volume had 25,288,896,512 bytes free before the build. Two-second samples reached 16,607,772,672 bytes at minimum and 18,133,262,336 at exit. The applied floor was 10 decimal GB. The previous detached preview retained its ID and manifests. Removing only its verified idle cache reclaimed 3,774,136,320 allocated bytes. The next reading was 22,993,793,024 bytes. Recheck the required 22,884,901,888 bytes before any canonical build.

The server migration and web release precede an idle update to Companion 89. The release sweep can wake the existing conversation watch early. Preserve the existing pairing, original cursor, Ask first policy, reduced batch limit and budget. Observe successful comparisons separately from collection. Check the [live acceptance record](knowledge-v2-companion-88-live.md) before rescheduling its read-only follow-up. No live dispatch, permission change, publication or erasure ran during integration.
