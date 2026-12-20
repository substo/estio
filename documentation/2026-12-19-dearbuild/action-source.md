# DearBuild conversation action sources

Local candidate on `t3/reject-external-action-sources`, based on `7f6bc6a2`. Keep live relay and worker execution disabled. The [project isolation audit](project-isolation-audit.md) still applies.

## Finding and scope

A synthetic owner approved a merge for an internal implementation. Before claim, the fixture added only `checkpoint.external.threadId`, equal to `checkpoint.t3.threadId`. Another run changed only the job key to `external-t3:legacy`. The previous action reader returned the thread in both cases. [Talk history](external-history.md) already withheld it. These cases represent inconsistent restored data. They do not show that an ordinary progress report could grant approval.

[Conversation policy](../../lib/build/conversations.ts) requires a returned task in `review` or `done` with an eligible internal execution thread. Each of these markers independently prevents action use.

- The job ID starts with `external-t3:`.
- The job key starts with `external-t3:`.
- The state starts with `external-`.
- The checkpoint has an `external` field, including a partial report, false or null.

A second copy of the reported ID provides no independent evidence. The check applies to the selected job. A separate report that names the same thread grants no rights over another task or its planning conversation.

The [store](../../lib/build/store.ts) checks the raw source before owner approval, status checks, retries, claims, dispatch, both completion outcomes and legacy merge reports. It checks the source again on each request. Writes match the selected project, ID, key, revision, state and full checkpoint. A changed checkpoint can invalidate a request even without a revision change. A conflict rolls back the transaction, including presence, lease expiry and memory writes.

The queue retains its order and gives status checks priority. A selected mixed row returns a conflict. The worker cannot skip it, record an assumed stop or issue another claim in its place. Running actions and blocked actions without confirmed stops still prevent another writer. The implementation queue also stays held for queued actions. The existing approval, delivery, private receipt, attempt, model, quota and release checks remain in force.

Product and Needs you withhold the corresponding action controls. Valid reports, evidence, failure reasons and planning links remain available. The [workspace projection](../../lib/build/workspace-view.ts) sends null for an incomplete external report. This keeps the marker present without exposing malformed data. It does not change storage.

## Interruption, recovery and rollback

1. Stop action traffic and drain outstanding requests before changing versions or restoring data. A queue pause alone still permits conversation actions.
2. Preserve the job, approval, checkpoint, original reports, attempt evidence, private receipt and worktree. Keep any uncertain writer held. A rejected completion cannot confirm a stop. A previous dispatch may already have reached its destination.
3. Independently verify the project, repository, environment, execution thread, approved files, actual writer state and release evidence. Compare the records with a trusted backup. Do not remove a marker, fabricate a receipt, clear a lock or replay a send to release the queue.
4. Escalate inconsistent rows for separate owner review and authorized recovery. This change performs no repair. Keep action traffic off while the source or outcome remains uncertain.
5. For a verified internal interruption, follow [action recovery](action-attempts.md). **Check conversation status** takes a fresh read-only attempt. It sends no instruction. Only a separate owner decision after confirmed stop can authorize a retry. Preserve the original merge receipt.
6. Keep traffic stopped if rolling back to a reader that lacks this check. Drain old readers. Recheck all pending actions before considering reactivation. No schema change or automatic startup accompanies this change.

## Local verification

Used the [isolated copy procedure](combined-checks.md) with existing dependencies, private Prisma 6.19.2 packages and a private current client. Node 26.6.0 ran serially at reduced priority. PostgreSQL 17.10 used disposable clusters on private Unix sockets. The [handler tests](../../lib/build/worker-action-source.db.test.ts) simulated Clerk and used generated fixture bearers. A separate table copy allowed foreign rows. The [transport tests](../../lib/build/worker-action-transport.test.ts) substituted fake transport, thread and Git operations.

- Both original marker cases failed closed. Tests covered changes while waiting for a row lock, after claim, after dispatch and during status recovery. A delayed failure could not clear a running writer. Removing a model could not mark a mixed task stopped.
- Tests compared the saved ledger and control before and after denied requests. They covered paused and enabled queues, repeated requests and foreign rows with the same thread. [Existing action tests](../../lib/build/worker-action-scope.db.test.ts) exercised valid legacy reports, receipt checks, pre-upgrade status recovery and competing attempts.
- [Offline Workspace tests](../../app/(main)/dearbuild/access-denial.browser.test.ts) intercepted browser requests at 1440 × 844 and 390 × 844. They covered Product, Needs you, reports, keyboard disclosure, planning links, an empty view and internal controls.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/worker-action*.test.ts lib/build/{worker-identity.db,worker-leases.db,daily-scope.db,operator-recheck.db,conversations,external,external-history.db,workspace-view,workspace-scope.db}.test.ts
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap --test-name-pattern='Workflow actions|reported work|Needs you offers|older snapshot denial' 'app/(main)/dearbuild/access-denial.browser.test.ts'
```

All 94 focused Node tests and six offline browser tests passed with zero skips. Gated targeted TypeScript passed with strict checking, no emit and incremental compilation disabled. It included the changed files, Build API routes, related tests and their imports. Git whitespace checks passed.

No real session, shared database, T3 operation, live worker, provider, outbound request, full build, publication, release integration or deployment formed part of verification. These tests cannot prove remote ownership, recall an authorized send or establish independent access for another project.
