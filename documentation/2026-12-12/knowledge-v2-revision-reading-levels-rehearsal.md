# Knowledge v2 Phase 1.2 production rehearsal

On December 12, 2026, direct production PostgreSQL ran the forward migrations through slice 1.2 inside a repeatable-read transaction. The session set a one-second lock timeout, ten-second statement timeout and fifteen-second idle transaction timeout. It copied the baseline, checked deferred constraints, repeated the copy and rolled back.

| Check | Result |
|---|---:|
| StatementRevisions before copy | 0 |
| Projected Statements | 308 |
| Projected StatementRevisions | 308 |
| Revisions with saved headline and bullets | 40 |
| Revisions with no saved level content | 268 |
| Legacy revisions with saved sentence spans | 0 |
| Projected citations | 347 |
| Verified citation positions | 25 |
| Unverified citation positions retained | 322 |
| Differences across the six reconciliation checks | 0 |
| Prisma migration ledger rows | 213 |

The reader gate returned false. The native validation trigger was initially deferred. The service role had no direct execute grant on the native validator. After rollback, a fresh connection confirmed that the schema definitions, legacy rows and Prisma ledger matched their initial fingerprints.
