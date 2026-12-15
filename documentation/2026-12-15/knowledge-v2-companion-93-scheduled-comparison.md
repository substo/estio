# Companion 93 scheduled Knowledge comparison

15 December 2026. Local Mac candidate for Knowledge 5.4. Companion 92 stopped at 135,595 tokens on the first two turns. It made 44 reads and saved no proposals or coverage. The saved position did not advance. [Production report](knowledge-v2-companion-92-live.md#automatic-comparison)

Scheduled Codex comparisons use a short base instruction file with the existing Knowledge workflow instructions. The public Codex 0.177.3 catalog includes a 25,959-byte Sol 6.2 coding template. The driver would carry that template into each model request when it uses that default. The release trace did not identify the model. [Codex model catalog](https://github.com/openai/codex/blob/rust-v0.177.3/codex-rs/models-manager/models.json), [Codex configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference)

A grouped search can request its full Statement revisions in the same round. The broker reads each hit through the existing device lease and revision checks. It returns full revisions without duplicate previews and counts every read against the operation allowance. A failed full read and any unserved reads must resolve before coverage can complete. The scheduled tool schema carries conversation and approved evidence fields. The hosted commit still checks authority, exact citations and approval. The limits remain 96,000 tokens, 300 seconds, 12 model tool requests and 60 underlying operations. Cached input counts toward the token limit.

Strategy 4 lets the next normal scheduled check retry the whole exchange stopped by strategy 3. It keeps the saved position and narrowed window. A strategy 4 budget stop prevents a repeated comparison after restart.

## Disposable verification

The fixture uses a 33-turn suffix. Its first exchange has two assistant turns of 1,528 and 2,548 bytes. The Companion 92 replay performs two thread reads, four outline reads, 28 searches and ten full reads. It reaches no proposal or coverage call. Companion 93 exercises several separate retrieval rounds with broad, repeated and unsuccessful searches. It stages two revisions and two additions with exact quotes under Ask first.

The scripted Codex transport counts the captured prompt and tool inventory, the native base instructions, an allowance for fixed native framing and accumulated tool history. It charges the carried prefix on each model request, including the cached part. The test exercises the actual JSONL parser, Mac broker, scheduler and SQL publication path. It estimates usage and cannot establish the vendor's exact token counts, retrieval choices or latency. Production convergence needs a normal scheduled run.

| Fixture | Model requests including final status | Estimated input | Cached subset | Output | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Companion 92 read pattern | 10 | 157,563 | 135,561 | 1,017 | 158,580 |
| Companion 93 grouped | 8 | 83,735 | 68,109 | 2,352 | 86,087 |
| Companion 93 overage | 13 | 189,048 | 169,151 | 2,467 | 191,515 |

The initial candidate estimated 96,625 tokens. Removing duplicate previews and scoping the comparison schema and workflow instructions brought the replay under the cap. The final candidate used 46% fewer estimated cumulative tokens than the 92 read pattern, with two fewer model requests. The accepted replay advanced the cursor after the hosted commit. After restart it covered the remaining 31 turns and an unchanged check created no comparison. The overage replay published nothing and kept the cursor fixed. The next normal check refused the same exchange before starting another comparison. Paid usage was zero. [Database regression](../../studio/tests/knowledge-conversation-watch.db.test.ts)

All 113 focused tests passed. The PostgreSQL 17.10 and pgvector 0.8.0 routing run passed all 136 tests and SQL assertions. Strict TypeScript passed for the nine changed entries and their imports. `git diff --check` passed.
