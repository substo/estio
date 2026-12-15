# Companion 92 scheduled Knowledge comparison

15 December 2026. Local candidate for the next Companion update.

Companion 90 stopped before saving coverage for the same two leading assistant turns on release `6841c700`. The two turns contained 4,076 UTF-8 bytes. The trace counted 48 tool operations. Codex reported 555,089 cumulative tokens against the 96,000-token lease limit. [Production report](knowledge-v2-companion-91-live.md#comparison-regression-to-preserve)

## Companion contract

- `open_comparison` delivers up to four cursor-ordered source pages in one result. It adds the initial approved outline after the final source page. Every part keeps its exact text, speaker label and citation ID.
- `read_comparison_context` groups up to 16 ordered searches, full Statement reads or outline reads. Each read passes through the current device lease and authorization checks. The first failure stops the batch. Completion requires recovery of failed and unserved reads.
- `stage_comparison` stages up to 20 changes and coverage together. It returns successful receipts if a later change fails. The next request can use those receipts and retry with the same request keys. The Companion checks delivered full Statement revisions and source coverage before staging completion.

Scheduled comparisons expose these three tools. They allow 12 validated model tool requests and up to 60 underlying operations. The 96,000-token and 300-second limits still apply. The native adapter checks total input plus output before the Companion sends the coverage receipt to Studio. Cached input remains part of total input. Studio retains the final grant, revision, approval and checkpoint checks.

The private recovery record now uses strategy 3. It keeps the narrowed exchange limit and saved position. A stop from strategy 2 permits one normal scheduled attempt with the new contract. After a strategy 3 stop, a restart still blocks the same whole exchange. A committed server position permits the window to expand.

## Disposable regression

The fixture modeled a 33-turn suffix at the existing saved cursor. The first exchange had two assistant turns of 1,528 and 2,548 bytes. User messages began at turn three. A disposable scheduler selected the opening exchange. The native session received both original speaker labels and all source text in order. The fixture checks complete text after removing generated labels and whitespace. It checks each proposal quote exactly through the hosted pending-evidence reader.

The Codex transport is scripted. It uses the real local text adapter, JSONL usage parser, Unix-socket MCP broker, device queue, hosted watch handler and PostgreSQL routines. The fixture counts the captured developer instructions, job prompt, MCP inventory, tool arguments, tool results and carried call history. It adds each request's full input again, at one estimated token per four UTF-8 bytes. It records the reused prefix as cached input and includes it in total input. It measures the output of each scripted request and the final reply. It then encodes the derived totals in the terminal Codex event.

The Companion 91 baseline uses the previous tool inventory and call pattern in this fixture. The grouped candidate compares the same leading block using 24 related searches, 14 full Statement reads and four distinct proposals. The baseline repeats one proposal request with the same key. The overage control uses the new inventory with more retrieval requests and four leads per search. All three scripts reach coverage staging.

The script tests cumulative context growth and publication accounting. It cannot measure vendor tokenization, hidden context, model choices or native latency. The next normal scheduled run with the released Companion must confirm convergence on real data. The lease still stops a run whose provider reports excess usage.

| Fixture | Modeled requests | Estimated input | Cached subset | Estimated output | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Companion 91 baseline | 48 | 672,688 | 650,416 | 2,886 | 675,574 |
| Companion 92 grouped | 6 | 63,049 | 44,931 | 2,454 | 65,503 |
| Companion 92 overage | 13 | 160,181 | 141,182 | 2,560 | 162,741 |

The grouped fixture used about 90% fewer estimated cumulative tokens. It saved two revisions and two additions in Ask first review with exact source quotes. The position stayed fixed through the model run and advanced when the hosted watch accepted the commit. A restarted collector processed the rest of the 33 turns from the advanced position. An unchanged scheduled check added no proposals or comparison.

The baseline and overage cases recorded their full native usage events and published nothing. Both left the cursor fixed. The overage case also verified the persisted strategy 3 stop after restart. The fixture used zero paid usage. [Disposable regression](../../studio/tests/knowledge-conversation-watch.db.test.ts)

## Verification

- All 48 focused tests passed.
- The routing suite passed all 136 tests and its SQL assertions on disposable PostgreSQL 17.10 with pgvector 0.8.0. Live and local-provider evaluation flags were disabled.
- Strict TypeScript passed for the changed entries and their imports. `git diff --check` passed.
