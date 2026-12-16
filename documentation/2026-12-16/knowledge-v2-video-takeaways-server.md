# Knowledge 4.12 Library video takeaways server check

**16 December 2026.** The server changes are ready for integration on the task branch.

## Findings

- A fresh Mac can report memory pressure and accept a video takeaway request. The companion uses interactive claims during moderate pressure and light claims during severe pressure. The scheduled protocol excludes takeaway batches from both modes. The disposable fixture left 16 Codex batches queued with zero attempts. A normal claim picked up the same work after the pressure flag cleared.
- A separate gap appeared after enqueue. The retained text claim could lease a transcript batch even after the Mac reported a lower evidence capability. The original fixture reproduced this on the scheduled path. The correction checks the outline, evidence, curation and route capabilities for the pinned transcript batch before taking a lease. An incompatible Mac leaves the batch queued. The same check applies to the older claim URL.
- The first live error remains unverified. A missing curation capability reproduced a safe enqueue rejection before any jobs were saved. The supplied aggregate confirmed resource pressure during the later queue wait. It did not establish which prerequisite caused the first request to fail.

## Contract

- `KnowledgeOutline.waitReason` is optional. It can contain `memory_pressure`, `cpu_pressure`, `resource_check`, `offline`, `paused`, `capacity` or `busy`. The reader uses current data for the requesting account's own queued outline. It omits the reason while a batch is running, when causes differ, or when the cause is unknown. Use `batches[].status` for the durable queue state.
- `KnowledgeOutline.usesMac` is optional. For an own video outline with saved batches, it is true when every current batch used the subscription text workflow on a device. A queued batch counts once Studio pins it to that route. The reader joins from the outline's review IDs, so the stored `location_order` preference and an absent batch job ID do not affect either field.
- The Library can render the reason on its existing refresh. The POST still returns `{outlineId}` after a successful start or recovery. It can recover a lost response by the same request ID, or reuse an active own outline that matches the exact source version, evidence, and subscription command. Reconciliation only reads the saved request. Keep the same request ID after a transport failure.
- If the Mac cannot accept a new request, the POST returns a fixed 409 message. The existing HTTP boundary returns a fixed 503 when it cannot confirm the outcome. Database diagnostics and failed batch details stay behind the server boundary. The original Location order, authorizing account, and saved transcript remain authoritative.

## Verification

- Disposable PostgreSQL 17 replayed the Studio migration chain through the Library unlink change. The SQL test reproduced 16 due batches, checked every saved transcript segment, and verified the scheduler, compatibility guards, original Codex route, and leased completion with a fixture result. It found zero paid attempts and zero AI usage rows for the fixture. [SQL assertions](../../studio/tests/knowledge-video-takeaways-assertions.sql)
- The API test used the real Studio RPC and status queries with synthetic accounts. It covered a lost response, repeat starts, a transient failure before commit, changed input, missing authorization, safe Mac errors, wait reasons, and the transition to running. [API test](../../studio/tests/knowledge-video-takeaways.db.test.ts)
- All 39 focused tests passed. The run covered the outline policy, companion resource admission, the subscription text handler, the hosted extraction handler, and the disposable API fixture.
- The strict TypeScript check passed for the changed server and API entries, their companion and device entry points, and the API test. The shell syntax and Git diff checks also passed.

Live confirmation and release integration remain open. The tests used synthetic source text, subscription routing fixtures and a disposable database.
