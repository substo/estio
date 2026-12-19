# DearBuild 2.6c2 — Local briefing for one assigned run

Local candidate on `t3/local-briefing-bridge`, based on `667902f54ae57307d6c5e4031b4da2d0ee2ccb77`. Only the [disposable test](../../lib/build/local-briefing-bridge.db.test.ts) connects the bridge. **Live use remains unsupported.** The adapter exposes no listener, route, command, setting or worker action.

## Connection contract

1. Reserve one trusted harness process for one authorized run. Obtain the actual process handle and a dedicated inherited duplex pipe on descriptor 3. Keep the descriptor out of models, tools, descendants and logs. Start with an explicit environment allowlist. Keep database access, browser sessions, worker credentials, assignment proofs and leases in the parent.
2. Give [serveLocalBriefing](../../lib/build/local-briefing-bridge.ts) the child handle and a private enrollment. Its synchronous `current()` must authenticate the same process and return the [caller metadata](briefing-pull.md) without reading messages. Verify the effective environment, project, checkout, repository, base, run, thread, worker, model, account and permissions. Return no observation if any check fails. A thread string, PID, checkout path or worker token cannot prove enrollment.
3. Resolve `assignment(phase)` independently from current server authority. Bind the caller to one approved task, policy, plan, reviewed subject, edition and lease. Cap expiry at the lease deadline. Abort `revoked` on any loss or replacement, including a change reversed between reads. Never reuse a process or enrollment across runs. Supply no enrollment when these guarantees are unavailable.
4. Bind [localBriefingHook](../../lib/build/local-briefing-channel.ts) inside that child to a stable, opaque run object. Call `readContext("startup")` before first input. Call `readContext("before-edit")` before each proposed edit. Keep one read outstanding. The synchronous `acceptIfCurrent` must atomically compare the reservation and install the exact block into that run only. Reject changed or unavailable destinations. Keep existing constraints and the unchanged owner message outside the evidence block.
5. On `paused`, `unsupported`, disconnect or lost authority, discard the staged block and pending edit. The run's `pause()` must stop further use, including while idle. Close the hook when the run ends. Require fresh authorization and startup for a new assignment. No automatic retry or fallback exists.

## What crosses the pipe

The only operation is `read-context`. The hook adds a sequence number and random challenge to the phase. The parent rejects extra fields and out-of-order frames. Each request uses [pullAgentBriefing](../../lib/build/subject-briefing.ts) with fresh observations pinned to the original assignment. Only the phase may change. The bridge conservatively pauses on unknown or review results, including omissions and overlapping guidance.

The parent stages only the [escaped evidence block](agent-briefing.md). Both ends enforce the 8 KiB UTF-8 limit and check paired citations. The child returns a SHA-256 receipt over the exact frame. The parent checks that receipt, rechecks authority and releases the matching frame. The hook checks its deadline and run again before installation. The local read window is five seconds. The proof must cover that window. Pipe closure stops the session without sending error details.

The receipt detects a stale or changed frame. It cannot authenticate a process or prove model acknowledgement. The enrolled hook can see staged evidence. Revocation cannot retract bytes already sent. The database read covers decisions visible at snapshot start. A real supervisor must invalidate the reservation through the final conditional delivery and edit gate. Keep work registration, edit permission, spending, merge and release authority separate. Work and release stay unknown.

## Fresh questions outside Build jobs

An unassigned question cannot use this hook. The existing [interactive owner reader](../../lib/build/agent-briefing.ts) accepts an edition, the exact question and an optional reviewed selection. It checks the signed-in Estio administrator and returns advisory matches and work evidence. A new outside conversation still needs a separate owner-authorized handoff to an enrolled empty run. Bind the exact question, edition, optional selection and revocable read permission to that reservation. Recheck the owner and destination before conditional delivery. Keep the session private. Never create a synthetic Build assignment or mine a transcript to infer authority. [Current Talk inspection](talk-destination.md) cannot provide this guarantee.

## Local verification

Used [the guarded checks](combined-checks.md) with a temporary home, private Prisma package copies, both scratch clients and disposable PostgreSQL 17 on private Unix sockets. Copied only the task's `lib/build/local-briefing-*.ts` sources into the archive before verification. The local gate serialized strict TypeScript.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/local-briefing-*.ts","lib/build/briefing-pull.db.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
python3 scripts/local-heavy-work.py run typecheck nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/local-briefing-*.test.ts lib/build/briefing-pull.db.test.ts
```

The [synthetic harness](../../lib/build/local-briefing-harness.test.fixture.ts) captures input in memory on a separate test-only pipe. Its first input contains the task playbook, the exact block, the owner delimiter and an unchanged Unicode question with CRLF. Estio decision `duplicate` revision 2 retains feedback `feedback` revision 1. After owner acceptance, both pre-edit reads also contain `reuse` revision 2 with the same feedback citation. The fixture uses a real operator approval and a synthetic working lease. It does not exercise claim, a live verifier, an editor or a model.

All 27 focused tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed.

- The [channel tests](../../lib/build/local-briefing-channel.test.ts) covered fragmented and stale replies, wrong receipts, invalid UTF-8, missing or foreign citations, oversized frames, concurrent reads, expiry and a changed run or disconnect at delivery.
- The process fixture checked missing enrollment, a different process, injected fields, phase order, revocation, run replacement after staging, assignment changes, queue pause and withheld guidance. It checked the environment allowlist, empty argument list after the script name, silent stdout and stderr, closed pipes, removed revocation listeners and child exit.
- The first check exposed a macOS-added encoding key and TypeScript errors in the child launch and pipe narrowing. The fixture accepts only that system key beyond the two fixed test variables. It disables the Node 26 loader deprecation warning in the child so any other output fails the test.

Only the normal checkout registrar verified task ownership. No shared database, live harness, worker execution, external service, provider request, runtime installation, full build, publication, integration or deployment formed part of verification.
