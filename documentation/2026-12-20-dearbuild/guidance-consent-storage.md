# Private consent for a Library proposal

Local storage only, based on `85a7e224256218be3ef5370099b8d7306b19e80d`. Keep connected writes disabled. The [migration](../../prisma/migrations/20261220020000_dearbuild_review_guidance_consent/migration.sql) adds an empty table and its guards. It infers no consent from existing rows. No application code reads or writes the link. The [earlier journey](review-guidance.md) still makes independent calls.

## What one row means

The [Prisma model](../../prisma/schema.prisma) records one private link per consented proposal. The project and UUID v4 consent ID identify a retry. The project and draft event ID identify one proposal. A second consent cannot claim that draft. Database time records insertion even when a caller supplies a timestamp. Statement triggers reject updates, deletes and truncation.

- The foreign key to the exact filing revision preserves the original capture, release, request fingerprint and comparison evidence through immutable parents. No prose or credentials move into the link. The author also references the internal account.
- Policy 1 covers a filed request in the Estio pilot and a new decision draft. The audience is `project`. Both Product messages and both reasons become project-visible at submission. The private observation remains private. Consent grants no approval, execution, spending or release authority.
- On insert, PostgreSQL locks the project and checks the latest filing, original author, active OWNER membership, edition, feature and node revision. It locks membership and node through commit. It checks both exact owner events, their first-party snapshots and the draft's citation to that feedback record at revision 1. A later draft revision blocks a new link. Corrections, removal, renames and subsequent Product changes preserve the original link.
- The [writer](../../lib/build/product-memory-store.ts) hashes the submission ID into the feedback source ID. PostgreSQL verifies the evidence ID and recomputes both `owner-v1` snapshots. The raw submission ID stays outside this table. The future service must derive the source ID from the exact reviewed submission and verify the full journal.

Compute `consentDigest` as `guidance-v1:` followed by lowercase SHA-256 hex of the UTF-8 bytes of `JSON.stringify` on this flat array. Use the canonical lowercase UUID and numeric versions and revisions. Preserve all message whitespace and Unicode. Here `f` and `d` are the original feedback and draft events.

```text
[policyVersion, audience, projectId, consentId, authorId, editionKey,
 eventId, classificationRevision, featureId, featureRevision,
 f.sourceId, f.eventId, f.recordId, f.revision, f.text, f.reason,
 d.eventId, d.recordId, d.revision, d.kind, d.text, d.reason]
```

The digest detects substitutions. It cannot prove a person confirmed the copy, establish authorship or identify confidential content.

## Before connection

1. Authorize before reading input or looking up a receipt. Pin the original session, account and Estio origin. Require the original reviewer, active pilot OWNER membership and platform administration. Deny impersonation. Keep provenance out of project responses, prompts, logs, traces and search.
2. Show the audience and exact separately authored messages and reasons. Require explicit confirmation. Never prefill from Review. Bind the complete reviewed scope on the server. Use independent identifiers for Product. Treat missing or inconsistent evidence as unavailable.
3. Use one read-committed transaction. Take the filing ledger and project locks in the existing order before any append. Recheck all authority, the latest complete comparison, target and publication after waits. Use a transaction-local memory append operation. Commit feedback, draft and consent together after final locked checks. The ordinary writer cannot supply this guarantee.
4. After a conflict or lost reply, reauthorize in a fresh transaction. Compare the exact immutable input and digest under the same consent ID. Return only the original receipt for an exact retry. Refresh current state separately. Never upsert or generate a new ID automatically.
5. Guard every edit and review path, including rollback writers. Require separate confirmation of the displayed draft, active predecessor and shareable reason. Stop pending approval on correction, removal or stale comparison. Require fresh consent for a replacement. Preserve accepted decisions until explicit Product supersession.

## Recovery

Check backups, migration history, lock timing, effective privileges and default grants before rollout. The migration uses a five-second lock timeout. It revokes public access and grants no runtime access. Protect the function owner, trigger controls, DDL and replication. Restrict reads to the reauthorized original author through a trusted service.

Close entry and drain writes before rollback. Keep the additive schema and all durable histories. Older clients can still change Product independently. Keep incompatible writers disabled. Restore a verified backup in isolation. Follow the [launch and ticket purge procedure](launch-reservation.md#storage-expiry-and-recovery) for ephemeral rows only. Verify foreign keys, indexes, triggers, privileges and every receipt against trusted history. Restore can load rows before triggers exist. Replay both journals and recompute digests against the cited historical revisions. Never reconstruct links from current assignments. Reconcile later writes before reopening.

## Local checks

Use the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) under the local typecheck gate after checking its status. Archive the staged tree. Use an empty home, dummy URLs, private copies of both Prisma packages and exit cleanup. Before every validation and generation, verify the sole generator, exact output and all resolved input and output paths. Reject links. Use the default private candidate output and these additional clients.

| Revision | Output | Export its absolute path as |
| --- | --- | --- |
| `3b7c7ee7` | `./legacy-client` | `DEARBUILD_TEST_LEGACY_CLIENT` |
| `27174f29` | `./pre-association-client` | `DEARBUILD_TEST_PRE_ASSOCIATION_CLIENT` |
| `1897d7f3` | `./pre-launch-client` | `DEARBUILD_TEST_PRE_LAUNCH_CLIENT` |
| `85a7e224` | `./pre-consent-client` | `DEARBUILD_TEST_PRE_CONSENT_CLIENT` |

Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients`. Use the [journey's strict compiler and offline test commands](review-guidance.md#local-verification). Include [the storage test](../../lib/build/review-guidance-consent.db.test.ts) alongside the journey. Require zero skips. The migration drill covers the Build slice only. The old role in the storage test has synthetic read privileges on the two histories. No live privileges, sign-in, shared database, agent, provider, full build or deployment enter this drill.

### Rehearsal results

Staged tree `e5af890510b95d75dc95fe153b22a73681df298f` passed **154 tests with zero skips**, focused strict TypeScript and Git whitespace checks. Include `lib/build/review-note-storage.db.test.ts` and `lib/build/review-note-association-storage.db.test.ts` in both the compiler and test commands above. Only this evidence changed afterward.

- PostgreSQL 17.10 ran on private Unix sockets. The empty, populated, repeated and restored fixtures passed. A forced migration failure left the existing observation, filing and memory untouched. Retry added no inferred consents. Prisma's Build schema comparison passed. All five private Prisma 6.19.2 clients retained the existing unrelated `SetNull` warning.
- The storage test used the unchanged writer's events. Wrong actors, scopes, snapshots, citations, policy, audience, altered copy and closed drafts failed. A late exception rolled back both events and consent. Competing inserts saved one row. Revocation and correction during lock waits stopped new links.
- Reconnection recovered the same receipt. Correction, removal, node revision change, restart and custom restore preserved both links and the original filing. The restricted prior client could read both histories before and after restore. It could not read consent.
- The first run exposed a changed rejection order for single-table truncation. PostgreSQL checks referencing foreign keys before statement triggers. The updated disposable mutation roles test truncation with the referencing tables included. No application grant changed.
