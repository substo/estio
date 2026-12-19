# DearBuild 1.6c — Removed pages in the saved map

Local task branch `t3/dearbuild-map-reconciliation` starts at `5464af2cd9c413d8d71f02c165d1025fac5555ab`. This check used synthetic records only.

## Map and review rules

The scanner already writes `Removed from tracked inventory` to `spec.observed` when a tracked file disappears. The map and daily review now use that exact marker on `file-` records. A stale page can still exist and need review. The change also works on previously marked records before another scan.

The snapshot keeps the original nodes and edges. The app and Product omit removed pages from current page lists and work counts. The app shows previous records separately for two moves.

| Previous address | Current address |
| --- | --- |
| `/admin/platform/build` | `/dearbuild` |
| `/admin/platform/build/design` | `/dearbuild/design` |

Both records must match their exact `app/(main)` page files and routes. The old page must be removed and the new page active. Missing, ambiguous or inconsistent matches create no link. Returning pages regain their own identities and leave this history view.

The previous page shows its saved name, linked features, work, rules and watch references. Product search includes both addresses for those work and feature entries. Work links use the old node ID, exact page path or exact containing directory. The existing snapshot limit of 200 recent jobs still applies. History adds no current feature claim, verification, rule, approval or review target. The scanner still replaces its own static import evidence when files change. Curated edges stay on their original IDs.

Watch changes, undescribed pages and stale rotation use the same active page list. A mixed watch can select an active link. A removed-only watch retains its pending update. A previous daily approval for a removed file enters `blocked-stale-approval` on claim, even with a matching node revision. The approval record remains intact.

## Local verification

From the repository root, run the following command with PostgreSQL 17 tools installed.

```sh
NODE_ENV=test DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_fixture \
  DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  node --import tsx --test --test-concurrency=3 lib/build/*.test.ts
```

All 104 tests passed with zero skips. Without `DEARBUILD_TEST_PG_BIN`, the database rehearsal skips. The fixture creates a private socket-only PostgreSQL cluster under `/tmp`. The original task applied only the Build workspace migration. The combined fixture creates a minimal User table and applies the workspace, talk and project migrations. It removes the cluster after the run.

- `lib/build/retired-pages.db.test.ts` populated three old pages, a dependency, owner evidence, a decision, an approval and curated links. Moving two pages and removing the unrelated page left exactly two active pages. The next identical scan reported zero changes, invalidations and renames. Node revisions, jobs and edges stayed identical. The inventory timestamp can advance.
- The same fixture checked an old daily claim, a pending watch on a removed screen and a mixed watch. The mixed watch queued once. Repeating the scan and advancing the day did not repeat that update. Restoring both original files with unchanged contents restored their IDs, owner name, links and review eligibility. Undescribed review preceded stale rotation.
- `lib/build/pages.test.ts` covered old snapshots, ambiguous and unrelated matches, historical search, work ownership and current page counts.
- A focused strict TypeScript check passed for the two tests, `app/(main)/dearbuild/product.tsx` and their imports. An offline Chrome fixture rendered AppMap and ProductList at 1280 × 800 and 390 × 844. Enter and Space opened sections and pages. The previous feature opened in Product with a link to `/dearbuild`. Empty state and horizontal overflow checks passed.

No schema change, full build, repository-wide typecheck, live inventory, signed-in session or service activation formed part of this check. Integration and live verification remain separate.
