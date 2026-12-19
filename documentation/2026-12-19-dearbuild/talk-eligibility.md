# DearBuild 2.6b1 — Check Talk model access on the server

19 December 2026 · `t3/talk-model-eligibility` · Base `96bcb6fb209cb6f0b83c6117be5bcd3210917204`

**Keep live delivery disabled.** This covers the server portion of [E2](project-isolation-audit.md). No caller sends the [new briefing](agent-briefing.md).

## When the server checks

[Talk](../../lib/build/talk.ts) uses read committed transactions. [lockTalkPolicy](../../lib/build/talk-eligibility.ts) reads the pilot's existing BuildControl row with `FOR SHARE`. It never creates a control. The lock lasts through commit.

1. For a new discussion, check any selected subject under lock. Read current policy before insertion. Keep the existing worker head requirement. Auto uses the shared Hard review preference and allowance order. An explicit choice limits the candidates to that ID.
2. For another owner message, lock the discussion. Check links, selection and any linked task scope. Read current policy and check the whole saved profile. A supplied ID must agree. An unavailable model returns 409 without appending or changing state. Both writes retain the [final administrator check](operator-recheck.md).
3. For `talk-poll`, take shared locks on candidate discussions. Check links and recheck any pending turn's [selected subject](talk-identity.md). Read policy after these waits. Verify each pending turn against that same locked policy before returning it. A committed revocation before the policy lock wins. A later policy change waits for commit.

The shared selector requires an enabled subscription profile with review permission, `git-read` and Estio repository scope. Existing capacity stops and fresh allowance readings at or below 3% block the turn. Unknown allowance retains the existing interactive routing rules. A reported catalog must contain the provider and model. Older controls without a catalog still use the approved profiles. No server check proves the catalog is fresh.

The saved JSON must match a complete validated policy entry. This includes ID, provider, model, account, billing, options, quota bucket, permissions, scope, quality, concurrency, attempt limit and fallback IDs. Object key order can change. Array order matters. Invalid profile policy, ambiguous IDs and malformed routing inputs withhold sends. Changing the policy revision or the order of profiles alone does not invalidate a choice. Never substitute another model for a saved profile.

## Held messages and history

- Poll omits a held turn entirely. It leaves messages, delivery flags, timestamps, state, task approvals and the queue untouched. Restoring the exact eligible choice permits the same queued IDs again. Check delivery evidence before restoration if a prior send is uncertain.
- Poll checks up to 25 unlocked rows per group, oldest first. It returns up to five active and five background rows. A busy row can wait for another poll. A persistent backlog of 25 held rows in one group can still hide later work.
- One send must fit the existing 50-ID acknowledgement limit. A further owner message gets 409. An oversized saved turn stays on hold to avoid extra model calls. History trimming preserves pending messages.
- Bound conversations with no pending turn and valid execution mirrors can still request history. They receive IDs and the history limit with empty text, null profile and base, and no pending messages. Only an eligible first turn receives the existing playbook and general memory. Sync and receipt responses return only conversation and thread IDs. They cannot expose a newer queued message.
- The [conversation rules](conversation-scope.md) still govern incoming transcripts, fresh Start, replay prevention and execution mirrors. Talk model eligibility grants no job authority. Job selection, approval, capacity handling and pause behavior stay separate.

## Disposable evidence

The clean task checkout fast-forwarded from `f074b587`. The local heavy-work check found no priority build. I used the [isolated recipe](combined-checks.md), the canonical dependency link, a temporary home and file-only Git transport. Both Prisma 6.19.2 clients were generated in scratch. Node 26.6.0 used disposable PostgreSQL 17.10 clusters on private Unix sockets.

Before changing server code, I queued an explicit choice and removed all profiles through the operator handler. A new request returned 409. The original poll still returned the synthetic account, question and project memory. The [regression](../../lib/build/talk-eligibility.db.test.ts) now requires an empty poll and unchanged discussion.

Tests observed policy lock waits in PostgreSQL during creation, reply and poll. Revocation won all three races. Restoration preserved the pending ID. Additional cases covered concurrent replies, changed settings under one ID, missing read access, malformed entries, capacity, stale subjects, waiting threads and history. Eight held rows preceded eligible turns in each group. Both groups returned five eligible rows. Scope, administrator, Start, claim and lease regressions passed.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{talk-eligibility.db,talk-identity.db,conversation-scope.db,conversation-claim.db,operator-recheck.db,worker-identity.db,worker-leases.db,worker-admission.db,workspace-scope.db,daily-scope.db,worker-action-scope.db,product-identity-store.db,agent-briefing.db,briefing-work.db,access,build,conversations,talk-policy,t3,product-identity,product-identity-contract}.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/talk*.ts","lib/build/conversation*.ts","lib/build/worker-identity.db.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/agent-briefing.db.test.ts","lib/build/briefing-work.db.test.ts","app/api/build/**/*.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

**206 tests passed, zero skipped.** Targeted strict TypeScript and Git whitespace checks passed. The tests used simulated sessions, in-process requests and fake adapters. No shared database, live request, real worker, provider, full build, push, release integration or deployment ran.

## Remaining delivery work

Poll commits before HTTP delivery. Its locks cannot retract a returned payload or prevent two polls from reading the same pending turn. A revocation after commit can precede a send. A temporary policy change restored before the check leaves no proof of the interruption.

- Before dispatch, reload and lock the current conversation and project policy. Use `(await lockTalkPolicy(tx, project)).pinned(talk.profile)` on the saved row. Recheck the selection, destination, pending IDs and independent worker authority. Never reuse a previous poll's decision.
- Before any thread read or send, independently verify T3 environment, project, repository, ownership and actual provider, model, account and permissions. An existing thread send currently supplies only the thread ID and text. A reported thread ID cannot establish ownership.
- Bind poll, dispatch, delivery acknowledgement and sync to the verified thread, worker, policy and exact turn. The current `talk-sent` still records a matching delivery report. It cannot prove which poll authorized the send. Define expiry, revocation, replay protection and recovery for uncertain outcomes before enabling delivery.
- Keep the separate [worker registration and drain requirements](worker-identity.md), startup checks and E1–E3 gates. This change gives no live delivery guarantee.
