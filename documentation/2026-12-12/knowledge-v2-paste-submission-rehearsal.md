# Knowledge v2 Phase 1.4a production rollback rehearsal

On December 12, 2026, the production PostgreSQL session applied the paste submission migration inside one repeatable-read transaction. It set a five-second lock timeout, a 120-second statement timeout and a 180-second idle timeout. It confirmed the batch 1 anchor migration in the ledger before applying the new SQL. The session ran schema and count checks, then rolled back.

| Check | Before | In transaction | After rollback |
| --- | ---: | ---: | ---: |
| Migration ledger rows | 217 | 217 | 217 |
| Paste tables | 0 | 3 | 0 |
| Submissions, versions and units | — | 0 / 0 / 0 | — |

A fresh connection checked the schema and ledger after rollback.
