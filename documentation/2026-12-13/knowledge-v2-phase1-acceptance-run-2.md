# Knowledge v2 Phase 1 production acceptance, run 2

Run on 2026-12-13 UTC for tracker row 1.9. The public version endpoint reported build `8DL01plGndjBGAGFPfOTL` (release `053872cd`). SQL confirmed the v2 reader gate and the active paired Mac reported `studio-companion-73` with paste protocol 2.

Run 2 used the new subject `Knowledge v2 acceptance test 2` (`3c171603-6594-4ae9-acc2-560cbf873caf`). Studio's scoped SQL commands handled creation, setup, paste intake and settings with the paired Location owner's membership. The test kept the run 1 subject in place. Browser rendering, keyboard interaction, mobile, dark mode and link clicks were outside this agent run.

## Results

| Step | Result | Production evidence |
| --- | --- | --- |
| 1. Set up and retry | Fail | Both setup jobs failed after the agent called the proposal, source suggestion and completion tools. The first acceptance command refused the failed outline. The retry produced a new outline but also failed. Zero topics applied. Four suggestions stayed new and zero watches registered. |
| 2. Base | Fail | The job exhausted five attempts. Zero proposals, Statements, headlines, bullet lists, full texts, evidence rows, quote anchors or notifications. |
| 3. Identical paste | Blocked | There were no base Statements to test deduplication against. |
| 4. Paraphrase | Blocked | There were no base Statements to confirm or compare. |
| 5. Plus two | Blocked | The base never loaded, so the two-add and unchanged-head checks had no baseline. |
| 6. Correction, Undo and replay | Blocked | There was no F9 head or revision to correct or undo. |
| 7. Conflict | Blocked | There was no current F8 statement to contradict. The combined conflict and independent add case did not run. |
| 8. Skip | Blocked | There was no pending conflict to dismiss. The paired owner had no decision-maker designation. |
| 9. Ask first | Fail | The settings command saved `ask` and the reader returned it. The fourth attempt called Add and completion. The job still exhausted five attempts with zero pending or applied changes. |

## Base fact mapping and citations

The base paste matched the fixture byte for byte. It saved no Statement heads. Each expected fact has zero Statement IDs.

| Fact | Expected subject | Statement IDs |
| --- | --- | --- |
| F1 | Estio edition and single Next.js codebase | None |
| F2 | Generic Substo edition | None |
| F3 | Location as a business with a team | None |
| F4 | CRM and Studio in each edition | None |
| F5 | CRM scope | None |
| F6 | Studio scope | None |
| F7 | Own Mac and existing subscriptions first | None |
| F8 | Paid API requires a person to enable it with their key | None |
| F9 | 8 GB Apple-silicon Mac and one model at a time | None |
| F10 | Video uses recorded footage | None |

There were zero duplicate Statements. The duplicate rate is undefined with zero saved Statements. Zero saved quotes were available for the byte-range check.

## Diagnosis

All four jobs showed `knowledge_comparison_failed` in Studio Jobs data. The message was “The paired Mac could not finish the Knowledge agent session.” The companion logged `complete_intake` for both setup jobs. The first outline (`22746a91-d29a-45a0-b32d-8b7bf07bd5b8`) became superseded. The second (`db9bbe8d-38f6-47ee-9cbe-170141f8718e`) stayed proposed. The setup command requires a succeeded job before it can apply a generated outline. See [setup acceptance guard](../../prisma/migrations/20261219218000_knowledge_v2_subject_outline/migration.sql#L162).

The companion maps provider-session exceptions to the generic message. Its CLI adapter records token units before validating the event stream and discards the specific validation error. Failed attempts with token units reached event parsing. The production trace records Knowledge tool calls only. It does not retain the CLI event stream. See [provider result handling](../../lib/studio/companion/providers.ts#L169), [result validation](../../lib/studio/companion/providers.ts#L192) and [job error mapping](../../lib/studio/companion/knowledge-agent.ts#L153).

The four fixture checks and the 20 companion and MCP tests passed locally with no provider calls. The MCP SDK accepted every served tool in the local inventory test.

Two isolated probes used Codex CLI 0.177.3, the production-route model, the released adapter and a mock Knowledge broker. Both called `propose_paste_change` and `complete_intake`. Both ended with `turn.completed`. In each run, a startup configuration warning arrived as `item.completed` with type `error` before `turn.started`. The released parser rejected both runs as `invalid_provider_result`. A third probe added only the per-process `suppress_unstable_features_warning=true` setting. The warning disappeared and the same adapter accepted `section_ready`. All probes used the ChatGPT subscription and a synthetic sentence. They did not call production SQL.

This reproduces how the CLI warning can block a successful turn before the companion saves paste coverage. Production setup and paste jobs showed the same generic failure and recorded output tokens. Their exact CLI events were unavailable. See [restricted CLI launch](../../lib/studio/companion/providers.ts#L138), [pilot event filter](../../lib/studio/companion/providers.ts#L197) and [deferred paste checkpoint](../../lib/studio/companion/knowledge-agent.ts#L137).

## Timing and coverage

First claim measures the time from the queued event to the first started event. Job time includes retries. The companion metrics record output tokens. The token figures list attempts in order.

| Job | Job ID | First claim (s) | Job time (s) | Output tokens |
| --- | --- | ---: | ---: | --- |
| Setup | `f7557603-9401-4fb2-8715-b8f476388a8d` | 2.561 | 31.122 | 675 |
| Setup retry | `5139900d-7be7-4a09-9d84-b6398b1aa74c` | 2.212 | 30.812 | 683 |
| Base | `d6c64b2c-0111-4d93-9b25-e83e67916aa7` | 1.742 | 553.848 | 315, 455, 258, 330, 249 |
| Ask first | `22521b65-0e2d-4501-be56-8e19082a2241` | 0.490 | 561.938 | 299, 257, 315, 678, 243 |

First-claim p50 was 1.977 s and p95 was 2.509 s for the four jobs. For the two paste jobs, p50 was 1.116 s and p95 was 1.679 s. Across all 12 claims including retry backoff, p50 was 46.109 s and p95 was 241.989 s. Percentiles use linear interpolation.

Both stored paste hashes matched the submitted UTF-8 bytes. The Ask-first text was “Studio stores large Knowledge pastes in ordered sections and processes one section per lease.” Both paste jobs saved zero sections. Zero jobs succeeded without coverage. The new subject remains in Ask-first mode.

## Scope and funding

Four shared-reader probes used the test subject ID with a different Location scope. Each returned `KA001`. The Statement view returned zero rows for the subject outside the test Location.

The four stored job routes contained only `device_codex` and `device_claude`. The production Location recorded zero Studio AI usage rows, reservations and cost during the test.
