# DearBuild assigned Library briefing acceptance

The [database test](../../lib/build/briefing-assignment-flow.db.test.ts) starts from combined candidate `35f56ec153e26926955b2fb051ad8820567d3937`. It follows one Studio Library feature from owner selection through the assigned briefing reads.

1. Reconcile a synthetic Library page. Create **Import video** for both editions through the owner identity writer. Record separate original feedback and conflicting accepted decisions through the owner memory writer.
2. Select the Estio feature in Talk. Poll the queued owner message, acknowledge it on a synthetic thread and sync a simulated assistant plan. The real sync function creates one proposed job with the feature and Library page in its scope. A store claim returns no job before approval.
3. Use owner Start for the saved plan. Verify that Start records the selected card, exact approval, affected node revisions and pinned profile. Claim the job through the store. Verify the first attempt, matching conversation and live lease. A repeat claim returns no job and preserves the leased row.
4. Call `pullAgentBriefing("startup")` with the fixture verifier. It supplies simulated enrollment and caller evidence separately from the assignment observation. The assignment uses the actual saved plan, policy revision, claimed job and lease digest.
5. Draft a second Estio decision. A before-edit read still returns the original accepted guidance alone. Accept the decision and repeat the read. It now includes both decisions. Each cites decision revision 2 and the Estio feedback at revision 1. The test compares the full structured result with the rendered JSON, checks the 8 KiB limit and checks that Substo guidance, original feedback text and assignment details stay private.
6. Withhold the assignment proof and then offer a proof for the other edition. Both reads return only `{ status: "denied" }`. Rename the feature using the owner identity writer. The original assignment now fails closed while the lease remains live. Each briefing call preserves the job, conversation, product records, links, memory journal and control row.

## Local checks

Use the [guarded copy procedure](combined-checks.md) through both client generations. Copy the new test into the scratch archive if it is uncommitted. Run with IP networking blocked and PostgreSQL on private Unix sockets. Use the existing dependency link for reads and private Prisma packages for generation.

```zsh
set -e -o pipefail
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{briefing-assignment-flow.db,briefing-pull.db,conversation-claim.db,conversation-scope.db,talk-eligibility.db,library-history}.test.ts | tee focused.log
rg -q '^# skipped 0$' focused.log
cat > focused.json <<'JSON'
{"extends":"./tsconfig.json","include":["lib/build/briefing-assignment-flow.db.test.ts","lib/build/briefing-pull.db.test.ts","lib/build/conversation-claim.db.test.ts","lib/build/conversation-scope.db.test.ts","lib/build/talk-eligibility.db.test.ts","lib/build/library-history.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}
JSON
python3 scripts/local-heavy-work.py run typecheck nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 37 focused tests passed with zero skips. Strict targeted TypeScript passed under the local gate. The run used Node 26.6.0, PostgreSQL 17.10 and Prisma Client 6.19.2. The exit trap removed the temporary source copy and both generated clients. The database fixture removed its private clusters.

## Limits

The test calls the real server functions in process. It simulates Clerk and harness evidence, Talk delivery and the plan reply. Live harness enrollment, delivery, acknowledgement, model behavior and execution remain outside this check. Work and release evidence stay unknown in the briefing. No external service, worker process or shared database took part.
