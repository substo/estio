# Original Library decision review storage

Local candidate from `12dcb890d1916efd0ed913f32ca628dbceab3d11`. **Keep sharing and review disconnected.** The [migration](../../prisma/migrations/20261220040000_dearbuild_guidance_review/migration.sql) installs no role, credential, grant, caller or switch. It preserves all existing events and infers no review evidence. This change concerns DearBuild Product memory only.

## Database boundary

The only operation is `public.build_review_guidance(jsonb)`. It returns the immutable review time. It can accept or dismiss the linked revision-one Estio decision with no accepted predecessor. Both actions require the original filing to remain the latest request and the confirmed feature revision to remain current. This conservative rule also blocks new dismissals after correction. Replacement copy needs new consent. Editing and supersession remain closed.

- The security definer uses a fixed search path, qualified tables, UTC and `row_security = off`. A filtered lookup fails. It requires read committed. It takes ledger lock `741903211`, then pilot project `FOR UPDATE`. Separate statements see commits after waits. It checks the original Library reviewer, filing author, active OWNER membership, Estio administrator and confirmed Studio feature. It locks the account and membership. For new writes it locks the confirmed feature, the original page revision and the matching directed link. Abort the transaction on any error, including lock failure.
- The [private test](../../lib/build/review-guidance-review.db.test.ts) builds the exact object from a real [submission](guidance-service.md). Supply projectId, consentId, consentDigest, authorId, editionKey, eventId (observation), classificationRevision, changeId, evidenceDigest, captureBinding, featureId and featureRevision. Include feedbackEventId, feedbackRecordId, feedbackRevision, feedbackSnapshot (feedback sourceRevision), draftEventId, recordId (decision), draftSnapshot (draft sourceId), expectedRevision 1 and explicit activeRevision null. Include a fresh independent reviewEventId, action and project-visible reason. Only `accept` and `dismiss` qualify. The object must match exactly. Reject duplicate keys and invalid input before JSONB conversion.
- PostgreSQL requires adjacent feedback and draft events, as the submission service does. It recomputes both [owner snapshots](../../lib/build/product-memory-store.ts) and the [policy 1 consent digest](guidance-consent-storage.md). These bind the exact messages, reasons, source, citation, actor and scope. Any other use of either record blocks a new review. The operation generates the time and next position. It hashes the review with the draft snapshot, two false values for absent kind and text, and a null predecessor. It adds no replacement body or citation.
- A private `BuildGuidancePermit` holds the transaction ID, consent ID and complete proposed row. The updated [3.5f4b](guidance-storage-guard.md) memory trigger consumes the matching permit by deletion during that insert. It rechecks the consent and draft. Only this consent is exempt from the touched-record test. The recursive history, broken-link checks, reverse consent trigger and [ordinary writer guard](guidance-write-guard.md) still apply. The operation checks consumption and the returned event. Any exception rolls back all effects. The permit table must always be empty outside the operation.
- One append-only `BuildReviewGuidanceReview` references the exact consent and review event. Both keys are unique within the project. Its digest is `review-v1:` followed by lowercase SHA-256 hex of the UTF-8 compact JSON array below. Positions are exact integer decimals. The source hashes bind the event IDs, scope, actor, timestamps, content, expected revision, action and reason. Verify all snapshots before checking this digest.

```text
[consentDigest, captureBinding, changeId, evidenceDigest,
 feedback.sourceRevision, draft.sourceId, review.sourceId,
 feedback.position, draft.position, review.position]
```

A retry must reproduce the command, complete stored review and digest under current owner authority. It returns the original time even after filing changes. A receipt alone grants nothing. An accepted historical event without evidence cannot claim a receipt. A missing consent stops the operation. Ordinary writers cannot identify a lost link if all private evidence vanished. Existing readers can still display an earlier unauthorized acceptance. Reconcile against trusted history before reopening.

## Required trusted service

1. Authorize before reading input, looking up evidence or returning a receipt. Pin the original internal account, Clerk identity and active session, Estio host and origin, administrator and pilot OWNER. Reject impersonation. Require fresh checks after waits, before commit and before delivery. Database identity alone cannot authenticate a person.
2. Show the exact submitted feedback and pending decision, both reasons, audience, citation, feature and filing. Show the absent predecessor. Obtain a separate explicit action and separately authored project-visible reason. Bind the complete displayed state, action, reason and independent event ID to a server-authenticated confirmation. Never accept client claims of permission. Digests detect substitutions. They cannot prove human intent.
3. Use one read-committed transaction with the same ledger and project order. Hold shared deployment admission through commit. Recheck open generation, exact serving publication, release identity and owner authority after waits. Recompute the complete current comparison, including alternatives, inventory, page, directed links, node identities and confirmation history. Compare the historical filing, submission source ID, capture and evidence with trusted originals. Reject missing, stale or inconsistent evidence. The function checks selected database facts only.
4. Replay the complete exact Product journal before and after the operation. Verify both histories and all cited revisions. Perform final locked checks in the same transaction. A future service needs separately reviewed access for these reads and locks. This migration provisions none. Keep incompatible writers drained. After a lost reply, reauthorize and recover the exact committed receipt only. Never automatically issue a new action. An uncertain request without evidence needs fresh confirmation.
5. Keep private evidence, commands and proofs out of responses, logs, traces, prompts, search and analytics. Never grant routing, work, spending, publication or release authority from this decision. Accepted guidance survives filing changes. A future supersession path needs separate review.

