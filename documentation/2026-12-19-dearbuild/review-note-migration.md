# DearBuild 3.4b1 — Original Library review notes

Local candidate on `t3/add-library-review-note-storage`, based on `a9720ebf2b5552546a5e120c7dda8875d6f59a64`. Keep Review and shared writes disabled. The [migration](../../prisma/migrations/20261219315000_dearbuild_review_note/migration.sql), [Prisma model](../../prisma/schema.prisma) and [server projection](../../lib/build/review-note-storage.ts) have no application caller. This change adds no assignment, correction, approval, endpoint, worker action or release reader.

## Storage and retry identity

One `BuildReviewNote` row holds the original observation and its receipt. The primary key is `(projectId, eventId)`. Only the server selects the project. Changing reviewer, edition, release or request cannot reserve another row under that key. The database supplies `recordedAt` in UTC milliseconds on insert. Keep that value on retry. It records the insert time and gives no evidence of deployment or commit order.

| Invariant | Enforcement |
| --- | --- |
| Attribution | A restrictive foreign key preserves the internal `User.id`. Another preserves the project's concrete `BuildEdition`. An insert trigger locks an active OWNER or REVIEWER membership and matching registered origin, production environment and edition with `FOR SHARE`. Membership removal, revocation and later origin changes leave the snapshot intact. |
| History | A statement trigger refuses update, delete and truncate. The existing project guard participates in admission. No ticket, Location, mutable subject or approval is a parent. Correct a target or classification in separate history later. Never rewrite the original or infer a feature from a placement. |
| Text | The [3.4a contract](review-note.md) and SQL check each supplied string for nonblank content and at most 4,000 UTF-16 units. PostgreSQL uses UTF8. Keep composition, whitespace and line endings. An omitted goal maps to SQL NULL. Render both fields as untrusted plain text. |
| Selection | SQL requires the exact Library route, viewport class and one complete shape. A page has no anchor fields. Elements use one of three version-1 keys and integer thousandths of the normalized ratios. Divide each by 1,000 to recover the point. Regions use four ordered integer edges in `library-root-v1`. No attachment is implied. |
| Exact submission | `reviewNoteColumns` accepts a bounded byte array, checks UTF-8, duplicate names and the strict decoded shape, and hashes the original bytes with SHA-256. `requestFingerprint` distinguishes JSON spacing, escaping and coordinates that round to the same point. Never hash a reserialized or normalized body for this field. |
| Capture | Save the verified revision, build ID and source fingerprint separately. The versioned `captureBinding` uses HMAC-SHA-256 keyed by the verified session verifier. It covers the project, event, reviewer, edition, origin, environment, route and publication, including the exact publication time string and slot. The tag is specific to one event. The note stores neither the verifier nor a session identifier. |

SQL checks formats and relationships. It cannot authenticate the writer, derive the fingerprints, verify the serving artifact or establish what appeared on the screen. A database insert privilege alone permits attribution to an active member. Reserve it for the trusted server. Grant INSERT only on the projected columns. Exclude `recordedAt` so the writer cannot supply a timestamp. The scoped insert trigger uses a fixed search path and qualified tables under its owner so the note writer needs no membership update privilege. Inspect function ownership, grants and actual default privileges before rollout. Protect DDL, role management, trigger control and replication. Table privileges do not filter rows by project.

## Handoff to 3.4b2

1. Follow the [Review endpoint](review-endpoint.md) and [grant](review-grant.md) rules. Keep Estio-only access. Require the original administrator, active pilot membership, exact tab and session, authorized Studio Location and live saved-source Library view. Reject identity and release claims in the request. Enforce the 64 KiB limit while streaming. Pass the original bytes without decoding and re-encoding them.
2. Independently verify the [serving publication](phase-4.md) against the process, artifact and capture. Verify the revision, build ID, source fingerprint, exact publication time and slot again after waits. Hold the write on missing, stale or uncertain evidence. A timestamp alone cannot establish a release. The fixture uses synthetic values.
3. Authorize the session and perform the insert or receipt lookup in one guarded transaction. Lock the exact ticket. Recheck access, session binding, revocation and expiry after waits and before commit. Handle an uncertain commit or lost response without automatic resubmission. A separate earlier session check cannot authorize this operation.
4. After a uniqueness conflict, roll back and reauthorize before reading the winner. Compare every projected column, including both fingerprints, within the authorized project. Return only the original minimal receipt for an exact match. Reject a changed context or request without disclosing the winning row. A new session cannot replay an old session's receipt. Never upsert or silently skip conflicts.
5. Keep unresolved targets unattached. Follow the [pin rules](library-pin-resolution.md) before display. Store future corrections and guidance separately. A receipt grants no authority to open a discussion, accept a decision or start work.

