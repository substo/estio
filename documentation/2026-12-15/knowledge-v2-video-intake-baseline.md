# Long video intake and transcript correction baseline

On 15 December 2026 the coordinator checked the two approved Substo records using read-only transactions. Both belong to one Location. Both Library records point to the latest successful slide capture. The check saved only digests of the capture identity, original ordered speech segments, and ordered slide text and occurrences outside Git. It did not start a job.

| Approved source | Duration | Segments | Slides with text / total | Occurrences | Knowledge |
|---|---:|---:|---:|---:|---|
| 19-minute video | 1,125 s | 299 | 68 / 70 | 77 | One linked subject. The transcript job stopped with knowledge_context_limit. There was no separate slide job on the current import. |
| 40-minute video | 2,396 s | 311 | 35 / 35 | 45 | No import, direct source binding or previous intake. Confirm the destination before saving live results. |

Both summaries were already ready. Use the current captures. Combining every historical slide run would multiply the evidence. The shorter video had 22,278 characters of segment text and 58,224 characters of OCR. The longer video had 36,236 and 25,640 respectively. These measures describe the test load. Use token budgets to schedule work.

## Evidence checks

- The shorter video contained the reported misspelling twice in speech. Fourteen distinct slides used the requested product spelling. The nearest saved slide occurrences were 13 and 27 seconds from the two speech intervals. A strict overlap rule alone would miss both. Use nearby evidence and repeated support, with an explicit no-change choice.
- The channel name supports the requested creator name. Several nearby slides show only the given name. This does not justify expanding every similar word to the full name.
- The saved description was empty. Two slides mentioned a terminal multiplexer, at least 46 seconds from the reported speech matches. The product reference in the other example appeared without the second word and at least 99 seconds away. Neither observation establishes a safe substitution.
- The video metadata parser requests the description but the persisted video source metadata omits that field. Include the description in future captures and use saved Library metadata when available. Keep comments out of the vocabulary.

## Verification after rollout

Compare the saved capture digests after correction. Retain the original ASR, check exact corrected quotes and verify per-correction Undo with disposable data. Verify that only affected units rerun after a late correction. Account for all segments, all slide occurrences and empty OCR outcomes. Report accepted additions and updates separately from pending changes or skips. Check an unchanged replay for duplicate effects. Do not start a workspace-wide backfill during the two-record test.

## The retry had no allowance

After the 4.6 section tests, a read-only check of the approved 19-minute record found a second failure. Both direct Library jobs shared the same import allowance. These are native token counts and internal budget debits. They do not represent money.

| Attempt | Tokens available at start | Lease limit | Reported input + output | Recorded debit | Result |
|---|---:|---:|---:|---:|---|
| First | 12,000,000 | 96,000 | 123,148 + 434 | 12,000,000 | knowledge_token_limit |
| Retry | 0 | 0 | Unreported | No remaining tokens | knowledge_context_limit |

Both jobs had zero paid allowance. The first turn exceeded its lease ceiling. The metering trigger conservatively debited the entire remaining run on token failure. The following retry inherited zero through the import continuation key. It could not read even a small section. This evidence does not establish that the retry's source text alone exceeded the model context.

The [4.6 tests](knowledge-v2-library-sections.md) exercised a split with remaining allowance. They used 1,225 tokens and five milliseconds per scripted completion. They did not exercise these two historical receipts. Before the live retry, verify the following on disposable data.

1. Reproduce this sequence across separate jobs for the same record, including the zero allowance. Show an exhausted allowance in Library before model dispatch. Prevent splitting or requeuing a zero-budget section.
2. Keep the prior receipts and all user limits intact. Offer an explicit, authorized new allowance for this import. Retain prior completed sections. A retry, re-import, correction, app restart or change of subject must never grant a new allowance by itself.
3. Enforce one shared allowance for transcript and slide work within the authorized run. Check membership, source, destination, job version and outstanding leases. Reject stale or duplicate requests. Preserve zero paid funding. Verify that other kinds of Knowledge jobs retain their existing accounting.
4. Distinguish a single turn over its lease limit from exhausted total allowance. Bound repeat attempts. Respect conservative accounting for missing usage. Confirm no oversized result publishes and no attempt duplicates effects.
5. The current two synthetic plans use 72 and 61 sections across transcript and slides. Assess the cost of starting a native session for each section. Group adjacent evidence within safe limits where possible. Retain exact section coverage, bounded retries and durable progress.

## Candidate replay against the two saved captures

The coordinator passed the two approved captures through the local matcher in memory. PostgreSQL used a read-only transaction. Both raw speech reconstructions matched the saved transcripts. No transcript or OCR text was written to disk. No model or correction write ran.

| Video | Candidate spans | Possible choices | Spans with multiple choices | Invalid scores before | Invalid scores after |
|---|---:|---:|---:|---:|---:|
| 19 minutes | 101 | 124 | 22 | 12 | 0 |
| 40 minutes | 105 | 125 | 18 | 2 | 0 |

Repeated OCR could push the ranking score above the device schema's maximum of one. A synthetic repeated-frame test reproduced the failure. Commit `6867d9d5` normalizes by the maximum possible weight after selection. Both videos retained the same candidate counts and passed individual span validation. No duplicate choice IDs appeared. The 19-minute matcher found both reported product spellings, 13.46 and 27.28 seconds from the nearest slide evidence. It offered no direct replacements for the other three reported examples. A candidate is not an accepted edit.

Both inputs still exceed the old 60-span plan. Each has 18 spans that overlap an earlier candidate. Keep conflicting choices in the same decision or enforce earlier choices when validating later batches. Checkpoint no-change results as well as accepted changes. Verify resume, lost responses and final-only summary and Knowledge refresh. A backfill must never report success after silently dropping the plan.

All 49 matching, transcription and saved-citation tests passed with Node's experimental test module mocks enabled. The first run omitted that flag and failed in the citation test harness. The strict matcher TypeScript check and diff check passed.

## Batch coverage on the approved recordings

After `67ecb2a6` the coordinator replayed the two current captures through the local matcher, server batch planner and device plan validator. The database connection was read-only. The test supplied in-memory snapshots and no prior choices. It did not dispatch an AI request, apply a correction or create a destination. The initial local test stub expected the superseded single-plan function. The replay used the batch reader.

| Video | Groups in each batch | Choices preserved | Largest group payload |
|---|---|---:|---:|
| 19 minutes | 32, 32, 32, 5 | 124 of 124 | 22,648 bytes |
| 40 minutes | 32, 32, 32, 9 | 125 of 125 | 23,212 bytes |

Every original candidate ID reached the device plan once and in order. All eight group payloads stayed within 24 KiB. Both reported product corrections appeared in the second batch for the shorter video. This verifies candidate delivery. The [disposable device test](knowledge-v2-transcript-correction-batches.md) covers applying decisions and resuming after interrupted checks. The model's actual decisions and the live Library result still require acceptance.
