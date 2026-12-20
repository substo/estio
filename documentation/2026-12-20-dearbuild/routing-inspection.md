# DearBuild 4.2b — Inspect one planning discussion

Local base `aec7d70349bd532751368d1dcf825dcb79d27545`. Only the [offline test](../../lib/build/routing-inspection.db.test.ts) calls [inspectRoutingCandidate](../../lib/build/routing-inspection.ts). Keep live inspection and delivery disconnected.

## Handoff to 4.3a

Start with the original author's pinned `ReviewHistoryEntry` and the [current filing and work evidence](association-routing.md). Choose one local planning ID from that snapshot. Pass its project, edition, event ID, classification revision, exact feature subject and local Talk ID as `RoutingCandidate`. The selection cannot name a remote thread.

Supply independent private readers and a content-free probe. Use the returned `destination` only for that same discussion and filing in [previewRouting](../../lib/build/routing-preview.ts). Discard the result after a change or wait. Do not copy the status to another selection.

| Status | Preview destination | Meaning |
| --- | --- | --- |
| `idle` | `verified` | The assigned run completed. The discussion had no active turn or pending question. |
| `busy` | `busy` | The assigned run was active or Talk had work queued or in progress. |
| `question` | `question` | The harness or Talk reported a question. Hold the matching discussion for an answer. |
| `unavailable` | `denied` | Evidence failed, changed or disagreed. Discard any earlier result. |
| `unsupported` | `unsupported` | No compatible inspection exists. Do not try another command. |

Keep the receipt, delivery history, work coverage, purpose, worker readiness and planning policy separate. The [existing defaults](../2026-12-19-dearbuild/routing-work-evidence.md) still hold. An idle observation cannot authorize a message, history read, retry, new discussion or work. Reconcile a possible earlier send against its [historical destination](routing-restart.md).

## Evidence boundary

- The private reader checks the original Estio owner, session, membership, origin and saved event. It uses the same latest selection, confirmed link, planning window and work checks as the association reader. It reads no comment, goal, Talk title or messages. Existing plan and card checks still compare stored fields for integrity.
- The current Talk must match the assignment's thread, base and full profile. The registered repository, worker ID, checkout revision, policy revision, catalog and [pinned model policy](../../lib/build/talk-eligibility.ts) must agree. External reports can block inspection. They can never select a thread.
- The [Talk verifier](../../lib/build/talk-destination.ts) requires independent current enrollment, an inspection assignment and matching unexpired worker admission. Each reader must authenticate its source and reject conflicting records. A startup receipt, saved thread link, worker poll or model catalog alone cannot establish this authority. The test supplies synthetic readers.
- The probe receives only environment, harness project and thread IDs. Its normalized contract requires the exact ownership, assignment, admission, paths, branch, effective profile, provider instance, model, account, billing, options, tools and inspection permission. A running or waiting turn must identify the assigned latest run. A pending question requires a positive request count and an explicit wait for input.
- Two owner reads surround the probe. No database lock spans the probe. The verifier compares authority versions, local bindings, discussion, work and policy again. It checks both physical Git roots, origins, commits, registration, backlink and branch before and after the probe. There is no retry or fallback.
- The [current CLI evidence](../2026-12-19-dearbuild/talk-destination.md) rules out using thread show even with a zero message limit. List summaries omit required evidence. The capability name describes a future authenticated interface. No implementation ships here.

Separate observations cannot prevent a later change or detect every change reversed between checks. Database row versions are temporary comparisons within this operation. The test cannot certify a live issuer, restored history or atomic delivery. Keep production credentials and worker activation outside this path.

## Local verification

Check `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>` with the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md). Archive the staged tree with `git archive "$(git write-tree)"`. Use a private home, temporary directory, dummy port-1 URLs and exit cleanup. Allow only local Git file transport. Copy both Prisma packages privately from the canonical dependencies. Before validation and generation, check the sole default client generator, the private root and all resolved input and output paths. Reject links. These tests need only the candidate client.

```zsh
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
echo '{"extends":"./tsconfig.json","include":["lib/build/routing-inspection*.ts","lib/build/routing-preview*.ts","lib/build/routing-association*.ts","lib/build/routing-work-evidence*.ts","lib/build/talk-destination*.ts","lib/build/talk-policy.test.ts","lib/build/talk-history.test.ts","lib/build/feature-comments.db.test.ts","lib/build/review-note-history.db.test.ts","lib/build/test-postgres.ts","lib/build/access.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-inspection.db,routing-association.db,routing-work-evidence.db,routing-preview,talk-destination,talk-history,talk-policy,review-note-history.db,feature-comments.db}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
grep -q '^# fail 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

The fixture filed **Import video** and inspected its planning discussion with the message, title, comment and goal columns hidden. Independent synthetic evidence let the preview suggest the idle discussion, wait for a busy one or hold for a question. Without that evidence the preview stayed on hold.

A correction to **Search sources** during inspection discarded the earlier result. An idea and a stale revision could not restore it. The tests also replaced the session, membership, probe, thread, worker admission and worktree. Invalid assignments, external reports, incomplete summaries and revoked models could not select another destination. The probe received exactly three identifiers. The inspection tests recorded no content operation, fallback, fetch, attempt, receipt or job. Existing Talk tests used their separate synthetic send and history operations.

The checks used Node 26.6.0, private Prisma 6.19.2 and disposable PostgreSQL 17.10 on Unix sockets. Prisma retained the existing unrelated `SetNull` warning. No actual T3 access, live credentials, shared data, provider calls, worker service, full build, push or deployment formed part of verification.

Code tree `ad3fac3d6de98e2485a9319667b6f322fa5c6eb0` passed **83 tests with zero skips**, strict focused TypeScript 5.9.3 and Git whitespace checks. Only documentation changed after this run.
