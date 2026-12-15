# Scheduled Knowledge comparison convergence

15 December 2026. Comparison baseline `e9727d40`. Tests use synthetic orchard data, a scripted Codex JSONL transport, the real Unix-socket MCP broker and a disposable database.

## Reproduction and change

Both fixtures collected nine turns, totaling 11,280 UTF-8 bytes. The largest turn was 2,548 bytes. One fixture had three exchanges and four user turns. The other put the same text in one indivisible exchange.

Before the change, both fixtures exhausted the read allowance after 19 calls against long topic summaries. Neither saved a receipt or advanced the position. The final regression uses shorter summaries and the recorded search, outline, section and proposal order after source paging. It exercises a late refusal after staging proposals.

Scheduled comparisons now group related claims after reading the whole source. They use focused searches, reuse evidence and batch up to four searches or full Statement reads per model request. The broker returns one budget snapshot per batch. Every read still uses a tool slot and passes through the existing device checks. A failure stops the batch. Completion requires the model to resolve failed and unserved reads.

The guide budgets reads and writes across unresolved groups and asks the model to plan for coverage before the deadline. The 96,000-token and 300-second limits still apply. The private recovery record preserves the narrowed exchange limit. A single exchange stopped by the previous strategy gets one attempt under the new strategy.

## Verification

| Exchanges | Script | Model calls received / successful | Device reads | Argument bytes | Result bytes |
|---|---|---:|---:|---:|---:|
| Three | Legacy order | 35 / 34 | 31 | 6,777 | 54,850 |
| Three | Grouped | 15 / 15 | 18 | 8,864 | 34,070 |
| One | Legacy order | 35 / 34 | 31 | 6,777 | 54,883 |
| One | Grouped | 15 / 15 | 18 | 8,864 | 34,103 |

These are serialized MCP argument and result bytes. Grouped retrieval saved 18,693 bytes in total per fixture despite the larger arguments. The grouped runs staged coverage with at least 28,759 context bytes left. That figure is the broker estimate.

The grouped script saved four Ask first proposals with exact quotes for each fixture at the 96,000-token boundary. The hosted receipt advanced the position. An unchanged scheduled replay added no comparison or proposal. The 96,001-token case preserved its reported usage and withheld completion. Its position stayed fixed. The test recorded zero paid usage.

All 135 disposable routing tests and SQL assertions passed on PostgreSQL 17.10 with pgvector 0.8.0. All 65 focused tests, strict changed-module TypeScript and `git diff --check` passed.

The script chose the groupings and retrieval steps. It injected the native usage totals. Live model choices, cumulative token usage and completion time remain unverified. The candidate uses the existing hosted device contract and requires a Companion update only.

[Disposable scheduler and broker fixture](../../studio/tests/knowledge-conversation-watch.db.test.ts)
