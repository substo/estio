# DearBuild 3.5c1 — Keep Library feature corrections

Local branch `t3/persistent-note-association-storage` started at reviewed candidate `27174f29475c575e257e39a42fc0638864f5ca64`. The [migration](../../prisma/migrations/20261219317000_dearbuild_review_note_association/migration.sql), [Prisma model](../../prisma/schema.prisma) and [server storage](../../lib/build/review-note-association-storage.ts) have no application caller. Keep Review and shared writes disabled. The change adds no API, UI, assignment, decision, inbox or delivery.

## Storage contract

- One immutable [original observation](review-note-migration.md) owns each history through its project and event ID. Read the capture, publication, author and prose there. Each change records the original internal author, concrete Estio edition and database insert time. The insert guard locks an active OWNER membership for that author. Membership removal preserves earlier choices.
- No row means unfiled at revision zero. Every explicit change stores the full selection and disposition. Use a permanent feature ID and its reviewed node revision, or an explicit null target for unfiled. Never infer a selection from the pin, text, goal or previous revision. Keep `idea`, `request` and `undecided` separate. Preserve optional reason and intended outcome exactly, including whitespace. Each supplied field needs nonblank text within 4,000 UTF-16 units. Treat all prose as untrusted.
- Start at one and append at `expectedRevision + 1`. The primary key orders revisions within a project and event. SQL requires the preceding row. The unique project and change ID pair reserves each lowercase UUID v4 retry identity across notes. Database time can tie. Use revision order for history. A statement trigger rejects update, delete and truncate.
- A restrictive project and feature foreign key preserves the permanent node after a rename, correction or removal. The page and edge snapshots have no mutable parent. For a filed choice SQL checks the current Library page revision and source, directed confirmed containment edge, Studio identity fields, applicable edition and feature revision. It locks those rows through commit. The project write guard still applies.
- The versioned digest binds the server scope, scan head, page ID, page revision, source revision, complete [matcher response](review-note-features-api.md) and each directed edge in candidate order. Each edge includes its ID, endpoints, kind, source, coverage and exact evidence revision. A selected edge also retains its ID, source and revision as columns. The digest permits comparison. It cannot reconstruct other candidates or authenticate a review. Preserve the v1 serializer for outstanding retries.
- Use `latestReviewNoteAssociation` for the head. Use `reviewNoteAssociationHistory` for up to 20 newest rows before an exclusive revision. Continue from the oldest returned revision until exhausted. Never filter out removals. A historical feature lookup can find superseded rows. Check the note head before treating any row as current.

## Integration and handoff to 3.5c2

1. Require the authenticated same-origin Estio [owner request](review-history-api.md) and the existing write gate. Reject impersonation and client scope overrides. Pin the original request, active session, administrator and internal account before streaming. Verify the project, registration, edition, active OWNER membership and original author before every read or retry. A Location or Review ticket cannot grant this access.
2. Extend the [matcher](../../lib/build/review-note-features.ts) privately to return the underlying page and raw directed evidence with its complete choices in one snapshot. The existing browser response omits those fields. Bind the exact review shown to the owner, its association head and the server-computed `associationEvidenceDigest` to an opaque, verifiable review reference. Keep private evidence off the wire. Leave every option unselected. Require a deliberate selection or removal and disposition.
3. Accept one stable change ID per action. Validate a bounded, strict command with duplicate-key rejection. Use the existing Build transaction and lock. Derive `AssociationScope` on the server. Call `reviewNoteAssociationRetry` before checking the head. An exact typed command returns its original revision and time even after a later correction. A changed event, author, expected revision, target, disposition, prose or digest conflicts. Never disclose a winning row on conflict.
4. For a new change, compare the current head. Recompute the complete candidate set and exact links under the same transaction. Protect against new competing links during waits. Verify the full permanent identity, current node revision, page, inventory head and link semantics. Reject partial, stale or changed evidence. Require the owner to compare again. Pass the original reviewed digest and fresh server snapshot to `appendReviewNoteAssociation`. SQL cannot establish full matcher coverage, owner consent, current administrator access or session freshness.
5. Recheck all authority after waits and under final locks through commit, including denial and conflict paths. Recheck the session before disclosure. Roll back on a uniqueness error. Reauthorize in a fresh transaction before reading a winner. Treat a missing retry after contention as stale. After a lost reply, recover by the same change ID and command. Never upsert or retry with a new ID automatically. Return a minimal private receipt. Exclude SQL errors, evidence, digests and prose from diagnostics.
6. Test session, account, membership replacement, role, origin, graph and head changes during waits. Test a lost reply followed by another correction. Compare original and rollback readers. Keep access denial private. Do not mount the picker or enable routes in this step.

For a later [routing preview](routing-preview.md), require a current filed choice. Use its association revision for classification and its feature revision for the subject. Map `undecided` to `unknown`. Verify outcome independently. A request grants no execution authority. Reconcile any earlier possible delivery before considering a corrected destination.

