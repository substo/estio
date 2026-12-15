# Knowledge 4.7b transcript correction batches

Companion 99 checks saved speech after the server verifies OCR for a full capture or a slides-only pass. The server queues the check on a compatible Mac paired to the capture Account. The Mac uses the current Research subscription order and checks it again before fallback. Existing video jobs recover the lease. A stopped check can resume through Jobs or the scoped correction request.

Studio sends at most 32 candidate groups per batch and bounds the candidate JSON to 24 KiB. Each group identifies its original segment, exact Unicode offsets and excerpt start. Overlapping groups stay together if they fit. In a larger connected group, an accepted span excludes conflicting choices in later batches. An oversized exact evidence choice stays out of the prompt. Its span still counts toward coverage. The matcher retains its existing slide timing and spelling rules.

The batch receipt saves the input fingerprint, position, group count, model route and accepted choices. Empty choices also advance progress. A new lease resumes from the first outstanding batch. An identical saved receipt can acknowledge a lost response. An unchanged completed plan requires zero subscription calls. A changed capture or Undo invalidates outstanding decisions. The original ASR chunks and older correction revisions retain their exact text.

The final batch commits one correction revision when any choices passed. Summary and authorized Knowledge admission wait while the relevant capture or correction can still run. OCR failure, an unsupported Mac and an expired or unavailable correction release the saved speech. The queued-work gate expires when a heartbeat is stale or the job has waited five minutes. Existing device recovery can still finish a saved check later. Library-only videos remain in Library.

## Verification

- PostgreSQL 17 and pgvector ran the forward migration and the correction, explicit destination, channel watch and Library section fixtures.
- The production correction handler checked synthetic 18:45 and 39:56 recordings with 299 and 311 speech positions. Each fixture checked 111 candidate groups across four batches. The simulated native adapter read the real JSON schema and returned all 32 IDs in the first eligible batch. The check reached the final speech position and kept repeated words distinct.
- The disposable database committed receipts across requests. The fixture lost two acknowledgments, expired a lease and restarted the worker. It accepted the exact receipt and rejected a changed receipt, stale evidence and the old lease. A focused test withheld evidence from a revoked fallback. It verified that the summary received the final overlay. Undo restored the original speech span. A completed no-change run resumed with zero model calls. Existing consent was required for Knowledge, and correction created no paid attempt.
- All 103 focused tests, strict changed-module TypeScript, shell syntax and the Git diff check passed. The recordings, CLI responses and device requests were synthetic.

## Handoff to 4.7a

Use `studio_current_transcript_correction` to resolve the final overlay. Batch rows are private checkpoints. They never enter Library or Knowledge evidence. One revision insert covers all accepted batches. A later Undo inserts its own revision. Use the existing immutable revision ID and `studio_corrected_transcript_quote` for corrected anchors.

The correction job's terminal transition calls `studio_release_video_intake`. The current destination or watch still controls admission. For late corrections, compare the affected native addresses and input revisions in `studio_knowledge_library_source_units`. Preserve the existing allowance and prior receipts. Corrected Knowledge inputs and selective replay belong to 4.7a.

The coordinator owns combined tests, the release build, rollback rehearsal and approved live acceptance.
