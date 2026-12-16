# Knowledge 4.6 Library comparison on Companion 100

Companion 99 hit the 96,000-token lease with one speech segment in each live test. The 19-minute attempt used 108,199 input tokens, including 91,343 cached, and 290 output. The 40-minute attempt used 96,451 input, including 84,773 cached, and 371 output. The dense attempt used 147,158 input plus output in total and staged four proposals. Both cursors stayed at zero. [Live receipts](knowledge-v2-video-rollout.md#explicit-destinations-and-limits)

Companion 100 uses the local Library prompt `studio.knowledge-library-comparison.v1`. Its three tools open the whole current section and outline, batch Knowledge searches and full reads, then stage supported changes and coverage. Extra rounds can read more evidence or fix errors. The model receives the delivered speech or slide text, native positions, timed context and pending leads. Full target reads carry exact revisions. Related timing text cannot serve as the cited part.

The Companion uses the existing device lease protocol `knowledgeLibrarySectionsVersion: 1`. The usual device commands still enforce the source revision, destination and requester. The existing completion transaction verifies coverage and applies the saved Automatic or Ask first rules. The Companion requires native usage before handing a staged checkpoint to that transaction. The 96,000-token limit counts cached input once, and paid funding is zero.

## Synthetic native replay

| Fixture | Companion 99 reference | Grouped MCP calls | Estimated cumulative input | Fixture output |
| --- | ---: | ---: | ---: | ---: |
| 19-minute pattern, one segment and three searches | 108,199 input | 3 | 27,100 | 290 |
| 40-minute pattern, one segment and empty scope | 96,451 input | 3 | 25,229 | 371 |
| 40-minute dense pattern, four proposals | 147,158 combined | 3 | 29,464 | 400 |

The fixture sends JSONL through the real native adapters and uses the private MCP socket with a scripted device endpoint. It compares a legacy six-call or ten-call envelope with the grouped turn. The estimate charges the full instructions, MCP schemas, prompt and accumulated tool requests and results on every model round, including the final round. The proxy uses one token per three serialized bytes. It retains the unexplained legacy input per round as CLI and framing overhead, with a floor of 2,920 tokens. This floor rounds up a quarter of the smaller live uncached input. The dense reference uses reported input plus output as an upper bound on input. The 40-minute empty fixture uses a six-call replay because the live evidence gives usage and scope without the exact tool sequence.

These figures are fixture estimates. The script chooses the queries, reads and proposals and injects usage receipts. Live model choices, cumulative usage and latency on Companion 100 remain unmeasured.

The Codex fixture checks exact corrected text, full revisions, all four proposal receipts and a reasoned skip. It rejects a 96,001-token receipt after staging. A new attempt opens the same first part, recovers a failed search and refuses to stage a stale target revision. The Claude fixture verifies the isolated inventory and cached input accounting. [Native fixture](../../lib/studio/companion/knowledge-library-comparison.test.ts)

## Verification

All 122 focused tests passed. Strict TypeScript passed for the changed modules, and the Git diff check passed.

The disposable PostgreSQL fixture rejected a single-segment overage and charged 108,489 tokens to its original lease. The cursor stayed at zero. The Jobs retry command reopened the same corrected part on the same job. The earlier lease could no longer complete it. The fixture read the full approved Statement at the exact search revision, saved the corrected quote and replayed the same receipt without a duplicate effect. It verified zero paid attempts and reservations. [Database assertions](../../studio/tests/knowledge-video-allowance-assertions.sql)

## Recovery

With a compatible Mac and remaining allowance, the authorized admin can use **Studio → Jobs → Retry** on the failed comparison. Retry keeps the existing destination and starts at its first unfinished section. If the run allowance is exhausted, the original requester can use **Renew allowance** for that binding. This is a separate authorization with zero paid funding. [Allowance contract](../2026-12-15/knowledge-v2-video-allowance-renewal.md)
