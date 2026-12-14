# Knowledge v2 Phase 2 production acceptance, run 2

Tracker 2.10, 14 December 2026. Production served build `ots3nLzxy_XKTLxKNjBzV` at release `deccb648`. The run used scoped Studio commands under the paired Substo owner. Companion 75 reported Ask AI contract 2. E5 generation `c8b969ac` used 384 dimensions. The run reused the empty Harbour Library test root from [run 1](../2026-12-13/knowledge-v2-phase2-acceptance-run-1.md).

## Results

| Step | Result | Production evidence |
| --- | --- | --- |
| 1. Subject | Pass | One Codex setup run saved four topics. Loans is under Services. Reading room is under Buildings. |
| 2. Originals | Partial | Two separate deletable pastes saved four approved facts with headlines, bullets and full text. E5 indexed four current passages. Original B hit `knowledge_comparison_failed` once. The existing job recovered on its automatic retry. |
| 3. Initial Ask AI | Fail | 2/3 phrasings returned Known. All three cited the correct twelve-day passage. The portable-light question returned Uncertain and reported the whole question as missing. All 3/3 citations resolved and supported the duration. |
| 4. Incomplete evidence | Pass | The fee question returned Uncertain with twelve days cited and the fee marked missing. The uniform question returned Unknown with zero claims. One pending newsletter Revise preserved the six o’clock head. Ask AI returned Uncertain, with the six o’clock citation and the five o’clock newsletter quote in the dispute field. A separate Add preserved that the newsletter had no confirmation. |
| 5. Authority and Review | Partial | Zero owner decisions for the hypothetical and visitor messages. The explicit owner decision and Discuss turn failed answer schema validation. Ask first produced one pending map Add. Edit and Keep saved attributed wording and reading levels. Undo superseded that Add. Skip dismissed the newsletter conflict. |
| 6. Correction and cascade | Fail | The correction failed answer schema validation. Zero corrections or new revisions. The twelve-day Statement stayed at revision 1. No sixteen-day answer turns ran. Loans, Services, the subject and Reading room had zero published generations immediately before the correction and at closeout. |
| 7. Original A | Partial | The preview selected one paste with two Statements and two citations. Bin hid the original and the citation still opened. Restore returned the exact paste. The fresh preview selected the same impact. The original citation resolved with identical metadata. Delete forever was skipped because the correction failed. |
| 8. Isolation, erasure and recovery | Prior evidence | No second authorised test Location was available. Production showed zero erasure installations and requests. See the [disposable isolation and retention tests](../2026-12-13/knowledge-v2-phase2-batch-f.md) and [recovery rehearsal](../2026-12-13/knowledge-v2-phase2-integration.md#recovery). The production encoder stayed connected. |

Step 2 had zero of four required overviews. Loans saved the generated category `Lantern lending`. The two text blocks used separate paste originals. Each saved one section checkpoint.

## Reproduce the failures

- **Answer consistency.** Ask the three step 3 questions as separate subject turns after A and B have indexed. The portable-light version returned the exact twelve-day quote and marked the whole question missing. The other two returned Known.
- **Answer validation.** Submit the explicit one-lantern decision, the sleeve question with Discuss attached, and the twelve-to-sixteen-day correction from the [plan](../knowledge-v2-phase2-plan.md#draft-owner-acceptance-test--tracker-210). Each job ended in `invalid_provider_result` with the invalid Knowledge answer schema message. No decision receipt was saved. No manual retry ran.
- **Overview scheduling.** Inspect the two leaf topics after the quiet window. The fixture-scoped candidate check marked both ready and settled. The five-entry `studio_due_knowledge_synthesis` batch excluded both on repeated reads. Zero fixture overview jobs or stamps appeared across the 06:50, 06:55 and 07:00 UTC schedule windows.

## Retrieval and citation evidence

All seven accepted answer citations resolved to exact UTF-8 ranges in A or B and matched their stored SHA-256 hashes. The conflicting five o’clock quote was saved separately from the accepted six o’clock claim.

A read-only replay used the pinned local E5 encoder and the live scoped reader. Hybrid mode `hybrid_rrf` ranked the correct twelve-day Statement first for 3/3 phrasings. Lexical mode `fts_trigram` returned the fact for 1/3 and no results for either paraphrase. The Ask turn records do not expose the per-search retrieval mode or ranks.

Saved address `/studio/knowledge/evidence/35181c2a-8a25-43d4-941e-5c2745680055/1/78ee7d5a-2e1b-4b07-a925-59536c3f09c0`. The quote is “At Harbour Library, a reader may keep a borrowed lantern for twelve days.” The saved source was `Pasted text`, section 0, bytes 0–73 exclusive. Bin marked the original unavailable. Restore preserved the quote, capture time, position and fingerprint at the same address.

## Funding, restoration and owner checks

- 16 terminal jobs, 13 succeeded and 3 failed. The fixture recorded one automatic retry. Every observed job route admitted Codex only. The Location recorded zero Studio AI usage rows, zero reserved micros and zero cost micros.
- Four notices waited for the quiet-hours window ending at 08:00 UTC. No delivery or notification open was verified.
- Before restoration, the fixture had zero queued or running jobs and zero queued or leased embedding work. The guarded `RESTORE` exited 0 and saved version 63. `CHECK` exited 0 and returned `originalRestored: true`, zero active jobs, and the original Codex, Claude and Location ChatGPT order.
- Signed-in checks remain open for the subject rail, category selection and clearing, reading levels, citation viewer and Learn from a source. Review still needs Prev/Next, rail highlight, full-width diff, keyboard focus, automatic-change History and a header notification opening its exact change. The owner must also check source retention controls and mobile dark mode.

The Phase 2 gate remains open.
