# DearBuild E1 — Keep outside reports separate from Talk history

19 December 2026 · Local branch `t3/contain-external-history` · Base `92ed140f45ec8f750c48fb0be51ae98e6dbef503`

**Keep live relay and execution disabled.** This is the first containment step for [E1](project-isolation-audit.md#before-live-execution). It changes no activation or release gate.

## Reproduction on the base

A disposable PostgreSQL fixture called the real [report](../../app/api/build/external/route.ts), [operator](../../app/api/build/route.ts) and [worker](../../app/api/build/worker/route.ts) handlers in process. It simulated the administrator session and used separate random test bearers. No request reached a service.

1. Register a working report with a synthetic UUID and a work key. The [writer](../../lib/build/external.ts) stores the UUID in both `checkpoint.external.threadId` and `checkpoint.t3.threadId`.
2. Call `talk-job` as the administrator. The handler created an execution mirror. The next `talk-poll` returned the reported UUID.
3. Submit an invented assistant message through `talk-sync`. The detail GET returned the message. The history command expanded the limit to 120. Repeating `talk-job` returned the same transcript. The queue stayed paused.

## Containment and recovery

[Execution thread selection](../../lib/build/conversations.ts) now withholds the thread if the job ID or key starts with `external-t3:`, the state starts with `external-`, or the checkpoint contains an `external` field. Each marker suffices. Agreement between two copies of a report supplies no independent evidence. Only a valid internal `t3.threadId` remains eligible for the existing [Talk checks](../../lib/build/talk.ts).

The same scoped lookup serves creation and saved mirrors. Direct reads and commands reject these mirrors. Polls skip them. A late sync, an error report or a retry cannot replace saved messages. The change requires no data repair, migration or deletion. Keep the saved rows private for recovery. A rollback to the old reader would expose those rows again. Drain old readers and outstanding polls before use.

[Product](../../app/(main)/dearbuild/progress.tsx), filtered results and both [Needs you](../../app/(main)/dearbuild/workspace.tsx) paths use the same **Open conversation** control. Reports, technical evidence and valid **From conversation** links remain available. A report that names an existing planning thread cannot disable that discussion. The server still checks access, project, task links and thread agreement independently of the button.

## Local checks

Used the [isolated recipe](combined-checks.md) with a temporary home, file-only Git transport and the canonical dependency link. I copied the Prisma 6.19.2 packages privately and generated both clients in the temporary copy. Node 26.6.0 ran serially at reduced priority. PostgreSQL 17.10 used private Unix sockets. I waited for the local gate to clear before client generation and testing.

- The [database cases](../../lib/build/external-history.db.test.ts) cover report updates, saved transcripts, duplicate and conflicting fields, independent markers, error and success retries, impersonation, late sync and unchanged queue state. They also check split internal execution, planning, and cursor replay past 25 older external mirrors.
- The [offline Workspace cases](../../app/(main)/dearbuild/access-denial.browser.test.ts) use intercepted requests in Chrome at 1440 × 844 and 390 × 844. They check a report fragment, evidence, filtered-empty and populated search, keyboard navigation, focus return, internal command and detail requests, and denial with a late response. [History checks](../../lib/build/talk-history.db.test.ts) also cover receipt privacy on workspace, detail and command responses.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{external-history.db,external,project-access.db,conversation-scope.db,conversation-claim.db,conversations,talk-history,talk-history.db,talk-policy,talk-identity.db,talk-eligibility.db,talk-poll-cursor,talk-poll-fairness.db,operator-recheck.db,worker-identity.db,worker-action-scope.db,worker-leases.db,workspace-view,workspace-scope.db,features,product-links,product-links.db,product-links-api.db,product-map-identity,access,build,story,t3}.test.ts lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts 'app/(main)/dearbuild/access-denial.browser.test.ts'
echo '{"extends":"./tsconfig.json","include":["lib/build/talk*.ts","lib/build/conversation*.ts","lib/build/external*.ts","lib/build/worker-identity.db.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/workspace*.ts","lib/build/product-links*.ts","app/api/build/**/*.ts","app/(main)/dearbuild/*.browser.test.ts","app/(main)/dearbuild/workspace.tsx"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

**297 focused tests passed with zero skips.** After updating the Settings guide, all 11 repeated browser and database checks passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed.

## Remaining limits

- An internal link still cannot prove T3 environment, project, repository, ownership, model or permissions. Sync still lacks proof of the exact source thread and poll. Already returned work cannot be recalled. Keep [2.6b3](phase-2.md#remaining-agent-delivery-sequence) open.
- Each worker loop still needs independent destination, checkout, registration and admission checks. Recheck authority before dispatch. Preserve [model eligibility](talk-eligibility.md), [worker drain requirements](worker-identity.md) and [action attempt checks](action-attempts.md).
- [Action claims](../../lib/build/store.ts) still use their own approval, delivery and checkpoint checks. They do not use the mirror filter. Check mixed or restored records independently before any action, status check or retry. Verify both Git destinations and keep the release gates in force.
- No shared database, real sign-in, real T3 operation, live request, provider call, worker, full build, publication, release integration or deployment formed part of this test.
