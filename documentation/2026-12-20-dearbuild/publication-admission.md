# Review publication admission

**Disconnected candidate. Keep Review disabled.** The [migration](../../prisma/migrations/20261220050000_dearbuild_publication_admission/migration.sql) installs one closed gate and no runtime grants. Only [the test adapter](../../lib/build/review-publication-admission.db.test.ts) connects it to reserved launches and notes. No endpoint, proxy, deployment or restore path uses it.

## Deployment handoff

1. Keep the existing [release lease and checks](../release-workflow.md). Use a dedicated authenticated operator connection at read committed. Call `review_admission.close_gate()` before any change to serving files, links or routes. The exclusive lock waits for admitted transactions. Commit and confirm closure first. Keep the returned UUID private. Every close replaces it.
2. Keep the gate closed across switch, soak and publication. Verify the committed manifest, artifact, marker, active Caddy configuration and fresh uncached route under the same lease. In a separate transaction call `review_admission.open_gate(uuid,text)` with that challenge and one strict JSON object. Supply `published` and `uncached` as matching [publication](../../lib/build/release-publication.ts) projections, `marker` as the observed revision and `activePort` as 3001 for blue or 3002 for green. Preserve the UTC string including all six fractional digits when present. Never supply a generation.
3. PostgreSQL checks consistency and consumes the challenge once. The trusted operator must establish lease ownership, freshness and the truth of each observation. The database cannot inspect Caddy or authenticate a probe. Stop on any uncertainty. Confirm closure again after an ambiguous commit. Apply the same protocol to rollback and recovery. Each opening gets a new random generation, even for the identical publication.
4. Use [readReviewPublication](../../lib/build/review-publication-admission.ts) with a fresh, independent local serving observation. Pass the exact transaction from every service recheck. The reader takes a shared row lock through commit and compares the full publication after waits. Outside a transaction it only samples. Reject null and recheck before disclosure. Retain the [original opening digest, ingress, authority and independent capture checks](reserved-note.md). No header, generation claim or browser report supplies admission. The gate cannot prove what a user saw.

## Access and recovery

- The fixture uses a non-login owner and two isolated logins without memberships. Give both schema usage only. Limit direct execution to `sample(boolean)` for `estio_review_app` and the two transitions for `estio_review_operator`. Never grant table rights. Protect ownership, DDL and authentication. The ordinary pool cannot impersonate these roles. Review real owner, backup access, default privileges and all other service permissions before adoption. No live roles were checked.
- The private schema avoids public table grants. The [filtered restore](../../scripts/postgres/restore.sh) omits it even when the ledger records this migration. Keep the target isolated. Verify the ledger and schema absence before separately bootstrapping the reviewed migration SQL there. Never replay a populated gate. Check ACLs and row security. The database OID, postmaster start and row transaction checks reject copied state and prior boots. These checks cannot protect against privileged tampering or an uncoordinated rewind of other tables.
- Drain all writers. Purge and verify both ephemeral [launch and ticket tables](launch-reservation.md#storage-expiry-and-recovery) before reopening any restored target. Preserve notes and durable histories. Reconcile later writes. Require a new close and independent verification. Real recovery, role provisioning, routing and capture integration remain open.

## Local checks

Use the [guarded private archive](../2026-12-19-dearbuild/combined-checks.md) with the staged Git tree and [five private clients](guidance-consent-storage.md#local-checks). Check local gate status first. Run the entire script under the typecheck gate with an empty home, dummy URLs and blocked fetch. Copy both Prisma packages privately. Check every schema, sole generator, package and output path before each validation and generation.

Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients`. Use strict TypeScript with no emit or incremental output on Review sources, the PostgreSQL fixture, shared Review HTTP input and existing POST route. Use serial Node tests with a 90-second timeout and zero skips.

```zsh
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap \
  lib/build/{review-publication-admission.db,review-reserved-note.db,review-launch.db,review-launch-http.db,review-document-binding.db}.test.ts \
  lib/build/{review-grant.db,review-authority.db,review-host-gate.db,review-note-transaction.db,review-note-storage.db}.test.ts \
  lib/build/{review-guidance-review.db,review-guidance-service.db,review-guidance-consent.db,review-note-history.db,release-evidence}.test.ts
```

Staged code tree `cfa2a4f1611f80aedee31d841ba37a0e4048d32a` passed **180 tests with zero skips**, strict focused TypeScript and Git whitespace checks. The Build migration drill passed empty, populated, repeated, forced failure and restore checks. All five Prisma 6.19.2 schemas retained the existing unrelated `SetNull` warning.

PostgreSQL 17.10 ran on private sockets. Concurrent readers shared the lock. A close waited through deferred note commit and suppressed the late receipt. A close that locked first blocked the save. Revoked execution during a wait, interrupted opening, stale challenges, rollback, restart and restored gate rows all failed closed. The tests simulated operator observations, Clerk, ingress and capture. They used no live services or full application build.

## Combined verification

Local candidate `5b35e3b8` includes the migration from `dc1a2b40`. All 363 tests passed with zero skips. Focused strict TypeScript and Git whitespace checks passed. All five private Prisma clients passed validation and generation with the existing `SetNull` warning. The migration rehearsal passed on empty, populated, repeated and restored fixtures.

The combined run used the union of the suites above and the [guidance review suites](guidance-review-storage.md#private-verification). It added `briefing-assignment-flow.db`, `feature-comments.db`, `review-history-api.db`, `review-note` and the [reserved picker browser journey](reserved-picker-journey.md). Tests ran serially with a 150-second timeout. The browser test still supplied its own admission data. The separate database test exercised the real lock through a reserved save.

The [approval login](guidance-review-storage.md#restore-and-release-conditions) cannot call the Library admission sample. Both functions check the authenticated database login. Do not rely on an observation through another connection to protect an approval. Verify a separate lock operation within the decision transaction before connecting approval. Keep the operator's release permissions separate.
