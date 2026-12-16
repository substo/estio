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

## Integration on 16 December

The clean task checkout merged release `6fe95c99` and the Knowledge changes at `6eca3384`. Product commit `af0b0888` keeps the existing device protocol. The incoming release did not change the Companion, the routing contract or the migrations. This update needs no new database migration or web cutover.

The integrated code passed 46 repeat tests for the agent, tool contracts, conversation comparisons and Library comparisons. The full `npm run build` passed and generated 108 static pages. Task build `cRJdmdOdHc-u95wr1fY_d` retained the existing protobufjs warning. This identifier belongs to the test build. The release guard and public HTML identify the serving build separately.

| Shared volume | Free bytes |
|---|---:|
| Before build | 28,539,244,544 |
| Lowest sample | 19,908,263,936 |
| At build exit | 21,498,966,016 |

The idle task compiler cache released 3,659,931,648 bytes. The task build and previous preview remain available. Companion 99 checked in before and after the build with the same pairing, both admitted CLIs, local E5 and zero active leases. The read-only retry check found exactly two current destinations. Both jobs were still at the original first segment and had zero paid funding.

## Live retry

The existing deployment finished on blue at `6fe95c99` with public build `EEByyI6gOhqSLiTfE6Bld`. The guard, canonical build, HTML and version endpoint agreed. Web health and the hosted workers passed. The coordinator then pushed and verified the fast-forward to `6bd0f6ca`. The clean canonical checkout advanced to that exact tip. The Mac restarted while idle at 06:11:11 UTC. Its heartbeat confirmed Companion 100, both startup checks, Setup 14 and E5.

At 06:11:42 UTC the temporary AI order changed from version 69 to 70. The only Knowledge candidate was Codex. Both retries queued in a rollback rehearsal. An independent check confirmed the original two failed jobs and their positions. The supported Jobs retry then queued those same two jobs in a single transaction. There was no second renewal, new destination or transcript correction.

The first short-video segment saved its receipt at 54,427 tokens. The previous attempt used 108,489 tokens on this segment. At 06:43 UTC, 13 distinct section receipts covered all of the first 51 speech segments. Six sections had effects and seven recorded a reason for no change. Four lease overruns split the unfinished interval and retained the earlier receipts. The first 13 citations all matched their excerpts and the exact positions in the corrected revision. One used “Mobbin”. These are interim observations.

## Unlink and retry

At 07:00 UTC, the shorter video stopped on speech segment 76 after saving 18 sections. The job added seven Statements, updated one and confirmed two. The 16 citations matched the saved excerpts and source positions. Two included the corrected spelling. The 28 leases used 2,550,671 tokens. The final attempt reported 116,679 tokens across eight searches, twelve Statement reads, a source read, an outline, a proposal and completion. The next [populated-subject test](knowledge-v2-library-comparison-companion-101.md) targets these reads.

The owner unlinked the shorter record at 07:37:29 UTC. The binding had a revocation timestamp. Do not restore that link or resume this job. The original source and previous Knowledge remain available by design.

A signed-in, read-only browser check reproduced two stale rows. Subject settings listed the item under Accepted sources with “Unlinked · 16 excerpts” and a Relink button. The heading said “Knowledge settings”. The Library page showed the previous destination with “Learning stopped” and a separate “Extract takeaways” control. No buttons were activated.

### Longer video at 08:01 UTC

The Mac missed its lease deadline during section 27. The longer job stopped with `worker_lease_expired`. It had 26 distinct committed sections over speech segments 1–175 of 311. Eighteen sections had effects. Eight recorded a reason for no change. All 74 proposals remained pending in Ask first. The 99 citations matched both their stored excerpts and their exact speech ranges. No slide intake had started.

The 26 closed attempts with reported usage consumed 1,272,568 tokens in total. The expired attempt had no reported usage. The paid ledger showed zero reservations during these tests. The retry did not change the original transcripts. Both test jobs had stopped. The original AI order was restored at version 71. A subsequent read confirmed an exact match to the prior settings after two connection timeouts.

### Longer video completed

The existing job returned to the queue with its 26 receipts intact. The coordinator submitted no manual retry or allowance renewal after the lease expiry. A fresh check confirmed that only the 40-minute video still had an active destination. The temporary route at version 72 allowed only Codex for Knowledge. The job resumed at speech segment 176.

At 08:54:32 UTC on 16 December, the Mac finished the last slide section. Both jobs succeeded. All 60 section IDs and completion leases were distinct within their parts. Each section had either a saved effect or a reason for no change.

| Part | Source coverage | Committed sections | Sections with effects | With a skip reason | Verified quotes |
|---|---:|---:|---:|---:|---:|
| Transcript | 311 of 311 segments | 41 of 41 | 31 | 10 | 171 of 171 |
| Slides | 35 of 35 slides | 19 of 19 | 15 | 4 | 102 of 102 |

Each of the 273 saved excerpts matched the cited quote and the exact range in the appropriate source version. The original speech, capture, slides and timing still matched the baseline digests. The two jobs recorded **0 added, 0 updated and 215 pending additions**. The test did not approve any proposed changes. Comparing the proposed texts found 212 distinct values. Three pairs had identical wording from different sections and distinct evidence. The test did not merge or delete those proposals. Grouping identical suggestions while preserving their evidence would reduce review work.

Companion 100 recorded 2,175,289 transcript tokens and 1,050,683 slide tokens. These totals count cached input once. All 61 usage reports identified Codex. The one expired lease had unknown usage. One over-limit comparison split the remaining interval automatically. No paid reservations were recorded during the test. The original AI order returned at version 73. A separate read verified the entire original settings payload. No new Knowledge job ran on the unlinked recording.
