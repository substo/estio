# Knowledge v2 Phase 1.3 production rehearsal (batch 1: slices 1.1a, 1.1b, 1.2, 1.3)

On December 12, 2026, direct production PostgreSQL ran all four forward migrations in one repeatable-read transaction. The session set a five-second lock timeout, 120-second statement timeout and 180-second idle timeout. It copied the baseline, re-anchored the citations, repeated the copy and rolled back. No ID, quote or source text left the database.

| Check | Result |
|---|---:|
| Migration ledger rows before and after | 213 and 213 |
| Knowledge v2 migrations already applied | 0 |
| Legacy insights and citations before | 308 and 347 |
| Projected Statements and StatementRevisions | 308 and 308 |
| Projected citations | 347 |
| Differences across the reconciliation checks | 0 |
| Positions verified at baseline (saved extraction units) | 25 |
| Positions unverified at baseline | 322 |
| Anchor rows after re-anchoring | 347 |
| Verified quote anchors, before and after | 25 and 347 |
| Unverified anchors, with reason | 0 |
| Anchors that cover a whole saved excerpt | 289 |
| Anchors inside a longer saved excerpt | 33 |
| Anchor rows after a repeated copy | 347 (no change) |
| Reader gate | false |

Every legacy quote occurs exactly once in its saved excerpt, so no citation stayed unverified. The reasons that the backfill can record are: no saved quote, no saved source text, quote not found, and quote occurs more than once.

289 of the 322 newly verified quotes equal their whole saved excerpt. Their anchors prove the quote bytes against the immutable saved text. They do **not** prove a timestamp, slide region or line. The anchor row keeps `native_position_verified = false` and the original position stays unverified in the citation snapshot. Only the 25 extraction-unit anchors set it to true.

After rollback, a fresh connection found neither new table, and the ledger still had 213 rows.
