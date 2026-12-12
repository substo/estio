# Knowledge v2 Phase 1.5a production rollback rehearsal

On December 12, 2026, a repeatable-read transaction applied the paste proposal migration with a five-second lock timeout and a 120-second statement timeout. It checked the schema and counts, then rolled back. Fresh read-only connections measured the baseline and verified the rollback.

| Check | Before | In transaction | After rollback |
| --- | ---: | ---: | ---: |
| Migration ledger rows | 219 | 219 | 219 |
| Paste runs and section receipts | 0 / 0 | 0 / 0 | 0 / 0 |
| Statement and quote anchor rows | 0 / 0 | 0 / 0 | 0 / 0 |
| Proposal and anchor columns added by 1.5a | 0 | 5 | 0 |
| Paste receipt anchor function | Absent | Present | Absent |
| Knowledge v2 reader gate | Off | Off | Off |
