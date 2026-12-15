# Companion 86 and Statement receipt release checks

15 December 2026, Cyprus time. The clean build candidate was `fe2d63d7`. The production guard verified `4c91a9f7` on blue with build `e3Y6DU-mdpbIq_dXf59dq`.

## Release gates

- The runtime, test and migration inputs match `39c64d68`. Its disposable PostgreSQL 17.10 and pgvector 0.8.0 run passed 134 routing tests and the SQL assertions. The simulated CLI and device-command replay cover the earlier Statement foreign-key failure, receipt admission and review, cursor retry and duplicate protection. See the [receipt verification](knowledge-v2-scheduled-conversation-statement-receipts.md).
- All 65 focused tests passed again. Strict changed-module TypeScript, both standalone startup tests and the release diff whitespace check passed. The review found no release regression that required a code change.
- One full `npm run build` passed on the clean committed candidate with release public settings and a loopback database placeholder. Build `N3xSh89jgvwfT4Kyw34x5` generated 110 static pages in 7 minutes 43 seconds. Next skipped type validation and reported the existing protobuf, browser data and webpack cache warnings.

## Production rollback rehearsal

- The only pending migration was `20261219269000`. The 276-row Prisma ledger had no unfinished entries. Every applied migration matched its repository file and checksum, including all 30 rollout migrations. The candidate adds one migration and preserves all deployed migration files.
- There were zero running Studio jobs and zero active leases for the live watch before and inside the transaction. The rehearsal ran only the new migration. It used two-second locks, ten-second statements and a 25-second transaction limit. It explicitly rolled back.
- Read-only predicates resolved the live watch to **Ask first**. Its saved `trust_auto_apply` was false. The source mode was unset and the generic v2 resolver alone returned Automatic.
- All five new helpers denied execution to PUBLIC, anon, authenticated and service_role. Existing privileges matched. A fresh read-only connection confirmed the original Studio schema, privileges, 97 Knowledge tables and migration ledger. All 431 exact citations matched their evidence and quote hashes.

## Build volume and rollout

The worktree and companion home share one volume. The applied floor was 10 decimal GB. The 12 GiB startup reserve required 22,884,901,888 free bytes.

| Sample | Free bytes on both paths |
| --- | ---: |
| Before build | 25,511,145,472 |
| Minimum two-second sample | 16,875,462,656 |
| After build | 18,403,659,776 |

The previous preview `J1lgAs9A2p6_B8ZIUDCmS` remains in the private release scratch directory. Its build ID and file identity matched after the move. Keep the active task checkout. Recheck space before the canonical build. The final sample was below the startup reserve.

After release approval, verify there is an idle window before the watch becomes due. Start Companion 86 with the existing pairing and confirm readiness before the first schedule sweep on the new server revision. Only the release owner deploys from the clean, freshly fetched canonical release checkout with `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh`. Observe the next scheduled check and verify that the saved position advances once. Verify the resulting Review items in a signed-in session.

This gate used simulated providers and recorded zero paid usage. No release deployment, companion restart or job dispatch ran during verification.
