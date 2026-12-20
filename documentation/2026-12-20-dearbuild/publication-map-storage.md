# DearBuild 4.5c · Keep private Product observations

This local candidate extends the [4.5b reader](publication-map.md). The [migration](../../prisma/migrations/20261220090000_dearbuild_publication_map/migration.sql) creates an empty private schema. It adds no runtime grants, policies, backfill, route or deployment step. Only the disposable fixture connects storage.

## Capture and recovery

1. Allocate a lowercase UUID v4 on the server for each intended observation. Record it before capture. Keep it private.
2. Call [retainPublicationMap](../../lib/build/publication-map.ts) with an issued write operator, dedicated server keys, that ID, the expected publication and complete scan. Keep the approved inventory pin independent of the submitted scan. Never accept keys, pins, Product rows or capture times from a request.
3. Reuse the ID only for the same input during the same [admission opening](publication-admission.md). The service checks the complete current publication, predecessor, generation, ordered scan and pin. Concurrent attempts recover the winning row. A changed Product map does not replace it. A new measurement needs a fresh ID, even if it finds identical links.
4. Treat null as unavailable. A commit can succeed before authority or admission changes suppress the reply. Use `loadPublicationMap` with current read authority, server keys and the original ID to recover it after a switch or restart. Never infer a missing observation or automatically retry with a new ID.
5. Pass the two issued handles to `previewPublicationMaps`. Both reads and the comparison check current operator authority and repository registration. Reloads need no current Product, live release or current scan. Comparison requires adjacent publication identities and the earlier observation before the next publication.

The original one-statement read supplies the map, counts and PostgreSQL observation time. The write shares its transaction, registration lock and admission lock. Final checks cover the operator, inventory approval and local serving evidence. The account lock and admission lock last through commit. All release and recovery writers must respect admission.

## Evidence and limits

The [version 1 record](../../lib/build/publication-map-evidence.ts) binds the pilot, repository, production environment, generation, both exact publication strings and separate scan and observation times. It keeps scanner and validation versions, the checked scan, its approved pin and all scoped page and containment evidence. Reload checks the scan again. It verifies counts, unique identities, endpoints, page coverage and source bindings. Missing links and conflicting directions survive. A record over 16 MiB fails closed. The original scan, projection and comparison limits still apply.

The private projection keeps confirmed feature names by revision, confirmation times and revisions, edition, source references and directed edge evidence. It omits owner messages, purposes, aliases, actor IDs, check text and release tokens. The resolver uses the count of checks. It does not evaluate them. A future validation rule may require a new version. Never add missing fields from current Product.

The server authenticates the exact stored UTF-8 body with HMAC-SHA-256. The input starts with the JSON array of domain `publication-map-v1`, key ID, project and observation ID. Keep the independent 32-byte secret keys outside the database. Keep old verification keys for historical reads. The seal detects changed or substituted records. It cannot detect deletion of an entire record, a coordinated rewind or a compromised signer. Preserve an independent ID inventory and reconcile it during recovery.

Source paths and observed links cannot establish traffic, delivery, behavior or owner intent. A later link cannot date a publication. Verify ancestry, acceptance criteria, deployment and behavior separately. No service here starts work or revises a decision.

## Restore boundary

Keep writers stopped. The normal public and Studio restore omits `publication_history`. Restore it separately from the same verified backup in isolation. Keep the private owner, row security, immutable trigger and restricted permissions intact. Check all default and restored privileges before enabling reads. Never restore an open admission gate. Follow [admission recovery](publication-admission.md#access-and-recovery) for ephemeral state.

The fixture uses the existing direct admission login with private schema usage and explicit read and insert policies. The restored reader has read access only to history and no Product map access. Live roles, key custody, complete backup coverage and recovery remain unverified. Keep private records, identifiers and keys out of logs, prompts and client responses.

## Focused rehearsal

Use the [staged private archive](../2026-12-19-dearbuild/combined-checks.md) and [five private client procedure](guidance-consent-storage.md#local-checks). Check `python3 scripts/local-heavy-work.py status` first. Run the entire offline script under `python3 scripts/local-heavy-work.py run typecheck`. Use a clean environment, empty home, dummy URLs, blocked fetch and private copies of both Prisma packages. Check the sole generator, package locations and exact output before each validation and generation.

Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients`. Use strict TypeScript with no emit or incremental output. Include `lib/build/publication-map*.ts`, `lib/build/release-impact-*.ts`, `lib/build/product-identity*.ts`, `lib/build/product-memory-api.db.test.ts`, `lib/build/serving-review-evidence.db.test.ts` and `lib/build/review-publication-admission.db.test.ts`.

```zsh
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap \
  lib/build/publication-map*.db.test.ts \
  lib/build/{release-impact-preview,review-publication-admission.db,serving-review-evidence.db,release-evidence,product-identity,product-identity-page.db,inventory-scope.db,pages,experience,product-memory-api.db}.test.ts
```

The [storage test](../../lib/build/publication-map-storage.db.test.ts) used private files and synthetic keys, sign-in, publications and approvals. The fixture created a real accepted decision. During blue, Library linked to **Add source**. A reversed sibling made the link uncertain. Removing both links left an explicit gap. The fixture changed an imported helper without a Build job. The owner renamed the same feature to **Import video**. The fixture supplied an explicit corrected binding for green. Rollback made the binding stale.

A [fresh process](../../lib/build/publication-map-process.test.fixture.ts) compared all four pairs after PostgreSQL restart and filtered restore. It received only synthetic key material, IDs and the private database location. Missing history returned unknown. Restoring the private schema recovered the original comparisons. The accepted journal stayed identical and the job count stayed zero.

### Result

Staged code tree `7f3feb603c81b66cc6883f76bcfb24059725373e` passed **107 tests with zero skips**, strict focused TypeScript and Git whitespace checks. Only this handoff followed. Node 26.6.0 and PostgreSQL 17.10 ran locally. All five Prisma 6.19.2 schemas passed validation and generation with the existing unrelated `SetNull` warning.

The Build migration rehearsal passed on empty, populated, repeated and restored fixtures. It checked forced failure, private defaults, prior clients, full restore and separate private restore. The deferred commit held both the admission and operator locks. An authorized reload recovered the lost reply. Wrong keys, changed bytes, a substituted valid record, unexpected grants and incomplete or foreign evidence failed closed.

The initial strict check found a nullable route mismatch. The reader now converts absent fields to the resolver's optional values. No full build, real sign-in, service call, release or deployment ran.

## Combined verification

Local candidate `67f71d0c` passed 138 tests with zero skips. The combined run added owner lookup, Product identity projection and routing clarification to the suites above. Focused strict TypeScript and Git whitespace checks passed. This run used the current private Prisma client. The separate five-client migration rehearsal is recorded above.

The database restart and private restore checks ran again. The comparison stayed unknown after restoring only the public and Studio schemas. The private restore recovered the original comparisons without granting the reader access to the current Product map. The approved events stayed unchanged. No Build job appeared.
