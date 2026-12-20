# DearBuild 2.1b4a — Persisted inventory

Local task branch `t3/scope-project-reconciliation` started at `716a973e052fd565c11557872da306e6b5b30f4a`. Retain the checkout for integration.

## Reconciliation rules

[Reconciliation](../../lib/build/store.ts) uses the [server project context](project-access.md) and the existing shared mutation lock. The transaction restricts control, nodes, edges, bulk writes and both SQL updates to that project. Old edge endpoints must exist in the project before any new file can satisfy a reference. New imports must resolve within the submitted scan.

The [scanner](../../lib/build/scanner.ts) and reconciliation share the original path ID calculation. Reconciliation checks the scan shape, source paths, IDs and import lists. An existing source must be a page or resource with the exact single source path. An arbitrary `file-` prefix cannot retire an unrelated record.

- A derived name refresh preserves freshness. An explicit owner name wins even when it equals the path.
- Changes invalidate consumers through both previous and incoming links. Changed styles and uncertain changes invalidate the project's whole map. Removed sources retain their IDs and history.
- Only scanner-owned `uses` links are replaced. An existing curated link for the same pair remains. Other unique collisions abort the transaction.
- An exact repeat leaves inventory and control unchanged, including `scannedAt`. A new head with identical source content updates the scan metadata alone. Pause, memory, approval and job state stay intact.

## Local verification

Used a private scratch source copy and independent copies of the existing dependencies. Generated Prisma Client 6.19.2 only there. Focused strict TypeScript passed for the scanner, store, both database tests and their imports. The focused run passed 44 tests with zero skips.

```sh
NODE_ENV=test DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_fixture \
  DIRECT_URL=postgresql://127.0.0.1:1/dearbuild_fixture \
  DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  node --import tsx --test --test-concurrency=3 \
  lib/build/{atlas-inventory,build,experience,inventory-scope.db,pages,retired-pages.db}.test.ts
```

[Inventory tests](../../lib/build/inventory-scope.db.test.ts) and the [retired-pages regression](retired-pages.md) used [disposable PostgreSQL 17.10 clusters](../../lib/build/test-postgres.ts) on private Unix sockets. The migrated tables retained the pilot constraint, one project and zero memberships. Separate table copies allowed synthetic foreign data. One copy retained global uniqueness. Another allowed overlapping IDs for tests of scoped SQL, traversal, control and edge deletion.

The tests rejected forged contexts, project selectors, malformed scans, mismatched source identities and missing or foreign endpoints. A collision on the final edge insert rolled back the control update, new nodes, naming changes, tombstones, invalidations and edge deletion. Identical scans preserved every saved row. Restoration kept owner evidence, approvals and curated links.

## Limits

The [pilot and global keys](project-migration.md) remain. A path ID does not verify repository origin, commit or scan completeness. Credential binding, repository verification, watch, scheduled review and worker changes remain separate. No live or shared database, service activation, full typecheck, build or deployment formed part of these checks.
