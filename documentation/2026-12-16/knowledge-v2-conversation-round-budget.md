# Knowledge v2 Phase 5.4 scheduled conversation replay

16 December 2026. Local Mac candidate. The replay uses the existing 33-turn synthetic suffix. Its first whole exchange contains two assistant turns of 1,528 and 2,548 UTF-8 bytes. The earlier acceptance report records a stop on the first two turns of the original suffix. [Scheduled import evidence](knowledge-v2-natural-conversation-check.md)

## Why the estimate missed the stop

The earlier 86,087-token simulation used eight model requests. Its route issued 28 searches and 11 full reads. The later Codex comparison made 14 searches and 28 full reads, plus two thread reads and three outline reads. All 47 operations were reads. The native receipt recorded 182,762 input tokens, including 161,542 cached input, and 701 output tokens. The aggregate was 183,463 tokens against a 96,000-token limit. The run allowance debit was 12,000,000 tokens. The report did not identify the model, number of model requests, read order or content returned by each operation. [Earlier simulation](../2026-12-15/knowledge-v2-companion-93-scheduled-comparison.md) · [Native receipt and operation counts](knowledge-v2-natural-conversation-check.md#what-happened)

The synthetic replay reconstructs the operation counts and injects the recorded native receipt into the real Codex parser. The earlier estimator uses one token per four bytes and 450 units of framing per round beyond the captured prefix. The comparison budget charges the prompt, schemas and carried history on each round. It uses one unit per three serialized UTF-8 bytes and 6,000 units of framing per round. It also charges the scheduled tool arguments as estimated output and reserves 2,500 units for additional output. These runs test the effect of full reads, grouping and framing on the same fixture. Provider telemetry supplies the only observed native count.

## Mac comparison

The scheduled comparison reuses the Library round budget. It permits up to seven tool calls and reserves a round for staging while coverage is unfinished. The prompt groups known independent reads in one retrieval batch when they fit. A focused search can fetch exact full revisions in the same request. The Mac still sends the individual reads through the device lease. It keeps existing pagination, full Statement metadata and evidence references. [Agent handler](../../lib/studio/companion/knowledge-agent.ts) · [Round budget](../../lib/studio/companion/knowledge-comparison-context.ts) · [Scheduled comparison](../../lib/studio/companion/knowledge-conversation-comparison.ts)

The estimator can stop a lease early. Native usage still controls final acceptance, including cached input counted once. Existing approval rules, exact citation checks, device scope and cursor commits run through Studio. Recovery strategy stays at 4. A saved stop for the same exchange stays in force.

## Replay results

The recorded-count baseline uses 13 scripted model requests, including final status. On the same traffic, the earlier formula estimates about 126,500 input tokens. Conservative framing estimates about 228,200 input units. These estimates bracket the reported input of 182,762 for different, live traffic. They also show that the earlier under-limit simulation assumed a smaller full-read workload.

The single-batch plan uses one call to open, one to retrieve and one to stage. A fourth model request returns the status. The retrieval call groups 14 expanded searches and two outline requests. Opening supplies the first outline and both thread pages. The fixture checks all 28 full results in order against the separate-read replay. It reconstructs previously delivered revisions from their references and compares the full text and evidence references.

| Synthetic replay | Scripted model requests | Framed input units | Injected native total | Result |
| --- | ---: | ---: | ---: | --- |
| Recorded counts, separate full reads | 13 | 228,270 | 183,463 | Refused by native limit |
| Same plan with the round guard | 7 | 96,804 | 60,400 | Guard refused coverage |
| Single retrieval batch, exact limit | 4 | 73,457 | 96,000 | Accepted |
| Single retrieval batch, excess | 4 | 73,457 | 96,001 | Refused by native limit |

The single-batch estimate totals 78,631 units with 2,674 units for emitted tool arguments and a 2,500-unit output reserve. The bound includes the final status round. At the exact limit, Studio saved two revisions and two additions as pending under Ask first. All four saved quotes reopened exactly. The parent advanced after commit. A restarted collector processed the other 31 turns in order. An unchanged scan queued no comparison and added no changes. The over-limit and guarded cases published zero changes and kept the cursor fixed. Each next check refused the saved stop before dispatch. The fixture recorded zero paid usage.

The guard can refuse a large lease earlier than native usage would. A refused response blocks coverage. Scripted requests establish a feasible read plan for this synthetic exchange. Natural model choices and native usage for the new plan still need observation. Keep the existing strategy 4 stop in force during integration review. [Disposable watch fixture](../../studio/tests/knowledge-conversation-watch.db.test.ts)

## Verification

The scheduled watch regression passed on disposable PostgreSQL 17.10 with pgvector 0.8.0. The fixture refreshed its synthetic heartbeat during continuation to stay inside the 90-second device readiness window. All 56 focused tests passed, including the populated Library replays. Strict TypeScript passed for the changed entries and their imports. Git diff checks passed.