Keep the byte buffer, ticket verifier, raw manifest, cookies, tab proof, customer identifiers, DOM, field values, screenshots and request metadata out of durable storage and diagnostics. The reviewer can type private information into prose. Restrict its readers and backups. Redact database errors, query parameters, hashes and note contents from logs and responses.

## Rollback and recovery

Before any later authorized migration, check the ledger, pilot restriction, counts, backup restore, privileges and previous client. The migration runs inside one transaction with a five-second lock timeout. Foreign keys require locks on the edition and account tables. Stop on failure and inspect the actual schema and ledger before repair.

For application rollback, close issuance and submission, drain requests, purge tickets under authorized maintenance and keep the additive schema and all observations. Revoking a member can update or remove membership. Deleting or changing the ID of an attributed account requires a separate retention decision.

For recovery, hold writers and dispatch. Preserve current data. Restore a verified backup into an isolated target. Follow the [mandatory ticket purge](review-grant.md#binding-and-recovery) before opening any restored copy. Verify zero tickets. Compare every note column and key, original counts, membership state, grants, checks, indexes and enabled triggers with trusted evidence. A full restore can load data before installing triggers. Memberships and origins can change after capture. Reconcile intervening writes before resuming. Never recreate tickets, reassign notes or clear receipts to free an ID.

## Disposable evidence

The [migration drill](../../scripts/test-dearbuild-project-migration.cjs) used PostgreSQL 17.10 on private Unix sockets. Prisma 6.19.2 found no difference between the migrated Build tables and its model. The fixture mirrors the Estio schema with a minimal User table. The separate SIMRelay SQLite schema has no Build models.

- The empty fixture kept zero operational rows. The populated, repeated and restored fixtures kept one control, two nodes, one edge, two jobs and one talk. The pre-project client retained its original writes and could not read notes.
- A separate database started at the Review grant migration with existing membership, expired session, memory event, approvals and leases. A forced error rolled back the new table and functions. Every prior column matched before and after the successful migration. The immediately previous Prisma client rotated membership on revocation and deleted the ticket without note access.
- The [storage tests](../../lib/build/review-note-storage.db.test.ts) observed PostgreSQL lock waits for identical and conflicting inserts. Each pair kept one winner. A failed transaction freed the ID. Changed actor, session, edition, artifact, publication and bytes could not replace the original. Two coordinates rounded to the same point but produced different fingerprints.
- Tests covered all three placements, page and region, malformed combinations, whitespace, decomposed Unicode, emoji and the UTF-16 boundary. A second project reused the event only with its own membership, edition and origin. Each synthetic project transaction rolled back. The pilot restriction remained active.
- A revocation committed during an insert wait blocked that insert. Removing membership and purging expired tickets preserved the note. Five notes matched column for column after custom dump and restore. Both copies rejected update, delete and truncate even with mutation grants. The restricted writer could append with database time and could not override it. Both copies retained zero jobs, approvals, talks, control rows, nodes, edges and memory events.

### Rehearsal recipe

Check `python3 scripts/local-heavy-work.py status` first. Use the [guarded script](combined-checks.md) with its private packages and EXIT trap. The focused run archived the staged Git tree. For a committed candidate use `HEAD`. Copy the existing legacy schema extraction inside the same script. Use revision `a9720ebf2b5552546a5e120c7dda8875d6f59a64` for the extra copy, schema `previous.prisma` and output `./previous-client`. Add this schema to the guarded Python loop and this output to every path check. Keep generation entirely inside that guard.

Run the following inside the same archive after generation. Require the previous-client confirmation from the drill and zero skipped tests.

```zsh
export DEARBUILD_TEST_LEGACY_CLIENT="$(pwd -P)/legacy-client"
export DEARBUILD_TEST_PREVIOUS_CLIENT="$(pwd -P)/previous-client"
nice -n 18 node scripts/test-dearbuild-project-migration.cjs --prepared-clients
echo '{"extends":"./tsconfig.json","include":["lib/build/review-*.ts","lib/build/test-postgres.ts","lib/build/product-memory.db.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-note-storage.db,review-note,review-endpoint.db,review-authority.db,review-grant.db,product-memory.db,project-access.db,operator-recheck.db}.test.ts
```

Node 26.6.0 passed 74 tests with zero skips. Strict targeted TypeScript and Git whitespace checks passed. This covers the Build migration sequence, synthetic sessions and offline fixtures. It excludes the full application migration history, production privileges, live release verification, session-bound note submission, full build and deployment.