## Restore and release conditions

- Keep entry closed. Check backups, lock timing, migration ordering and query cost. The migration has a five-second lock timeout. Preserve the additive schema and all histories on binary rollback.
- The intended synthetic login is `estio_guidance_review`. Only a dedicated authenticated connection can use this contract. The function checks session identity and direct execution rights after ledger and project waits. It rejects role memberships in either direction, extra grantees, PUBLIC execution, grant options, privileged logins and direct insert or update access on the four journal and review tables. Its owner must be a non-login role without superuser or row-security bypass. Keep that owner outside serving and rollback roles. Protect authentication, schema creation, DDL, triggers, replication settings and ownership. Never use an application pool or SET ROLE to impersonate the reviewer.
- The [restore script](../../scripts/postgres/restore.sh) omits ACLs and restores public and studio objects. Public functions can regain PUBLIC execution. Blanket and default grants reach public tables. Both new tables use row security with no policies. Restore cannot enable the operation through those grants alone. Audit direct, inherited and default rights. Revoke excess access, including private consent access, before connection. Existing application guards need an authorized consent lookup. Confirm that the backup identity can dump both tables completely. No live role or backup configuration was verified.
- Restore in isolation. Verify trigger definitions and owners, row security, constraints and privileges. Require an empty permit table. Reconcile capture, filing, consent, both journal histories, review rows and every accepted revision against trusted evidence. Restore can load rows before triggers exist. Never infer or repair reviews from current state. Stop on any discrepancy. Exercise actual serving, rollback and separately authorized service identities before reopening.

## Private verification

Follow [combined checks](../2026-12-19-dearbuild/combined-checks.md) and the [five client instructions](guidance-consent-storage.md#local-checks). Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>` with an isolated home, dummy URLs, blocked fetch and exit cleanup. Archive the staged tree with `git archive "$(git write-tree)"`. Copy both Prisma packages privately. Verify the sole generator and real paths of all schema inputs, packages and outputs before each validation and generation.

Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients`. Use the [focused strict compiler and offline commands](review-guidance.md#local-verification). Include the following suites in both checks. Run serially with a 90-second test timeout. Require zero skips.

```zsh
suites=(
  lib/build/{review-guidance-review.db,review-guidance.db,review-guidance-service.db,review-guidance-consent.db}.test.ts
  lib/build/{review-note-association.db,review-note-association-api.db,review-note-history.db,review-note-storage.db,review-note-association-storage.db}.test.ts
  lib/build/{routing-inbox.db,routing-owner-status.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,product-identity-store.db,subject-briefing.db,operator-recheck.db}.test.ts
)
```

The [bootstrap](../../lib/build/test-postgres.ts) uses a synthetic non-login migration owner and default serving DML grants for this fixture. The [migration rehearsal](../../scripts/test-dearbuild-project-migration.cjs) tests rollback, retry and the Prisma Build schema comparison. The restore test reproduces schema filters, ownership, omitted ACLs and relevant grants in a disposable cluster. It does not execute the server restore script. The harness simulates Clerk, admission and request state. Only the isolated test process enables fixture submission. No live access, real agent, provider, shared database, full build, release integration or deployment entered these checks.

### Results

Staged code tree `219ed67efd1f0d3ea5cb9b0ffbd156db670aa1ca` passed **210 tests with zero skips**, strict focused TypeScript and Git whitespace checks. Only this handoff changed afterward.

- PostgreSQL 17.10 ran on private sockets. Empty, populated, repeated and restored migration checks passed. Forced failure restored the previous guard. The Prisma Build schema comparison passed. All five private Prisma 6.19.2 clients retained the existing unrelated `SetNull` warning.
- The restricted role tests rejected direct inserts, inherited and excess grants, fake triggers, temporary lookalikes and restored PUBLIC execution. The review login lost access on privilege revocation during a real lock wait. Account, membership, target, link and filing changes blocked new actions.
- Exact retries kept one receipt and event. A competing acceptance lost to dismissal. Damaged permits, altered returned rows, missing evidence and transaction failures could not create a review. Historical acceptance stayed readable and protected without new evidence.
- The unchanged owner reader replayed real service submissions plus both review actions. Only Estio received the accepted decision, reason and both citations. Substo received none. Filing changes preserved the decision and authorized retries. The rollback client read the same journal after restore.

## Combined verification

Local candidate `75ac02b2` includes the database operation from `ad669986` and the separate [pin view](reopen-placement.md). All 301 tests passed with zero skips. The repeat added briefing assignment, feature comments, launch HTTP, owner history, note validation, pin recovery, selection and the reserved picker journey to the suites above. Tests ran serially with a 150-second timeout. Focused strict TypeScript and the empty, populated, repeated and restored migration checks passed. All five private clients retained the existing Prisma `SetNull` warning. This run used disposable PostgreSQL and simulated identity. It grants no production access.
