# DearBuild 2.6c3b — One first question in a reserved run

**Offline only.** The clean branch `t3/local-briefing-adapter` fast-forwarded to `4673370f8086cd8e02d1208824b9cdcd06b15941` before edits. Only the [disposable test](../../lib/build/new-conversation-bridge.db.test.ts) connects this adapter. No application, worker, provider, configuration or agent instruction changed.

## Private parent

1. Obtain the exact owner question, edition and optional reviewed selection independently of the harness. Use the [first-question reader](new-conversation-briefing.md) for private owner review. Keep any suggestion, ambiguity or clarification on that surface. A match grants no permission.
2. Require the owner's explicit selection of the current subject, revision and edition. Obtain a separate `read-guidance` grant for that exact intent and enrollment. Preserve leading and trailing spaces, CRLF and Unicode. Never shorten the question or fall back to search.
3. Reserve a trusted process with a dedicated inherited duplex pipe on descriptor 3. Keep the pipe away from the model, tools, descendants and logs. Allowlist the child environment. Keep private enrollment, intent, grant, account evidence, database access and credentials in the parent.
4. Give [serveFirstQuestion](../../lib/build/new-conversation-bridge.ts) the actual child handle. Supply independent synchronous observations of the original intent, current grant and destination. The destination must identify that process, a stable reservation object, the enrolled run and its exact pending question. Require an empty, idle, reserved thread with no wait or pending requests. Abort the signal on any loss or replacement, even if later reversed.
5. The parent consumes the process, reservation, grant ID, enrollment ID, thread ID and run ID before awaiting a request. This prevents concurrent use and retries in one parent module. Failure or uncertainty requires a fresh reservation and permission. Missing support closes the pipe. No path creates a discussion, job or lease.

## Conditional installation

The [harness hook](../../lib/build/new-conversation-hook.ts) takes the inherited pipe and a private getter for one stable run object. The pending question already belongs to that run. Call the hook before its first input. No scope, operation, proof, selection or question argument is accepted from a model.

- The only request contains a fresh challenge and a digest over that challenge and the exact local question. The parent compares it with the independently authorized question. The digest cannot authenticate the child. Keep it private.
- The parent calls [readNewConversationBriefing](../../lib/build/subject-briefing.ts) with the pinned proof. Only an explicit `found` result for that selection qualifies. The sole payload is the [escaped guidance block](agent-briefing.md). Both ends use the [assigned-run channel checks](../../lib/build/local-briefing-channel.ts) for framing, UTF-8 size and paired citations. Work and release stay unknown.
- The frame includes a fresh parent challenge. The hook acknowledges the exact frame with a digest. The parent checks the proof again and repeats the database read. Any change in the result prevents release. Both proofs must cover the five-second read window. No failed read is retried.
- The hook checks the matching release, deadline, same run object, reservation, empty state and exact question. Its synchronous `acceptIfCurrent` must compare these conditions atomically with installation. Keep the existing constraints, then the block, then the original owner message once. On failure, `pause()` must discard pending input and stop the run.
- `acknowledged` records only the hook's matching installation receipt. A missing or wrong receipt after release leaves the outcome `uncertain`. Stop for private review. Never resend automatically. The [assigned-job startup and pre-edit flow](local-briefing-bridge.md) remains separate.

## Disposable checks

Used the [guarded copy procedure](combined-checks.md) on the staged Git tree with a temporary home. The local heavy-work gate covered the script. The sandbox denied outbound IP connections. Both Prisma 6.19.2 generations used private package copies and checked paths in scratch. The tests used Node 26.6.0 and disposable PostgreSQL 17.10 on private Unix sockets. The exit trap removed the temporary source copy and clients.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/new-conversation*.ts","lib/build/local-briefing*.ts","lib/build/briefing*.ts","lib/build/subject-briefing*.ts","lib/build/agent-briefing*.ts","lib/build/talk-eligibility*.ts","lib/build/operator-recheck.db.test.ts","lib/build/library-history.test.ts","lib/build/access.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{new-conversation-bridge.db,new-conversation-briefing.db,local-briefing-channel,local-briefing-bridge.db,briefing-pull.db,briefing-assignment-flow.db,agent-briefing.db,briefing-search.db,briefing-work.db,subject-briefing.db,talk-eligibility.db,operator-recheck.db,library-history,access}.test.ts
```

All 132 focused tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed.

The [synthetic child](../../lib/build/new-conversation-harness.test.fixture.ts) captures the pipe and first input in memory on a separate test-only descriptor. Its process arguments and environment contain no proof. Standard output and standard error stay silent.

- “Improve how we add videos.” resolved through **Add source** to **Import video**, revision 3. Only the private owner read returned the candidate. A separate selection and grant allowed Estio decision `estio-duplicate` revision 4 with `estio-feedback` revision 1. The decision preserves human notes on URL reuse. The Substo decision, original notes, superseded rule and pending edit stayed out.
- The test compared the complete frame and simulated input, including the original spaces, CRLF and emoji. It checked failed requests, wrong processes, expired proof, replay, altered questions, injected operations and changed reservations. PostgreSQL lock waits exercised revocation, altered intent, expiry and reservation replacement. Demotion and subject changes after staging prevented release.
- The fixture compared ledger rows before and after the checks. The queue stayed paused with zero jobs and zero discussions. The separate assigned-job suite still exercised startup and repeated pre-edit refresh.

## Before live use

- Establish [content-free destination verification](talk-destination.md) for the real process, environment, project, repository, checkout, commit, permissions, effective model, account, thread and run. The available Talk path cannot prove the required reservation. Never inspect a transcript to infer authority.
- Authenticate the original owner without impersonation. Verify independent disclosure consent, revocation and expiry. Provide durable, atomic replay protection across restarts and supervisors. This local guard lasts only for the parent module's lifetime.
- Enforce reservation loss and revocation through the final conditional installation. Separate observations can miss a change and reversal. A decision can change after the last snapshot. The trusted hook can see staged evidence. Revocation cannot recall those bytes. Filtering can miss sensitive prose.
- Verify actual input ordering, transcript fidelity, receipts, interruption recovery and agent acknowledgement independently. Keep work registration, edit permission, spending, merge and deployment separate. Follow the [live execution checks](project-isolation-audit.md#before-live-execution).

No live T3 call, real delivery, shared database, provider, full build, publication, integration or deployment took part. The [checkout registrar](../../scripts/worktree_closeout.py) requires a live T3 message read. Registration remains pending under the offline restriction. Retain the unpublished checkout.
