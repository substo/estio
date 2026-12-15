# Knowledge 4.6–4.8 release integration

The merge at `877a57a3` retains both `c8718e07` and release `beddd00b`. The Library import uses Form buttons with icons and loading states. Video destination selection remains optional. A URL change clears the destination. The selected path wraps at phone width. The import sends one request when two submit events arrive together.

The auto-merged Library detail retains the citation panel, saved transcript proof, destination controls and Source Assistant. The release parent supplies the surrounding Form styles.

## Checks

- All 155 focused tests passed. Chrome checked the actual Library picker and renewal dialog at 1,280 and 375 pixels. It exercised keyboard focus, a long path, URL reset, one submit request, explicit confirmation and renewal replay.
- Strict TypeScript passed for 58 changed entries. The PostgreSQL 17.10 routing suite passed with pgvector, SQL assertions and 145 Node tests across 19 runs. Coverage includes Subject Bin, legacy import history, destination authorization, concurrent retry, allowance limits, and exact corrected and historical citations.
- A separate disposable rehearsal applied all six migrations inside one bounded transaction. It rolled back the migrations and six synthetic ledger rows. Fresh connections matched the schema and grants and all 160 table digests, including 60 citation snapshots.
- The hosted worker reached its unconfigured state with a loopback-only Prisma URL and handled SIGTERM. The companion stopped at the pairing check in an empty test directory. Both checks ran without providers.
- The no-spend device baseline confirmed Companion 96 was current, idle and processing-enabled. The signed-in rollout checks remain with the coordinator.

## Production rollback rehearsal

A read-only check matched all 276 applied migration checksums. The six pending migrations then ran in order inside one bounded transaction. It ended with an explicit rollback in 2.179 seconds. The rehearsal preserved the legacy import rows and verified that the new allowance table denied direct authenticated reads. It created no allowance grants.

Fresh connections matched the Studio schema, privileges, migration ledger and 102 Knowledge tables. All 347 saved citation quotes and hashes matched before, during and after the rehearsal.

## Build volume

The required prebuild reserve was 22,884,901,888 bytes on the shared volume. The canonical inventory initially measured 18,563,637,248 bytes free after its preflight. It deferred the retired cache due to an unrelated Next server.

The corrected process check uses the kernel-reported working directory, Git identity and open files to identify a server in a separate project. Unknown processes and any Estio reference still defer cleanup. The 27 closeout tests passed. The cache plan verified the retired checkout before apply. Apply freed 4,121,808,896 bytes. It left 22,772,621,312 bytes free. The local database fixtures were removed after use.
