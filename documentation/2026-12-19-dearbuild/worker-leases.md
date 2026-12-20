# DearBuild 2.1b5c worker leases

Local branch `t3/dearbuild-worker-leases` starts at `23540e9d42695e6949ad9932e83ebf915190dfd7`. Keep the registered checkout for integration.

## Lease and checkpoint rules

[Worker storage](../../lib/build/store.ts) retains the [trusted pilot context](project-access.md), advisory lock `741903211`, control lock and [claim path](daily-scope.md). After claim, a report locks the task by project, ID, worker and lease token. The server checks the current time after lock acquisition. Each write matches the project, task key and ID, revision, state, worker, token and original live deadline. The server checks expiry again after the write. A failure rolls back the transaction, including presence and any intermediate writes.

- A heartbeat checks the approval, policy, node revisions, daily grant, plan and active attempt profile before renewal. A valid renewal lasts 60 seconds. A pause, revocation or superseded approval requests a stop without renewal. A stopping task accepts only a stopped acknowledgement. Expiry still requires separate recovery.
- A stopped acknowledgement can close a lease after a policy or map revision changes. Stored references must still resolve in the project. The acknowledgement cannot create drafts, proposals or retries.
- Checkpoints retain conversation links, owner feedback, server decisions and the existing story. A worker can record delivery of a redo note. A task report with a Story section can update the story. Reports cannot rebind the planning conversation, execution thread or mirror. Reported task, base and delivery identifiers must agree with the lease.
- Capacity reports use the saved attempt profile and update only the locked control. Retry requires a confirmed stop, an available different quota bucket and a remaining attempt. Conversation, standing grant and unattended allowance restrictions still apply. The next claim issues a fresh token.
- A review can draft a description on its single approved active page without changing the intent revision. Each valid proposal needs a new scoped insert before routing policy can approve it. A duplicate key aborts the entire completion. A manual review stays in review. A daily review with its proposal list closes.

## Local verification

Used [the combined check procedure](combined-checks.md) with a private source copy, private Prisma packages and Prisma Client 6.19.2 generated from the task schema. Only the current client was needed. [The PostgreSQL fixture](../../lib/build/test-postgres.ts) created temporary PostgreSQL 17.10 clusters on private Unix sockets. Ran the focused selection serially.

```zsh
export NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
export DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_fixture DIRECT_URL=postgresql://127.0.0.1:1/dearbuild_fixture
nice -n 10 node --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{access,build,conversation-scope.db,conversations,daily-scope.db,external,project-access.db,retired-pages.db,story,talk-policy,worker-leases.db,workspace-scope.db}.test.ts
```

All 88 tests passed with zero skips. [The lease tests](../../lib/build/worker-leases.db.test.ts) first used the migrated pilot tables for approval, claim, renewal, completion and redo. Separate disposable copies allowed the same task, control, screen and conversation IDs in different projects. The original pilot restriction remained intact.

- Competing completions produced a single result. Foreign locks did not block pilot work. Foreign records stayed unchanged. Invalid tokens, workers, checkpoints, approval references and replayed reports could not write results.
- Real database lock waits and a controlled application clock exercised expiry during heartbeat and after the first proposal. Late expiry and local or global second-key collisions rolled back the first card, policy decision, draft and presence. A forced final write failure rolled back the quota update.
- Strict TypeScript passed for the store, worker route, lease, daily, workspace and conversation database tests and their imports. The scratch configuration extended the repository settings with no emit or incremental cache. Both tested TypeScript files matched the checkout. The staged Git whitespace check passed.

## Integration limits

This check covers ledger consistency. The lease protocol has no per-heartbeat sequence number. It cannot order arbitrary progress reports under the same live token or independently verify a remote process stop. Keep the pilot restriction and separate [worker admission checks](worker-admission.md). The action handlers, credentials, repository verification and service activation remain separate work.

No schema change, shared database, live worker, provider, network request, new execution authority, full build, repository-wide typecheck, push or deployment was involved.
