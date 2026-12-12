# Knowledge v2 Phase 1.1a production rehearsal

On 2026-12-12, a direct production PostgreSQL session included the exact migration within a repeatable-read transaction. The lock timeout was one second. The statement timeout was ten seconds.

| Check | Result |
|---|---:|
| New tables before the migration | 0 |
| New tables inside the transaction | 3 |
| New tables with row-level security | 3 |
| Validated constraints on the new tables | 30 |
| Foreign keys on the new tables | 12 |
| Foreign keys directly to Location | 3 |
| Enabled history triggers | 6 |
| Rows in each new table | 0 |
| New tables on a fresh connection after rollback | 0 |

Legacy Knowledge aggregate counts and the Prisma migration ledger matched before and after the migration inside the transaction. They also matched on a fresh connection after `ROLLBACK`.
