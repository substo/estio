# DearBuild 2.6b3b — Verify the Talk destination before reading or sending

Local candidate on `t3/talk-destination-verifier`. The clean checkout fast-forwarded from `f074b587` to `62849297296177548a9e0161785b95a0407ac490` before edits.

**Keep live relay disabled.** Only the [offline tests](../../lib/build/talk-destination.test.ts) call the [verifier](../../lib/build/talk-destination.ts). The [worker loop](../../scripts/build-worker.ts) still calls the existing [talkTurn](../../lib/build/t3.ts). This change gives that path no new protection.

## What the available CLI can prove

I checked repository sources and the static application package for T3 Code Nightly `0.1.16-nightly.20261212.6106`. I did not run T3 or inspect its live state. The findings apply to that bundle. The active CLI or server could differ.

| Path | Static evidence | Decision |
| --- | --- | --- |
| `thread show` | `showThread` requests one message by default. [System Health](../../scripts/health/t3.ts) requests zero for a separate check. In `apps/server/dist/binCli-D5UYe-k5.mjs`, `cli.thread.show` calls `cli.thread.readLatestMessages`. It reads one item, then enters a message read loop at least once. It slices the result afterwards. | Even a zero print limit cannot establish a content-free inspection. Filtering JSON or dropping the messages afterwards is too late. |
| `thread list` | The CLI reads project thread summaries. The list schema in `apps/server/dist/src-CAerc8Mi.mjs` includes the project, thread, provider, model, status and latest run. It omits the worktree, branch, active run and pending request count. | A possible summary source only. It cannot prove the full destination, environment, assignment or effective permissions. |
| `thread configure` | The read form returns model selection and options. | Insufficient for ownership. A manifest also cannot prove the settings on a thread. |
| `thread start` and `thread send` | The current Talk start supplies the prompt before learning the new thread ID. Continuation passes the thread ID and stdin. | No verified empty reservation or conditional delivery was established. Both paths remain unsupported here. |

## Offline boundary

The adapter accepts one operation. Missing metadata support returns `unsupported`. Invalid or unavailable evidence yields `denied` without private diagnostics. There is no default command, fallback model, automatic retry or thread creation.

- The request selects a discussion and operation. A private worker binding and a separately authorized assignment must agree. Both readers must return current, unique records. Neither reader may derive authority from a poll, progress report, CLI response or current directory. The test supplies these readers. Production enrollment and storage remain open.
- The assignment pins the pilot project, repository, worker, environment, T3 project, checkout, thread, branch, worktree, revisions, profile and previous run. The metadata probe receives only environment, T3 project and thread IDs. Its normalized observations are requirements for a future transport. The fixture supplies independent synthetic observations.
- The verifier uses [existing local Git probes](../../lib/build/worker-diagnostics.ts) on both roots. It checks physical paths, device and inode pairs, configured and effective origin, common Git directory, commits, branch, worktree registration and the Git backlink. Enrollment must preserve the original identities across operations. A changed checkout needs independent review.
- A history request needs a separate history assignment. It supplies no prompt or poll profile. The observed provider, model, account, billing, options and tools must agree with the assigned profile. Only a completed, identified previous run qualifies. Active runs, pending requests, waiting, settled, archived and snoozed threads stay closed. Internal execution mirrors may read only. Keep the existing [external source checks](external-history.md).
- A send also requires the exact validated profile and base. It requires an enabled default subscription account with review and Git read permissions. A first turn requires an explicit first-turn assignment for an already reserved, idle, empty thread at the enrolled checkout revision. Its request has a null thread ID. The private assignment supplies the exact reserved ID. An absent thread on a later send fails.
- Each operation compares the observations with the assignment and rechecks local evidence after the metadata wait. A send repeats the checks after prompt preparation, before releasing the text. A history read checks the returned source, message schema, count and byte limit. It repeats verification before returning the transcript. A late mismatch discards the result.

## Checks

All **31 focused tests passed with zero skips**, including 11 destination tests. Strict targeted TypeScript and Git whitespace checks passed. Node 26.6.0 used a disposable home and temporary directories. Git transport allowed local files only. The checkout initially had no dependency link. I linked the existing canonical packages for reading. No client generation ran.

The initial conversation regression could not construct its imported Prisma client without a URL. The [inert port-1 setting](combined-checks.md) resolved initialization. The tests issued no database queries. Run the following in a fresh zsh session from the checkout root when the [local gate](../../scripts/local-heavy-work.py) is free.

```zsh
set -eu -o pipefail
scratch=$(mktemp -d /private/tmp/dearbuild-talk.XXXXXXXX)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/home" "$scratch/tmp"
env -i HOME="$scratch/home" TMPDIR="$scratch/tmp" PATH=/opt/homebrew/bin:/usr/bin:/bin GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_ALLOW_PROTOCOL=file GIT_TERMINAL_PROMPT=0 NODE_ENV=test DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_fixture GOMAXPROCS=2 UV_THREADPOOL_SIZE=2 nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{talk-destination,talk-history,talk-policy,conversations,t3}.test.ts
echo '{"extends":"'"$PWD"'/tsconfig.json","include":["'"$PWD"'/lib/build/talk-destination*.ts","'"$PWD"'/lib/build/talk-history.test.ts","'"$PWD"'/lib/build/talk-policy.test.ts","'"$PWD"'/lib/build/t3.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true,"typeRoots":["'"$PWD"'/node_modules/@types"],"types":["node"]}}' > "$scratch/tsconfig.json"
python3 scripts/local-heavy-work.py run typecheck nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p "$scratch/tsconfig.json" --pretty false
```

The tests used disposable Git repositories and fake transports. Swapped environments, projects, threads, profile drift, run conflicts, missing evidence and unsupported probes made zero prompt and history calls. They also rejected rewritten origins, an unrelated clone, linked aliases, a changed branch or commit and a replaced directory with identical Git links. A change during prompt preparation stopped delivery. A late source or binding change withheld history. The positive cases captured the exact Unicode and CRLF prompt and returned bounded history. A lost send response returned `uncertain` after one attempt.

No live request, actual T3 call, worker service, shared database, credentials, full build, publication, integration or deployment formed part of verification. The [checkout registrar](../../scripts/worktree_closeout.py) requires a real thread show with one message. Verified T3 registration remains pending under the offline restriction. Retain the unpublished checkout.

## Before integration

1. Obtain a genuine content-free inspection and a transport that checks the same destination atomically with the operation. Separate checks can race a replacement, reassignment, profile change or competing run. They cannot detect a change that was reversed between observations. Git identity alone cannot attest to clean files, a trustworthy process or current server authority.
2. Keep the [worker identity and drain rules](worker-identity.md), [storage safeguards](worker-storage.md), startup admission and [isolation gates](project-isolation-audit.md). Verify each independent loop and its target. Recheck current server policy, permissions, capacity, subject, worker registration and assignment before dispatch. Preserve [action source checks](action-source.md).
3. Complete [2.6b3c](phase-2.md#what-remains-before-delivery). Bind poll, attempt, destination, policy, exact ordered messages, run and subsequent sync to durable receipts. Reject late, swapped and repeated reports. Preserve uncertain outcomes for review. A `submitted` result only records a transport return. It proves neither delivery nor agent acknowledgement.
4. Preserve [original messages and echo checks](talk-history.md) when integrating the real history adapter. Keep [briefing refresh](agent-briefing.md), first-turn reservation, active-run history, recovery, startup and live acceptance separate. No enablement switch changed.
