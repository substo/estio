# DearBuild 4.1b1 — Store one Library routing event

Local branch `t3/durable-routing-inbox` started at reviewed base `bb1f35139a6101223d05151493a0f981e0d3957a`. Only [offline tests](../../lib/build/routing-inbox.db.test.ts) call the [server service](../../lib/build/routing-inbox.ts). Keep delivery disabled.

## Storage contract

Use the untouched owner POST for authority only. Supply the operation independently on the server. Never accept these evidence objects from a browser. Keep the results, digests and identifiers private. The [owner gate](../2026-12-19-dearbuild/review-note-association.md) checks the original author, active Estio administrator, session, project, edition, origin and OWNER membership. It repeats checks after waits. A session change invisible to the request can escape detection.

The original [Library observation](../2026-12-19-dearbuild/review-note-migration.md) is the save receipt. Match its event ID and exact millisecond timestamp within the authorized project and edition. Recover a lost save response through authorized history. Never reconstruct the note from a retry, copy its text or infer intent from it.

| Operation | Evidence and result |
| --- | --- |
| `inspect` | Read one event. An absent inbox returns null. A marker without attempts returns `held`. Neither result proves that nothing was sent. |
| `recover` | Insert a missing marker for the exact saved note. Repeat after interruption. Return the existing evidence on replay. No scan or background consumer runs. |
| `attempt` | Record an independently checked attempt with a fresh UUID and history proof reference. Require explicit `verified-unsent` for the first attempt. A retry requires `verified-rejection`, the immediately preceding rejection receipt and a fresh proof. A successful insert is already `uncertain`. No lease expires. |
| `receipt` | Require the full original binding and a unique verified receipt ID. Record `rejected` only for proof that the destination did not accept the message. Record `confirmed` only for proof of that exact delivery. Missing, ambiguous or lost evidence leaves the attempt uncertain. |

A retry of the latest identical operation returns stored evidence. A competing attempt or stale report cannot change the current attempt. Treat null, exceptions and lost replies as unavailable. Reauthorize and inspect before reconciliation. Never retry a send on that basis.

The [migration](../../prisma/migrations/20261219318000_dearbuild_routing_inbox/migration.sql) makes all three records append-only. The project and event key references one original. Each numbered attempt references its exact [owner classification](../2026-12-19-dearbuild/review-note-association-storage.md). A unique sequence and a required preceding rejection prevent branching. Each attempt can have only one terminal receipt. Database timestamps can tie. Use sequence order.

Every operation takes the Build writer lock and the project row lock under read committed. The project write guards must remain enabled. New attempts read the actual journal head after waiting. They require a filed request, the same complete Library comparison and an eligible idle planning Talk with the exact feature revision and edition. A changed comparison can require a new owner review. SQL also locks the current graph and Talk rows. The scoped Talk ID and SHA-256 digest of the local thread ID preserve the historical destination. A mutable Talk can later close or disappear. Its current contents cannot prove earlier delivery.

A correction or removal cannot select an older journal entry. Historical receipts still attach to the exact outstanding attempt, even after removal. A confirmed delivery permanently blocks another attempt for that event. A correction alone never authorizes a retry.

## Authority and next handoff

The fixture supplies synthetic history, policy revision, worker binding and receipt evidence. The service checks identity and consistency only. A UUID, digest, local Talk link or owner request cannot establish provenance. No real proof issuer, policy reader, claim, queue, dispatch, model call or application caller exists here.

Before 4.1c, provide independent, current evidence for complete prior attempts, outcome, open work, policy, worker admission and [destination ownership](../2026-12-19-dearbuild/talk-destination.md). Bind each proof to the exact scoped operation. Verify message identity and rejection semantics in a simulated harness. Test revocation, worker loss, busy destinations, interrupted sends and conflicting acknowledgements. Keep execution approval, publication and verified behavior separate. Never interpret a storage response as permission to send.

## Rollback and recovery

Stop writers and delivery. Keep the additive schema and all rows during application rollback. Inspect the migration ledger and schema after failure. The migration uses one transaction with a five-second lock timeout. Protect function ownership, DDL, triggers, replication and default grants. Restrict inserts to trusted server code. Exclude database timestamps from insert grants.

Restore a verified backup in isolation. Purge Review tickets. Compare original notes, all classification revisions, inbox keys, contiguous attempts, proof references and receipts with trusted records. Check indexes, foreign keys, enabled triggers and project restrictions. Restore can load rows before triggers exist. Reconcile all later activity independently. An older backup can omit a send. Keep dispatch stopped on any gap or disagreement.

## Local rehearsal

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f` with a fresh script. Follow [combined checks](../2026-12-19-dearbuild/combined-checks.md) through the legacy client export. Archive the staged code with `git archive "$(git write-tree)"`. Use a private home in the archive. This checkout had no dependency link. The script read dependencies from the canonical checkout and copied Prisma packages privately.

Add the schema from the reviewed base as `pre-inbox.prisma` with output `./pre-inbox-client`. Check all three schemas and all output paths on every iteration. Reject links and unexpected generator or output declarations. Validate and generate only inside the guard. Keep the dummy URLs, private PostgreSQL paths and exit cleanup. Run the following inside the same archive with `set -e -o pipefail`.

```zsh
export DEARBUILD_TEST_PRE_INBOX_CLIENT="$(pwd -P)/pre-inbox-client"
nice -n 18 node scripts/test-dearbuild-project-migration.cjs --prepared-clients
echo '{"extends":"./tsconfig.json","include":["lib/build/routing-*.ts","lib/build/review-note*.ts","lib/build/subject-discussions*.ts","lib/build/test-postgres.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-*.test,review-note-association-storage.db.test,review-note-association.db.test,review-note-history.db.test,review-note-features.db.test,review-note-storage.db.test,review-note-transaction.db.test,subject-discussions.db.test}.ts | tee result.log
grep -q '^# skipped 0$' result.log
grep -q '^# fail 0$' result.log
```

## Results

Code tree `17d055e05a153c58d37e7fd5659f48b3b31b6ac7` passed **127 tests with zero skips**, strict focused TypeScript and Git whitespace checks. Only this record changed afterward. Node 26.6.0 used private Prisma 6.19.2 clients and disposable PostgreSQL 17.10 on Unix sockets. All three schemas retained an unrelated `SetNull` warning.

- The [migration drill](../../scripts/test-dearbuild-project-migration.cjs) checked empty, populated, repeated and restored fixtures. A forced error rolled back all three tables and the function. Reapplying the committed migration failed safely on the existing table. The Build schema comparison found no Prisma differences. The preceding client read the original and appended a correction without routing access.
- The first graph test guessed the edge ID and failed during setup. The corrected test reads the journal link. An interrupted insert left no marker. Three simultaneous recoveries created one marker. Two competing attempts produced one winner. An interrupted receipt left the attempt uncertain. A stale report and a reused receipt ID could not finish the next attempt.
- A removal committed during a writer lock wait blocked the earlier choice. Administrator demotion also blocked a write. A second synthetic project used the same event ID inside a rolled-back transaction. The database refused its inbox entry. Other authors and the Substo edition remained isolated.
- A custom dump and restore preserved four observations, seven journal rows, two inbox markers, two attempts and two receipts. Both copies rejected mutation. Unrelated ledger rows stayed unchanged. The fixture observed zero fetch calls.

These checks used simulated request context and synthetic data. They exclude live authentication, shared databases, actual worker or harness access, provider calls, full builds, push, release integration and deployment.
