# DearBuild conversation to worker claim

The [integration fixture](../../lib/build/conversation-claim.db.test.ts) checks the combined candidate at `23540e9d42695e6949ad9932e83ebf915190dfd7`. It uses the migrated pilot project, a synthetic owner and worker, and two local source records.

## Plan Start and worker claim

The operator creates a conversation. The relay polls its pending message and acknowledges delivery to a synthetic thread. A repeated acknowledgement returns the same saved conversation. The relay then saves an assistant plan, which creates the proposed task through the application.

Plan Start approves the task and resumes the queue. The approval records the owner, exact scope, project node revision and approved profile. After the owner pauses again, repeated Start leaves the queue paused. A worker claim returns no task and leaves the approval unchanged.

After an explicit resume, two simultaneous claim requests return one working job and one empty result. The job carries the same project, planning thread, base revision, profile, implementation permissions, affected node and linked dependency. The ledger records one 60-second lease and one attempt. Replaying the winning request returns no task and preserves the lease.

## Individual card approval

For a separate two-card plan, the operator uses the individual `approve` command without sending `talk-start` or a T3 Start message. The command records the selected card in the plan's started list, resumes the queue and permits a claim on the same thread. The other card stays proposed.

The [software factory guide](../software-factory.md#conversation-sync-and-plan-cards-2026-11-07) specifies Start on either a task or a plan. The [individual card button](../../app/(main)/dearbuild/progress.tsx) sends this approval command. The observed behavior matches that contract. Requiring a separate plan-wide Start after card approval would be a change to the authorization policy.

## Verification

Follow the [combined check setup](combined-checks.md) to create the isolated source copy and generate both Prisma clients. In that copy, run this focused selection:

```sh
node --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/conversation-claim.db.test.ts \
  lib/build/conversation-scope.db.test.ts \
  lib/build/daily-scope.db.test.ts
```

All 25 tests passed with zero skips on PostgreSQL 17.10 and Prisma Client 6.19.2. A strict TypeScript check covered the new test and its imports. It extended the repository configuration with `strict: true`, `noEmit: true` and `incremental: false`.

The run blocked IP networking and used private Unix sockets. The fixture calls the server functions with local synthetic context. Live sign-in, worker admission and T3 execution are outside this check. The temporary source copy, generated clients and database clusters were removed.
