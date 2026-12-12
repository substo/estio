# Knowledge v2 Phase 1.1b production rehearsal

On December 12, 2026, a direct production PostgreSQL 17 connection ran the exact 1.1a and 1.1b migrations in one repeatable-read transaction. The session set a one-second lock timeout, a ten-second statement timeout and a fifteen-second idle transaction timeout. It took the copy's source-table locks before measuring the legacy baseline. It copied twice, validated the deferred constraints and compared both reader branches. The session then rolled back.

## Counts

| Record | Legacy before copy, after copy and after rollback | Projected inside the rehearsal |
|---|---:|---:|
| Takeaways / Statements | 308 | 308 |
| Saved takeaway versions / StatementRevisions | 308 | 308 |
| Approved | 50 | 50 |
| Pending | 200 | 200 |
| Rejected | 44 | 44 |
| Superseded | 14 | 14 |
| Successor links | 4 | 4 |
| Unplaced | 200 | 200 |
| Takeaway reading levels | 41 | 41 |
| Citations / StatementEvidence | 347 | 347 |
| Citations without an excerpt | 0 | 0 |
| Topics | 52 | Shared |
| Topic briefs | 3 | Shared |
| Topic reading levels | 4 | Shared |
| Excerpts | 367 | Shared |
| Subject sources | 15 | Shared |

All six reconciliation metrics returned zero after the second copy. The audit compares keys and values in both directions for Statements, revisions and evidence. The 25 saved extraction units had verifiable positions. The other 322 citations kept their saved data and carry the `unverified` status.

| Other locator type | Unverified positions |
|---|---:|
| Library record | 200 |
| File or code | 79 |
| Conversation | 30 |
| Other saved position | 13 |

## Reader and rollback

The rehearsal compared 1,320 calls across both audiences. It compared each result or SQLSTATE for all stored briefs, takeaways and citations, plus outline and lexical search. All comparisons matched. Public responses exposed zero evidence references or source chunks.

All 14 superseded takeaways remained readable at their saved revisions in both audiences. All 200 pending takeaways remained unavailable through the shared reader. Both branches refused source text for all 215 production Library citations. The disposable fixture read an eligible Library citation as owner and verified public denial. It also checked a matching citation key in two Locations and rejected access to a citation absent from the requested Location.

A fresh connection confirmed that the three tables and the copy function were absent after rollback. The original shared reader definition's execution mode, all legacy audit counts and the 213-entry Prisma migration ledger matched the baseline.
