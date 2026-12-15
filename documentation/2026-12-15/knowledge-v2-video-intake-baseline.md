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
