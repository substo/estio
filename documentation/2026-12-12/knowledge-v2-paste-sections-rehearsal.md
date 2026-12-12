# Knowledge v2 batch 2 production rollback rehearsal

On December 12, 2026, one repeatable-read transaction applied the paste submission and section migrations. The lock timeout was five seconds. The statement timeout was 120 seconds. The transaction checked the schema and counts, then rolled back. A fresh read-only connection checked the ledger and schema after rollback.

| Check | Before | In transaction | After rollback |
| --- | ---: | ---: | ---: |
| Migration ledger rows | 217 | 217 | 217 |
| Paste tables | 0 | 5 | 0 |
| Submissions, versions, units, runs and section receipts | — | 0 / 0 / 0 / 0 / 0 | — |
| Legacy Knowledge reader | Active | Active | Active |
