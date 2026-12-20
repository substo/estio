# DearBuild 2.1b5b — Worker actions and reports

Local branch `t3/dearbuild-worker-action-scope` starts at `92f5fc42349b50e9b4c364be9c3b183855ccc9ad`. Keep the registered checkout for integration. Only the section of [worker](../../lib/build/store.ts) from `release-candidate` to immediately before `watch-report` changed. The [pilot access contract](project-access.md) and [startup restrictions](worker-admission.md) still apply.

## Behavior

- Release candidate, usage and document reports read the current project control after presence updates. They retain the heartbeat, inventory, memory, admission metadata, pause and policy. Only a newer fresh reading above the allowance floor clears a quota hit.
- The writer check and queued selection filter by project. Unconfirmed stops block sends. Read-only reconciliation takes priority over new sends when a check is queued. Within each group the oldest update comes first. The queue pause still permits separately approved conversation actions.
- Claims and reports check implementation scope against the stored approval. The action must follow the implementation approval revision. A daily grant cannot authorize implementation. The node IDs must resolve in the project. As in [workspace approvals](workspace-scope.md), historical node revisions can differ from current ones. Conversation keys and explicit IDs must agree and resolve locally. The execution thread can differ from an older planning thread.
- Delivery files must match the approved scope. Recorded result, thread, worktree, base and delivery identities must agree when present. The worker still owns the actual file, Git and release verification. The server checks current model availability and quota before a send. Deploy requires the pinned candidate and a matching successful report.
- A running action stores the claiming worker ID, job revision, dispatch state and a digest of the reviewed inputs. The digest detects changes and grants no authority. Updates match the scoped job version, timestamp, empty lease and prior checkpoint. Only a dispatched action or a read-only check can report success. Success also requires a revision and a confirmed stop. Failure can occur before dispatch. A retry preserves the private merge receipt ID.
- Legacy polling returns an empty list. Legacy reports only update pending legacy merges. They reject terminal states, conflicting identities and a different worker after a report binds the worker. A successful legacy report records project memory in the same transaction. No new dispatcher, activation path, command fields, migration or permissions were added.

## Local verification

Used Node 26.6.0, Prisma Client 6.19.2 and PostgreSQL 17.10. Followed the [isolated copy procedure](combined-checks.md) with private copies of `prisma` and `@prisma`. Generated only the current client inside that copy. The task checkout links the existing release dependencies. The [database fixture](../../lib/build/test-postgres.ts) used private Unix sockets and synthetic records. Each test process removed its cluster. Original migrated tables exercised an owner approval and reports. Separate table copies retained unique indexes and admitted invalid project references for negative tests.

The [action tests](../../lib/build/worker-action-scope.db.test.ts) and [report tests](../../lib/build/worker-action-reports.db.test.ts) contributed 15 tests including parents. The focused run passed 48 of 48 with zero skips. Tests ran one file at a time. Two requests raced each action transition. A separate three-request test exercised concurrent metadata reports.

```sh
export NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
export RAYON_NUM_THREADS=2 TOKIO_WORKER_THREADS=2 GOMAXPROCS=2
node --import tsx --test --test-reporter=tap --test-concurrency=1 lib/build/worker-action*.db.test.ts lib/build/{build,conversations,talk-policy,workspace-scope.db,retired-pages.db}.test.ts
node --v8-pool-size=2 --max-old-space-size=3000 node_modules/typescript/bin/tsc -p focused.json
```

Strict targeted TypeScript passed separately. The scratch configuration extended `tsconfig.json` with `strict` and `noEmit` enabled and `incremental` disabled. It included both new tests, the store, the worker API route and their imports. The tested implementation and tests matched the checkout byte for byte. The Git whitespace check passed.

- An older queued foreign job, foreign writers and overlapping thread IDs neither displaced nor blocked the pilot action. Foreign reports and malformed approval, job, evidence and conversation links failed. No foreign job changed in these fixtures.
- Exactly one competing claim, dispatch and completion succeeded in each race. Wrong worker, stale action, changed revision, altered execution thread and duplicate receipts failed. Checks sent no instruction. An explicitly approved retry could dispatch once. A changed deployment candidate blocked dispatch. Wrong completion SHA and missing stopped evidence failed.
- A forced job update failure after the memory write rolled back the job, memory and presence. A successful repeat recorded one entry. Foreign control collisions failed closed. Mixed reports retained the other control, local memory and canonical revision.

## Integration limits

**The shared preamble still has global queries at this base.** A separate scratch probe inserted an expired synthetic foreign working job and called `merge-poll`. The response contained no merges. The preamble changed that job to `blocked-lease-expired` before the branch ran. The passing mixed tests used a future lease for the foreign writer. Repeat the expired-lease probe after the preamble change and require an unchanged foreign row. Also recheck the initial presence read and write there. The global control primary key still prevents two controls named `build`. The tests cover a foreign key collision and a second control with a distinct ID.

The unchanged protocol carries worker ID, job ID and action ID. An identical delayed message from the same worker during a later compatible retry of the same action cannot be distinguished by those fields alone. Full replay protection across such attempts needs a separate attempt identifier. A pre-change running action without a stored claim requires the existing owner-requested read-only check. A legacy merge has no action ID or prior worker binding until a report records it. Keep the pilot restriction and automatic startup disabled. This change does not authenticate separate worker identities or verify external thread ownership.

No live or shared database, credentials, actual thread execution, worker process, paid calls, service changes, merge of deliverables, push, deployment, full typecheck or full build were used.
