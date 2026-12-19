# DearBuild 2.3b2 — First-party owner memory

Local candidate on `t3/implement-product-memory-store`, based on `7c3bb5691d9d7145d2f88642cbe389aad485a0e7`. The [server module](../../lib/build/product-memory-store.ts) has no application caller. **Keep writes confined to disposable fixtures.** This step changes no routes, schema, workers, prompts or user interfaces.

## Internal contract

- Call `readOwnerMemory(target)` with a confirmed `subjectId`, its `kind` (feature or process), the current `nodeRevision` and one exact `app`. The server selects the pilot project. A shared node supports three independent histories. Only a confirmed shared node permits `both`. A rename requires a fresh node revision. Record citations stay with the permanent ID.
- Read at most 20 revisions per call. Pass the returned `nextPosition` as `afterPosition` until it is null. Each page replays the complete scope. It reports historical status, the latest record revision (`head`), current guidance (`current`) and the currently accepted revision or null (`activeRevision`). Refresh before review. Pages can reflect different commits. The view omits actor IDs, source identifiers and confirmation history.
- Call `writeOwnerMemory(request, { target, command })` with the actual same-origin POST. Use a stable `recordId` per record and a fresh `eventId` per change. Include the reason and expected record revision. Reuse the exact command on retry. Only the server supplies the actor, source and UTC timestamp. The receipt contains event ID, record ID, revision, original time and duplicate flag.
- For `feedback`, supply a stable `submissionId`, exact original `text` and revision zero. The authenticated owner submits their own words. The immutable event retains the source text, including whitespace. The server derives a project-unique submission reference and a snapshot digest. Record corrections as new submissions.
- For `draft`, supply `kind` (goal or decision), revision zero and the owner's explicit proposal in `text`. For `edit`, supply the latest revision and new proposal. Both require `feedbackRecordId` and `feedbackRevision` 1. The source type `conversation` means the owner's direct DearBuild message retained in this event. The reference binds the message to the original feedback snapshot in this exact history. No Talk or T3 transcript is inferred.
- For `accept`, `dismiss` or `supersede`, send the shown draft's event ID as `draftEventId`, its revision as `expectedRevision` and its shown `activeRevision`. Initial acceptance requires null. Supersession requires the current accepted revision. Dismissal leaves that revision active. Reviews cannot supply text or evidence. The [revision rules](product-memory.md) derive guidance. No command approves work, payment, merge or deployment.

## Authority and recovery

The [pilot gate](project-access.md) checks the Estio host, administrator and impersonation before command or scope access. The [operator checks](operator-recheck.md) recheck the account binding and role after waits and lock the account through commit. Reads use a read-committed transaction. Writes use the shared Build lock and its existing control initialization. Neither path edits pinned memory. Both lock the confirmed node for share and check its identity, revision and edition before reading the journal.

The service reads every row in position order, validates it with `readProductMemory`, compares every decoded column and verifies the retained references. Missing positions or inconsistent snapshots block the whole scope. Every submission goes through `reviseProductMemory`, including retries. A unique-index race rolls back before reauthorization. The second transaction can return only an exact winning receipt. A changed actor, body, source, scope or predecessor fails.

The snapshot digests detect inconsistencies. They cannot authenticate a privileged database rewrite or detect a missing final suffix without independent evidence. Keep the [migration safeguards and recovery procedure](memory-migration.md). Preserve original rows and compare against a trusted backup. A future adapter must independently verify author, source access, exact content and retained version for agent, reviewer, automated or external evidence. This reader rejects those histories. Keep shared writes disabled pending the pilot audit, compatible active and rollback readers, and owner review integration in 2.3c.

## Disposable verification

Used the [private client setup](combined-checks.md) with the task sources, including the two new TypeScript files. Node 26.6.0 and Prisma 6.19.2 used scratch clients for this schema and the legacy schema. PostgreSQL 17.10 ran on private Unix sockets. The [server tests](../../lib/build/product-memory-store.db.test.ts) simulated Clerk and Next request context. They used the real gate, account query, confirmed identity service and memory transactions.

```zsh
nice -n 18 node --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{product-memory-store.db,product-memory.db,product-memory,library-history,product-identity-store.db,operator-recheck.db,access}.test.ts
```

All 64 tests passed with zero skips. Strict TypeScript passed without emit or incremental output for `lib/build/product-memory*.ts`, `library-history.test.ts`, `product-identity-store.db.test.ts`, `operator-recheck.db.test.ts` and their imports. Git whitespace checks passed.

- The [Library example](library-history.md) used direct owner submissions for both editions. Estio preserved spaces and CRLF in feedback revision 1. Decision revision 4 retained the source and human notes. Draft 5 proposed clearing notes. It stayed inactive. Substo approved a separate source at revision 2. Rename and alias confirmation preserved the citations.
- Tests exercised concurrent duplicate capture, competing goal edits, a blocked rename, stale reviews, cross-scope conflicts, revocation during reads and insertion, and a forced failure after insert. Failed supersession preserved the previous guidance. Pinned memory stayed intact. No jobs, edges or conversations appeared.
- A data-only dump restored into an indexed private copy reproduced both pages. A direct competing insert forced a unique-index wait. An exact retry recovered the receipt. Changed text failed. Separate disposable copies exercised corrupt histories and colliding foreign records without changing the pilot constraints. The migration suite also covered full fixture restore and legacy access.

No live session, shared database, customer records, production privileges, full build, worker process or deployment was tested. Full-scope replay cost at production scale remains unmeasured.
