# Knowledge v2 Phase 1.5b production rollback rehearsal

On December 12, 2026, one repeatable-read transaction applied the 1.5a paste proposal migration and then the 1.5b atomic apply migration. It used a five-second lock timeout and a 120-second statement timeout. It checked the schema and counts, called the new writer once with the gate off, then rolled back. Fresh connections measured before and after. The 1.5a migration is not yet deployed, so both ran in the same transaction. Only counts and schema appear here.

| Check | Before | In transaction | After rollback |
| --- | ---: | ---: | ---: |
| Migration ledger rows | 211 | 211 | 211 |
| Statement, quote anchor and paste section rows | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| 1.5b tables (changes, effects, links, overview stamps) | 0 | 4 | 0 |
| 1.5b functions (apply, section, undo, stamp, barrier, head source) | 0 | 6 | 0 |
| Legacy writer barrier triggers | 0 | 5 | 0 |
| Writer call with the gate off | n/a | Refused with KW002 | n/a |
| Knowledge v2 reader gate | Off | Off | Off |