## Rollback and recovery

Before an authorized release, check the migration ledger, backup restore, pilot constraint, database privileges and current and rollback clients. The migration uses one transaction with a five-second lock timeout. Foreign keys take locks on the note and node tables. Inspect the ledger and actual schema after failure. Protect DDL, trigger management, replication and the fixed-search-path function owner. Inspect default grants. Restrict writes to the trusted server and exclude `recordedAt` from INSERT grants. Table grants alone cannot isolate project reads.

For application rollback, close association writes, drain transactions and keep the additive schema and all rows. Older clients can continue original note operations. Keep writers and dispatch stopped during recovery. Restore a verified backup in isolation and [purge all Review tickets](review-grant.md#binding-and-recovery). Verify zero remaining tickets. Compare every observation and association column, revision sequence, retry key, evidence snapshot and referenced node with trusted records. Check indexes, foreign keys, enabled triggers, privileges and pilot restriction. Full restore can load data before triggers exist. Historical links and memberships can change. Never rebuild prior choices from today's graph. Reconcile later writes before resuming.

## Local rehearsal

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f` with a fresh script. Follow [combined checks](combined-checks.md) through the legacy client export. Archive the staged Git tree or the committed candidate. Keep the private package copies, dummy URLs, path guards and EXIT cleanup.

Copy the legacy schema extraction for the three additional revisions below. Add each schema to the same guarded Python loop before the current schema. Check every output directory in every iteration. Require the exact relative output in each older schema and no output override in the current schema. Run Prisma validation and generation only inside the guard. Export each absolute client path under the indicated name.

| Schema | Revision | Output | Environment variable |
| --- | --- | --- | --- |
| `previous.prisma` | `a9720ebf2b5552546a5e120c7dda8875d6f59a64` | `./previous-client` | `DEARBUILD_TEST_PREVIOUS_CLIENT` |
| `pre-document.prisma` | `cbfd3cfc81970b4fb1d923b2a2c4dd5a35debc3d` | `./pre-document-client` | `DEARBUILD_TEST_PRE_DOCUMENT_CLIENT` |
| `pre-association.prisma` | `27174f29475c575e257e39a42fc0638864f5ca64` | `./pre-association-client` | `DEARBUILD_TEST_PRE_ASSOCIATION_CLIENT` |

Run these commands in the same archive with `set -e -o pipefail`. Require all previous-client confirmations and zero skipped tests.

```zsh
nice -n 18 node scripts/test-dearbuild-project-migration.cjs --prepared-clients
echo '{"extends":"./tsconfig.json","include":["lib/build/review-*.ts","lib/build/test-postgres.ts","lib/build/product-memory*.ts","lib/build/routing-preview*.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-note-association-storage.db,review-note-storage.db,review-note-features.db,review-note-features-api,review-note-features-api.db,review-note-history.db,review-history-api.db,review-note-transaction.db,review-document-binding.db,product-memory.db,product-memory-store.db,product-identity-store.db,project-access.db,operator-recheck.db,routing-preview}.test.ts
```

Node 26.6.0 passed 159 focused tests with zero skips on staged code tree `f126ae81a8b1b65748884759787afa4e5c0861bb`. Strict targeted TypeScript 5.9.3 and Git whitespace checks passed. Only documentation changed after this run.

The [migration drill](../../scripts/test-dearbuild-project-migration.cjs) used disposable PostgreSQL 17.10 on private Unix sockets. Prisma 6.19.2 found no Build model difference. All five schemas retained the existing unrelated `SetNull` warning. The minimal User fixture covers the Build migration sequence only.

- The empty, populated, repeated and restored fixtures preserved the original ledger. A forced error rolled back the new table and function. The successful retry preserved every original column, including the saved observation. The immediately preceding client retained original note reads and inserts without association access.
- The [storage tests](../../lib/build/review-note-association-storage.db.test.ts) used the real matcher with synthetic Library data. They observed blocked statements during competing writes, membership revocation and a target change. Identical retries and conflicting corrections each produced one winner. A rolled-back write released its change ID. Only rolled-back transactions relaxed the pilot check for a second synthetic project.
- The first index test used three rows. PostgreSQL chose another index on the project prefix. The final test used 1,003 revisions with ordinary planner settings. EXPLAIN showed backward primary key scans for the head and history, plus the retry and feature indexes for exact lookups. The test rolled back the additional rows. The [original note test](../../lib/build/review-note-storage.db.test.ts) now verifies both the new foreign key restriction and the existing truncate trigger.
- A custom dump and restore preserved the original observation and all three choices across a feature rename and link removal. Both copies rejected mutation even with extra grants. Both recovered the original receipt and accepted a fourth revision after ticket purge.

These checks exclude live authentication, shared data, production privileges, provider calls, worker activation, the full application build and deployment.
