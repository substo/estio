# DearBuild 2.6b1a — Reach eligible Talk questions

19 December 2026 · `t3/talk-poll-fairness` · Base `a2e9a56a3a23c12225cbbb3aa8382d4fdffcc596`

**Keep live relay disabled.** This fixes [poll starvation](phase-2.md#queue-and-display-limits-reproduced). A poll grants no authority to send, claim work or start a worker.

## Reproduction and result

Before editing server code, I called the original [worker POST](../../app/api/build/worker/route.ts) in process against disposable PostgreSQL. Each group had older questions with a revoked profile and one eligible question. Three polls without receipts left every discussion unchanged. With 24 holds, both questions appeared on every poll. With 25, 26 or 100 holds, neither appeared.

The [regression](../../lib/build/talk-poll-fairness.db.test.ts) passes the cursor from each successful response to the next request. It repeats each sweep without receipts. With 24, 25, 26 and 127 holds per group, both questions first appeared on polls 1, 2, 2 and 6 respectively. Complete discussion, control and job rows matched their original values.

## Progress and limits

- [pollTalks](../../lib/build/talk.ts) scans active and background discussions independently. Each group starts at its oldest unlocked row. The ordering is `(updatedAt, id)`. Explicit timestamp casts preserve the stored milliseconds in a non-UTC PostgreSQL session.
- The server locks and checks up to 25 candidates per group. It returns up to five eligible results from each. If a sixth qualifies, the next poll resumes after the fifth result. Otherwise a full page advances past all 25 rows, including holds. A short completed page restarts that group on the next poll. An empty continuation retries from the start once in the same poll.
- For a stable group with N unlocked rows, one sweep reaches every eligible row within `ceil(N / 5)` successful sequential polls from the start. Each nonfinal page advances at least five rows. With H leading holds, the first eligible row appears by poll `floor(H / 25) + 1`. No delivery or timestamp change is required.
- The first page fixes the latest timestamp for that sweep. Only a full first page needs a separate one-row lookup. This keeps later sync updates from extending the sweep indefinitely. A row skipped by `FOR SHARE SKIP LOCKED`, moved behind the cursor, restored or newly added can wait for the next sweep. Continuous changes, repeated locks or restarts have no fixed latency guarantee.
- The bounds cover candidate reads, checks and locks. There is no growing offset or loop through the backlog. PostgreSQL can still inspect more rows when sorting, filtering or skipping locks. No schema or index changed.
- Every page repeats the [project and worker checks](worker-identity.md), [conversation checks](conversation-scope.md), [selected subject check](talk-identity.md) and [locked policy check](talk-eligibility.md) as applicable. A revocation committed before the policy lock wins. Dispatch after commit, concurrent duplicate reads, registration changes after dispatch and actual thread ownership remain separate [live delivery risks](project-isolation-audit.md#before-live-execution).

## Cursor and rollback

The [worker loop](../../scripts/build-worker.ts) keeps one optional `cursor` in local memory. It echoes the string only on `talk-poll`. The worker discards it on error or restart. The next request also works with a rolled-back server that rejects unknown fields. An old worker can ignore the response field but always starts at the front. Both updates are required for progress.

The [server](../../lib/build/talk-poll-cursor.ts) uses Web Crypto AES-GCM with a fresh IV and a private, non-exportable instance key. The authenticated context includes the protocol, project and worker. A fixed-size encrypted value hides both positions, including empty groups. It contains only ordering keys and timestamp bounds. The ID allowance covers generated IDs and `execution-` plus a 120-byte job ID. No process-wide list, worker position, stored checkpoint, new credential or database write is required.

A missing, damaged or differently bound token restarts the scan. Invalid types and oversized inputs fail validation. Replaying a token repeats the checks. A server restart or slot switch loses the key. Progress assumes consecutive requests reach the same server instance. Alternating between instances with independent keys can repeatedly restart the scan.

## Local verification

Used the [isolated recipe](combined-checks.md), the canonical dependency link, a temporary home and file-only Git transport. Node 26.6.0 used two private Prisma 6.19.2 clients and PostgreSQL 17.10 on private Unix sockets. The real POST handler received synthetic credentials and returned no-store responses. The [worker loop test](../../lib/build/talk-poll-cursor.test.ts) used a VM with fake transport and suspended unrelated loops.

The tests cover tied timestamps, independent groups, lock release, a moving tail, a deleted boundary, replay, tampering, restored message IDs and cross-project collisions. While the poll waited on policy, a second transaction saw exactly 25 locked discussions per group. Cancelling the blocked query rolled back the poll. A separate committed revocation withheld both groups. The tests also check stale subjects, invalid execution mirrors, worker changes and rejection of the reporting credential.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{talk-poll-cursor,talk-poll-fairness.db,talk-eligibility.db,talk-identity.db,conversation-scope.db,conversation-claim.db,operator-recheck.db,worker-identity.db,worker-leases.db,worker-admission.db,workspace-scope.db,daily-scope.db,worker-action-scope.db,product-identity-store.db,agent-briefing.db,briefing-work.db,access,build,conversations,talk-policy,t3,product-identity,product-identity-contract,design-system,external,features,project-access.db,watch-receipts.db,product-map-identity,workspace-view,product-identity-api.db,product-identity-page.db,worker-action-transport,worker-diagnostics}.test.ts \
  lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/talk*.ts","lib/build/conversation*.ts","lib/build/worker-identity.db.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/agent-briefing.db.test.ts","lib/build/briefing-work.db.test.ts","app/api/build/**/*.ts","scripts/build-worker.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
python3 scripts/local-heavy-work.py run typecheck nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

**327 tests passed, zero skipped.** Targeted strict TypeScript and Git whitespace checks passed. No live request, real worker, provider, shared database, full build, push, release integration or deployment ran. The held-question display and transcript work remain separate.
