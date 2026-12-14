# Knowledge v2 Phase 3 — Dependable execution

The owner requested continued implementation through Phase 7 on 14 December 2026. Start from release `da9a59c1` and companion 77. Preserve the remaining [Phase 2 checks](knowledge-v2-progress.md#phase-2-isolation-and-recovery-14-december). The instruction to proceed does not establish that a live test passed.

## What we learned from Phase 2

Fifteen completed Sol runs from Group D through the offline recovery check supplied timings. These are elapsed minutes rounded per run. They include waiting. They do not measure billed tokens or prove savings.

- The four production acceptance runs took about 2, 24, 55 and 7 minutes. The first stopped at routing. Check authority, available routes, fixture state and expected device versions before creating a fixture.
- [Run 3](2026-12-14/knowledge-v2-phase2-acceptance-run-3.md) needed three real scheduler sweeps after the correction. The first affected publication preceded the last by 6 minutes 54 seconds. Test retries and timing boundaries with disposable data and a controlled clock. Retain one real end-to-end scheduler check when scheduling changes.
- [Run 4](2026-12-14/knowledge-v2-phase2-acceptance-run-4.md) reused the exact historical citation and checked only the corrected paths and their safety conditions. Preserve known inputs, revisions and outcomes. Never repeat a destructive fixture action to save setup time.
- Groups D and E each built before pushing. Group F built at an intermediate checkpoint and again at [integration](2026-12-13/knowledge-v2-phase2-integration.md). Keep work local through the phase. Run focused tests with each change. Run the combined suites, production rollback rehearsal and full build before the integrated push. The [owned deploy](release-workflow.md#release-procedure) retains its own checks and build.

Use one Sol 6.2 implementation agent at a time in the active task checkout. Use medium effort for changes to authority, concurrency, storage or money. Use low effort for bounded checks. Keep context to the relevant scope, changed interfaces, known failures and acceptance cases. Give the next task commit IDs and unmet cases. Reuse an existing fixture or add a repeatable regression to the owning suite. Avoid a separate planning or review agent for each change.

## Work and evidence

Follow [§§6.5, 11 and 12](knowledge-v2-architecture.md#11-ai-provider-routing), the [gap analysis](knowledge-v2-gap-analysis.md#project-sources-execution-and-access), [AI workflows](ai-workflows.md) and [tracker](knowledge-v2-progress.md#phase-3--dependable-execution). Use the existing Location permissions and Settings. Keep the operation contract, actual transport, SQL admission and user-visible result consistent.

| Work | Existing entry points | Required proof |
|---|---|---|
| 3.1 and 3.7. Route and authorize | `lib/ai/routing.ts`, `location-ai-route.ts`, `workflow-capabilities.ts`, Settings, Knowledge SQL route and claim paths | Reorder two eligible connections. Check the actual next dispatch. Reject stale, disabled, incompatible, wrong-device and cross-Location candidates. Test the requester and a different subscription owner, explicit grant, revoke, membership loss and a stale completion. Preserve the requester's data permissions. |
| 3.4. Control usage and continue work | Existing Location budget, holds, usage ledger, Knowledge tools and Settings | Enforce per-run time, tokens and authorized cost plus daily, monthly and provider limits. Race two requests at the cap. Preserve holds after an ambiguous response. Settle once on replay. Show provider, model, execution location, elapsed time, token use and paid cost where reported. Separate subscription use from API charges. Test visible waiting and recovery. |
| 3.3 and 3.5. Run compatible adapters | `lib/studio/companion/providers.ts`, `knowledge-cli-admission.ts`, `knowledge-embedding.ts`, existing hosted and local adapters | Test actual adapter dispatch via controlled transports. Verify schema, tools, authentication, cancellation, timeout, model, permissions and usage support. Test a new CLI version, a failed probe, recovery guidance and unaffected jobs. Enforce local-only and required-device restrictions. Document supported operations for each adapter. |
| 3.2 and 3.6. Resume jobs on a constrained Mac | `lib/studio/worker/runner.ts`, `scripts/studio-companion.ts`, companion `metrics.ts`, `http-queue.ts`, `knowledge-agent.ts`, intake receipts | Interrupt a multi-unit assignment before and after acknowledgment. Recover after process restart and lease takeover. Assert complete coverage and no duplicate effect. Test memory pressure, queued embeddings, media work, interactive priority and recovery. |
| 3.8. Integrate and verify | `scripts/test-studio-ai-routing.sh`, companion and Settings suites, [release workflow](release-workflow.md) | Run the acceptance cases below against the combined code. Report simulated and live evidence separately. Include the commit and served build when deployed. |

### Critical boundaries

- Personal subscriptions can run their owner's jobs. Unattended team work needs the subscription owner's explicit Location consent. A device pairing or administrator role alone cannot grant that permission. Preserve the authorizing account on automatic sources.
- Within the owner's funding preferences, follow the saved order. Skip incompatible routes and show the reason. A paid fallback needs a separate explicit permission and sufficient reserved budget. A local CLI can send material to a vendor. Keep local-only material on its authorized device.
- Preserve the last complete exchange. Checkpoint before a unit that exceeds the remaining context. Route an oversized exchange to an authorized compatible model or explain why work paused. Never lose its ending. Carry budgets over continuations and retries.
- Distinguish a refused request from a lost reply. In particular, test a committed completion whose HTTP response is lost. Reconcile its receipt before scheduling another provider attempt. A stale lease cannot write. Duplicate delivery must return a consistent outcome.
- The runner already renews leases and uses one normal companion slot. Check the additional import, video and embedding paths before changing concurrency. Use existing runtime pressure measurements. Keep heartbeats, claim renewal and interactive work responsive. Release heavy resources between jobs. Exercise bounded media processing and sequential slides.

### Budget integration points for 3.4

- Check both reservation paths. [Studio](../prisma/migrations/20261105100000_studio_ai_key_from_settings/migration.sql) locks Location settings and counts held and settled usage. [Knowledge synthesis](../prisma/migrations/20261218120000_studio_knowledge_synthesis/migration.sql#L505) also wraps the CRM path. Test simultaneous requests across both paths against the same Location limit. Include a UTC day and month transition and a response lost after settlement.
- [Routing reads](../lib/ai/routing-store.ts) provide estimates before dispatch. Enforce caps atomically when work is authorized. Test a retry whose original reservation still exists. Keep an unconfigured paid route closed.
- The [companion](../lib/studio/companion/knowledge-agent.ts) returns model, wall time and usage. Its counters start at zero. Verify whether the provider actually reported usage. Preserve unknown values and avoid double counting cached input. The [Studio usage query](../lib/ai/studio-usage-query.ts) excludes CRM operations. Trace the existing combined display before adding any totals. Use [UTC periods](../lib/ai/usage-periods.ts).

## Phase 3 acceptance

1. Prepare two synthetic members, a separate Location and a large, numbered source. Record its expected unit IDs, final passage and covered revisions. Use the existing intake command.
2. Stop the disposable worker after an acknowledged unit. Interrupt another completion after persistence. Simulate sleep, elapsed lease, loss of transport and reconnection. Restart the process. Try a stale return before and after reclaim.
3. Compare covered IDs with expected IDs. Require 100% coverage, no skipped tails, zero duplicate changes, notifications or charges, and one valid outcome per unit. Check progress and the final citation. Distinguish incomplete work from success.
4. Change the saved order. Verify the next dispatch and actual provider. Remove CLI compatibility and then consent. Check the next eligible choice and the displayed recovery action when none qualify. Test explicit paid authorization with a fake metered transport. Require zero unauthorized calls and zero real spend.
5. Apply memory pressure to the disposable worker. Queue an interactive question while background work waits. Release pressure and verify progress from the saved checkpoint. Record synthetic pressure and measured hardware separately.
6. Verify the integrated diff and migrations, including existing evidence and rollback parity. Record any unmet signed-in or physical-device checks. Never put the owner's working Mac to sleep or interrupt unrelated jobs as a test.

### Cases identified in the 9b404606 review

- **Allowance exhaustion.** A 5,000,000-byte paste needs at least 153 sections of at most 32,768 bytes. If the CLI never reports usage, the run charges 96,000 tokens per full lease. The 12,000,000-token allowance covers 125 leases. At least 904,000 bytes remain at that point. These are bounds from the [sectioning](../prisma/migrations/20261219212000_knowledge_v2_paste_submissions/migration.sql) and [metering](../prisma/migrations/20261219243000_knowledge_v2_run_limits/migration.sql) code. Exercise this with a small test allowance and equivalent boundaries. Show the paused state, remaining work and a way to authorize a new budget from the next unseen section. A routine retry cannot reset an exhausted allowance.
- **Requester recovery.** The new SQL retry command permits the original paste requester. At 9b404606 the [Jobs action](../lib/studio/jobs.ts) still requires a manager and an active former device for a device retry. Test both button visibility and the server action for the original member and another member. Route the authorized retry through current membership, device and grant checks.
- **Pending spend and usage.** Keep an uncertain paid attempt held through rollover. Verify that a Location administrator can identify and reconcile it without rerunning the job or double counting usage. Verify latest-attempt and total run usage separately. Reject a late completion and preserve any committed checkpoint.
- **CLI limits.** A native CLI may report usage only when a turn ends. Verify input and output limits where the adapter supports them. Enforce the reported allowance before publication and show any unsupported hard limit accurately. Verify the 64,000-byte conversation collector boundary against a larger eligible route.

## Handoff through Phase 7

| Phase | Reuse | Acceptance case to prepare with the implementation |
|---|---|---|
| 4. Sources | Existing watches, intake, Library media, citations and notification targets | Replay a channel with overlapping videos. Add one item. Verify only new work, real timestamp and slide positions, website changes, failure without cursor loss, accepted counts and review links. |
| 5. Projects | Registered roots, project map, exchange reader, redaction and read-only MCP | Use a synthetic repository with a proposal, a different implementation and an incremental commit. Check whole exchanges, path exclusions, exact redacted evidence, changed files, revoked access and scope isolation. Keep private repository tests separate. |
| 6. Maintenance | Topic tree, revisions, history, review and preferences | Replay dated overlapping imports. Verify pinned topics, stable historical references, reversible changes, preference edit and forget, conflicting evidence and independent freshness dates. Score the [§17 targets](knowledge-v2-architecture.md#17-how-i-would-measure-quality) with denominators. |
| 7. Product | Shared approved reader, Studio creation, permitted CRM access and publication controls | Make an outline from selected evidence only. Approve a synthetic snapshot in a disposable environment. Change private Knowledge and verify immutable public output until new approval. Test guessed private identifiers and inspect links, metadata and caches. |

Use the [architecture](knowledge-v2-architecture.md) as the full scope. Check §15 interaction targets and §17 quality targets across the affected flows. Keep production erasure disabled pending its separate prelaunch decision. No public release of private content is authorized.
