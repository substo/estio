# Library video synthesis server verification

## Command and result

Send a POST to `/studio/knowledge/extractions/api` with `action: "synthesizeVideo"`, `outlineId`, `requestId` and `studioTextConsent("subscription", true)`. The response contains `{ outlineId, jobId }`. An empty read returns a null job ID and the unavailable state. Reuse the same request ID to recover its receipt. Use a new request ID with consent to retry a failed stage.

Include `synthesizeVideo: true` in a newly authorized subscription `enqueueOutline` command to start synthesis after its final extraction batch. A completed earlier read can start through the explicit command. Outline reads return saved state. Studio rejects a start when the latest read is incomplete or its evidence changed.

`KnowledgeOutline.synthesis` follows the plan's result and finding-key contract. The read shows the result only while the matching complete extraction remains current. Every grounded block, step, detail and creative idea carries saved finding keys. Studio verifies the keys in Companion and again in PostgreSQL. The prompt requires attribution, evidence limits and separate creative directions. It distinguishes speech and OCR and asks for steps only when the source supports their order.

## Execution

Companion 103 reports `videoSynthesisVersion: 1`. Studio uses its existing subscription text jobs and the Location's Summaries model choices. It uses the requester's own eligible Mac and follows the saved order between Codex and Claude. An unavailable route can switch before generation starts. A failed validation gets one correction on the same subscription. An uncertain generation needs a new authorized request.

Each model call receives less than 24 KB of saved findings or reduction notes. Long reads process every finding group. Each saved digest retains original finding keys and feeds a later reduction pass. A retry resumes at the failed step when the same account retries the matching read. A different authorized account starts its own reduction with its own Mac. Studio displays the saved result after reload.

The Library Bin cancels active synthesis. Restore makes a prior ready result available if its evidence still matches. Permanent removal scrubs the synthesis job payloads, results and review snapshots. The Knowledge erasure graph includes the synthesis jobs and reviews. Synthesis output remains in Library and runs under existing subscription authority.

## Verification

- 47 focused unit tests passed. They covered unnumbered demonstrations, opposing views, unsupported refs, strict output shape, consent, model selection and correction limits.
- Focused strict TypeScript and Git diff checks passed.
- A disposable PostgreSQL 17 database with pgvector applied the migration without a transaction wrapper. The long fixture completed 31 extraction batches and 15 durable digest stages. It exercised the final batch trigger, duplicate receipts, capability downgrade, bounded input, retry and exact refs.
- The database fixtures also checked empty and partial reads, membership loss, source edits during generation, the Bin, restore and erasure. They verified zero paid API usage and zero shared Knowledge writes.
- Two API and Companion database tests passed. They used the real saved extraction and device command paths with fake provider responses. A legacy read queued only after the POST. It switched subscriptions before generation and returned the saved result after reload.

Test entry points are `lib/studio/video-synthesis.test.ts`, `studio/tests/video-synthesis-assertions.sql` and `studio/tests/knowledge-video-takeaways.db.test.ts`. The latter two run under `scripts/test-studio-ai-routing.sh`. The local database run used that script's migration sequence and focused fixtures.

Fake provider responses check the contract and evidence path. Model quality awaits an authorized live acceptance run. Signed-in UI checks, production rollout and rollback rehearsal remain with the coordinator.
