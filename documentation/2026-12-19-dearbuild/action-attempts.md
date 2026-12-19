# DearBuild 2.1b5b2 — Conversation action attempts

Local branch `t3/bind-action-attempts` starts at `5e6f1f2a0d5ed4778764334e9a36200d56b23325`. This change addresses the delayed reports described in [worker action scope](worker-action-scope.md). It retains the [pilot access rules](project-access.md) and [startup restrictions](worker-admission.md).

## Contract

- The [store](../../lib/build/store.ts) requires `protocol: "action-attempt-v1"` on `thread-action-claim`. A missing or unknown protocol fails command validation. Callers cannot select the attempt ID. No work returns only `{ job: null }`.
- The server creates a random UUID for each accepted claim, including a retry or a read-only check. The same transaction sets the running state and saves `checkpoint.workflow.claim.attemptId` with the worker, revision, digest and dispatch state.
- The claiming worker receives `attempt` beside `job`. It contains `protocol`, `workerId`, job `id`, `actionId` and `attemptId`. The private receipt still uses the stable action ID. The worker keeps attempt data outside the workflow, prompt, receipt and logs. Workspace projections omit the claim.
- The [relay](../../scripts/build-worker.ts) echoes the four IDs on `thread-action-dispatched` and both outcomes of `thread-action-complete`. The server compares the IDs and existing reviewed inputs under the Build lock. Stale reports abort the transaction, including presence and expired-lease updates. A completed or blocked outcome removes the claim.
- A send requires a committed dispatch response with `dispatched: true` and matching attempt evidence. The worker rejects a missing, invalid or mismatched response before sending. A status check cannot dispatch. A lost completion response does not trigger a contrary report or another send.

## Upgrade and interruption

1. Keep action traffic stopped during an upgrade or rollback. The execution queue pause alone permits separately approved conversation actions. Verify that old workers and requests have drained.
2. Keep the server and worker on matching versions. The old strict server rejects the new claim field. The new server rejects unversioned claims and reports without an attempt ID. Never retry under an older protocol.
3. Preserve the thread, private receipt, worktree and checkpoint. A running action without an attempt ID remains held. Do not copy a later ID into an earlier report.
4. Use **Check conversation status** for an interrupted action. This explicit owner command advances the job revision and invalidates the old claim. An upgraded worker takes a fresh read-only claim. The check does not send an instruction.
5. Inspect the result. Keep an unconfirmed writer blocked. Use **Send and retry** only after confirmed stop and a separate owner decision. An earlier dispatch still requires the existing receipt for a merge retry.

This change protects server transitions against stale reports. It cannot recall a send already authorized or prove that an external writer has stopped. Worker authentication, project admission, model and quota rules, opt-ins and release permissions are unchanged. No schema migration is required.

## Local verification

Used [isolated dependencies and client generation](combined-checks.md) for the current schema only. The PostgreSQL fixtures use synthetic records and private Unix sockets. The [transport fixture](../../lib/build/worker-action-transport.test.ts) runs one relay iteration with fake transport, thread, Git and timers. It checks prompt inputs, order, lost responses, opt-in and stop handling.

The [database tests](../../lib/build/worker-action-scope.db.test.ts) replay earlier dispatch, success and failure messages on the same worker, job and action. They cover retries before and after a dispatch, repeated checks, pre-upgrade claims with or without ownership data, private projections and transaction rollback. The approved action ID stays stable. Each claim has a different attempt ID.

On Node 26.6.0, Prisma Client 6.19.2 and PostgreSQL 17.10, all 46 tests passed with zero skips. This includes the [scoped preamble checks](../../lib/build/daily-scope.db.test.ts) on overlapping control IDs and expired foreign jobs. The rerun used one test file at a time with reduced process priority.

```sh
node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/worker-action*.test.ts lib/build/{daily-scope.db,worker-diagnostics}.test.ts
```

Focused strict TypeScript passed with `noEmit` enabled and `incremental` disabled. The scratch configuration extended `tsconfig.json` and included `lib/build/worker-action*.test.ts`, `lib/build/worker-diagnostics.test.ts`, `scripts/build-worker.ts`, `app/api/build/worker/route.ts` and their imports. The test copy matched the changed TypeScript sources byte for byte. Git whitespace checks passed.

No live worker, provider, shared database, release integration or deployment was used. The branch remains unpublished. No full application build or full typecheck ran for this task.
