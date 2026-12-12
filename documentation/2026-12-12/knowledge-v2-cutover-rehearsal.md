# Knowledge v2 cutover rehearsal (slice 1.6)

Date: 2026-12-12. Target: production database, one direct connection, one transaction that ended with ROLLBACK. Output holds counts only.

## What ran

1. `BEGIN`, local lock and statement timeouts.
2. Migrations `20261219214000`, `20261219215000` and `20261219216000` applied inside the transaction (ledger stayed at 211 outside it).
3. `scripts/knowledge-v2-cutover.sql` with `-v nested=1`, then `ROLLBACK`.
4. Fresh-connection check after the rollback.

## Run 1: without `allow_open_updates`

The script refused to run: 20 legacy update proposals are still open (17 add, 3 revise, 1 subject). Apply or dismiss them in the review inbox first. After cutover the legacy apply path is closed (KW001). The refusal is the intended safeguard.

## Run 2: with `allow_open_updates=1`

| Metric | Before (legacy) | After copy (in transaction) |
| --- | --- | --- |
| Insights / Statements | 308 | 308 |
| Revisions | 308 | 308 |
| Citations / Statement evidence | 347 | 347 |
| Quote anchors verified | n/a | 347 |
| Quote anchors unverified | n/a | 0 |
| Excerpts | 367 | n/a |
| Entity links | 10 | 10 versioned |
| Takeaway links | 0 | 0 versioned |
| Approved current | 50 | 50 approved |
| Reader gate | 0 | 1 |

Statements by status after copy: approved 50, pending 200, rejected 44, superseded 14. Verification (baseline differences, heads, citations, anchors, link counts) all passed. Locations locked: 1.

## After ROLLBACK (fresh connection)

Statements 0, gate 0, ledger 211, no new tables or admission functions. Nothing persisted.

## Findings

- Entity and takeaway links are carried by `studio_knowledge_copy_baseline_links()`. Without it, 10 entity links would be lost. Takeaway links are 0 in production.
- The 20 open legacy updates need an owner decision before the real cutover.
- The real cutover needs owner approval. Companion 71 restart is the owner's decision.
