# Production evidence and failed comparison usage

15 December 2026, 13:47–13:50 Cyprus time. The canonical checkout was on `756223ab`, build `F6p2NZnBp84ASGcfsXgwH`. All PostgreSQL checks used read-only transactions. Only aggregate counts left the database.

## Saved citations

The check started from the Statement evidence table. All 431 rows had both a snapshot and an anchor under the same Location, Statement, revision and evidence ID. All snapshots matched their anchor quote, position status, source hash and half-open byte range. All 431 quotes passed a fresh SHA-256 check. The length in UTF-8 bytes equaled the difference between the two offsets.

| Source | Snapshots | Source bytes still available | Exact range and source hash |
|---|---:|---:|---:|
| Legacy excerpt | 322 | 322 | 322 |
| Legacy extraction unit | 25 | 25 | 25 |
| Native excerpt | 6 | 6 | 6 |
| Native paste unit | 78 | 76 | 76 |
| Total | 431 | 429 | 429 |

For excerpts, the check used the immutable excerpt bytes. For pastes, it used the version and unit ordinal. For extraction units, it selected the exact review and outline from the sealed evidence record. The [baseline verifier](../../prisma/migrations/20261219205000_knowledge_v2_baseline_reader/migration.sql) independently reconstructed all 25 native anchors, including their source metadata.

Two paste citations belonged to one removed submission. Both retained the matching payload quote and a range inside the recorded version length. One was the original twelve-day Harbour Library quote. The check cannot recompute either range from deleted source bytes. No other citation lacked its unit.

All 16 Ask AI answers with saved claims referenced the correct Location, subject scope, revision and evidence. All 16 matched the snapshot and verified anchor. Eleven referenced an older revision and the removed original. This checks stored references only. Signed-in access and semantic support require separate tests.

## Scheduled learning

The [native accounting regression](knowledge-v2-companion-88-native-accounting.md) in `472cc0e6` tests the CLI parser, broker, scheduler and recovery. The wide run rejected a synthetic 96,001 tokens. Three reduced runs accepted exactly 96,000 each. All 33 turns reached the broker. The simulated model used two searches on each reduced run. Its totals do not predict the live provider's choices.

The production sweep returned zero unconfirmed maintenance actions and woke one conversation watch. At 13:47, the earlier failed comparison still had its original cursor. The retry was eligible at 00:15:58 Cyprus time on 16 December. No new comparison had completed. The check found no channel items, subject maintenance runs or editorial observations to prove the multi-day and connected-channel tests.

## Missing usage on refusal

The [companion](../../lib/studio/companion/knowledge-agent.ts) received usage and raised `knowledge_token_limit` before finalization. A scoped count of the failed comparison at 11:33–11:37 UTC found one metering receipt with elapsed time, zero remaining token allowance and no completion hash. It had no provider, model, input count or output count. The paid limit was zero.

The [lease meter](../../prisma/migrations/20261219247000_knowledge_v2_spending_controls/migration.sql) conservatively exhausts the allowance on that failure. [Jobs](../../lib/studio/jobs.ts) uses the allowance when totals are missing. That protects the budget but cannot establish actual usage. Keep the two measurements separate. Preserve validated provider totals when available on a rejected attempt. Keep the charged allowance, publication refusal, backoff and original cursor intact. Do not infer the missing live totals or backfill them from synthetic results.
