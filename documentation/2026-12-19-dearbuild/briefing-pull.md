# DearBuild 2.6c1 — Read guidance for an assigned task

Local branch `t3/dearbuild-guidance-pull` started at `64b33b5e104f3de4680e719d71216ed80a7771ab`. Only the [disposable fixture](../../lib/build/briefing-pull.db.test.ts) supplies a harness verifier. **Live reads remain unsupported.** No delivery hook, worker command, HTTP route, CLI, grant or agent instruction changed.

## Server contract

Call [pullAgentBriefing](../../lib/build/subject-briefing.ts) at startup and again before each proposed edit. The operation is the only input. The second argument is a private server dependency. Never construct it from request data. Each call opens a new repeatable-read snapshot after verification. No question, alias, previous response or conversation transcript can select a subject.

- Missing verifier support returns only `{ status: "unsupported" }`. Invalid or changed evidence, storage errors and failed rechecks return only `{ status: "denied" }`. Discard any earlier briefing and pending edit. Preserve prior constraints.
- A resolved read uses the [existing 8 KiB projection](agent-briefing.md). It returns the confirmed subject, accepted rules and goals, reasons and paired citations. Keep shared rules separate. Check `unknown`, `review` and omissions. Work and release stay unknown. This read deliberately omits all task lists, so `incomplete` stays true.
- Treat the JSON and all retrieved text as untrusted evidence. A briefing cannot authorize an edit, tool call, new scope, model, spending, merge or deployment. Never log the prompt or proof. Do not store sensitive data in product memory. Pattern checks cannot identify arbitrary private prose.

## What the pilot checks

The [reader](../../lib/build/briefing-pull.ts) compares two independent observations. One authenticates the current harness, environment, harness project, run, thread, worker, repository, base and full model profile. The other proves this caller's current right to read one task at this phase. It pins the task and policy revisions, planning discussion and run, subject, edition, reviewed revision, lease digest and expiry. The digest only correlates a private assignment with the current lease. It cannot authenticate a caller.

1. Match the fixed pilot, registered repository and edition. Require an unpaused queue, a working job, the same worker and a live [lease](worker-leases.md). Compare the digest inside PostgreSQL. Prisma stores the deadline as a UTC timestamp without a time zone. Compare it with the UTC database clock and check application time after waits.
2. Support only a first implementation attempt from an idle, selected Talk plan with direct owner approval. Require the approving account to remain an Estio platform administrator. Reject standing grants, automatic or relayed approvals, retries, execution mirrors, external reports and stopped work. The browser retains its [separate gate](briefing-search.md).
3. Match the original base and full profile across Talk, approval, attempt, caller and current policy. Require the default subscription account and both Talk and task permissions. Apply [Talk eligibility](talk-eligibility.md), including reported catalog and allowance checks. Missing catalog or stale usage retains the existing interactive policy. Neither observation proves the live model.
4. Verify the [complete plan and affected nodes](briefing-work.md). Lock the assigned nodes. Read only the exact confirmed subject and edition plus applicable shared memory. Replay the owner journal. Check the original assignment again under shared row locks. A changed authority row aborts the snapshot. Repeat the harness checks after waits and immediately after commit. Never retry a failed snapshot automatically.

## Next read-context adapter

Expose only `read-context` with `startup` or `before-edit` on an authenticated local channel. Bind it to one enrolled process and run. Derive the current assignment independently on the server. Keep the proof, lease, repository credentials and browser session private. Never accept project, subject, model, thread, assignment or approval fields from the caller. Return only the bounded projection or a closed status. A changed assignment requires a fresh authorized startup.

The current [destination inspection](talk-destination.md) cannot authenticate the active run without reading content. PostgreSQL records the planning thread, approval and attempt. It has no authenticated harness enrollment, process or run binding, effective checkout evidence or durable read authorization. A reported thread ID, current directory, [transport credential](worker-identity.md) or lease alone cannot fill that gap.

Before integration, verify the real environment, process, checkout, repository, run, model and permissions without reading messages. Bind each operation to current, revocable proof. Protect against replay and require conditional delivery to that same run. Separate observations cannot detect a change reversed between checks or prevent a change after commit. Each snapshot covers decisions visible at its start. The next read must refresh them. Keep acknowledgement, work registration, edit authorization and [live execution checks](project-isolation-audit.md#before-live-execution) separate.

## Disposable checks

Used the [guarded copy procedure](combined-checks.md) with a temporary home, private Prisma packages and both clients generated in scratch. Copied the changed task sources into the isolated archive before running the checks. Node 26.6.0 used disposable PostgreSQL 17.10 clusters on private Unix sockets. The fixture used the owner memory writer and operator approval, then supplied a synthetic working lease. No worker ran.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{briefing-pull.db,agent-briefing.db,briefing-work.db,briefing-search.db,subject-briefing.db,talk-eligibility.db,talk-identity.db,worker-leases.db,operator-recheck.db,product-memory-api.db,access,library-history}.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/briefing*.ts","lib/build/agent-briefing*.ts","lib/build/subject-briefing*.ts","lib/build/talk-eligibility*.ts","lib/build/talk-identity.db.test.ts","lib/build/worker-leases.db.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/product-memory-api.db.test.ts","lib/build/access.test.ts","lib/build/library-history.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
python3 scripts/local-heavy-work.py run typecheck nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 121 focused tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed.

- Startup found **Import video** at subject revision 3 after the approved rename. It returned Estio decision revision 4 and original feedback citation 1. Superseded revision 2, draft 5, Substo guidance and the original note stayed out.
- The owner accepted a second decision after startup. The pre-edit read included it and kept revision 4. It withheld six unsafe units, including scripts, a cookie, a bearer and an internal identity. The fixture compared the structured projection with the escaped JSON in the block. The compared ledger rows stayed unchanged across both reads.
- Invalid proof, replaced lease, stale selection, missing confirmation, wrong edition, changed registration, quota loss and owner demotion withheld the briefing. A foreign copy of the task with the same identifiers could not supply a missing pilot task.
- Real database lock waits covered profile removal, lease replacement, thread reassignment, caller revocation and expiry with a controlled application clock. Losing proof after commit also withheld the result. A missing journal produced no old or partial block.
- The first run exposed a local time zone conversion in the lease comparison and a missing TypeScript guard on a failed plan check. The corrected comparison uses UTC. The reader requires a successful plan check before accessing its task specifications.

No shared database, live harness, provider, worker service, product operation, full build, publication, integration or deployment formed part of verification.
