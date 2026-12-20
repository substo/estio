# DearBuild 4.5 — Offline source impact preview

Branch `t3/offline-change-impact-preview` starts at `27174f29475c575e257e39a42fc0638864f5ca64`. The [preview](../../lib/build/release-impact-preview.ts) compares two reviewed inventories in memory. It has no application caller, storage, network access or side effects.

## Studio Library example

A synthetic change without a Build job modifies a helper imported by Library. The previous projection links **Add source** to both editions. The current projection independently links **Import video** to Estio and **Search Library** to Substo. The renamed feature keeps its permanent ID. The preview cites both sets of links separately. It cannot say which feature changed behavior.

A second example removes an import from one consumer and adds an import to another. Read each path from the changed file to the importing file and then to the page. A removed dependency also has a citation when its own bytes stay unchanged. Look up the importer's `removedImports` and follow its `previous.pagePaths`. The new graph cannot extend a path from the previous graph.

A rollback republishes earlier bytes at a later time. A revert restores them under a new revision. Both comparisons use the publication order. Comparing the original and restored bytes can give zero changes. Neither case proves behavior, reverses a decision or establishes [commit ancestry](release-ancestry.md).

## Trusted inputs

1. Authorize a private read separately. Pass the server project context and independently checked pilot repository registration. A project ID or an inventory digest alone grants no access.
2. Supply the production `local-match` projection from the [release reader](release-evidence.md). Bind each snapshot to its independent publication identity. Revision, build ID, fingerprint, slot and exact UTC time must match. Slots must alternate and time must advance, including microseconds. The previous record can be a bootstrap. Verify actual service and traffic separately.
3. Supply the [scanner](../../lib/build/scanner.ts) results and independently reviewed [inventory evidence](inventory-provenance.md) for each revision. Never generate the expected digest from an incoming scan. The helper rechecks scope, heads, IDs, paths, imports, uniqueness, page presence, size and both pins. One revision cannot have conflicting inventories.
4. Supply each publication's own complete Product projection or `null`. Include the exact publication, scoped page and feature rows, and their directed containment edges. Preserve each row's project ID. The caller must establish historical association evidence independently. BuildEdge has no timestamp. A current map copied into an earlier publication cannot establish that history.
5. Keep the result private. Recheck all bindings before future use. The helper cannot authenticate a caller, establish freshness or detect a falsely attested historical projection.

The [association checks](../../lib/build/release-impact-associations.ts) require a unique active page, its exact file ID, source path, route and checked source revision. Reconciliation can retain an earlier head for unchanged bytes. The current side accepts that prefix only when the previous scan corroborates it. Older uncorroborated prefixes remain unknown. Host rules and explicit scope constrain each edition.

Only direct, confirmed page-to-feature `contains` links qualify. The [Product identity](product-identity.md) must have a valid permanent ID and an ordered confirmation history by publication time. The [owner description](review-note-features.md) must match the page ID, row revision and source revision. Distinct-purpose descriptions also require the matching edge ID and fingerprint format. Other links require verified evidence at the page source revision. Neither type verifies feature behavior. Moves produce separate removals and additions. A matching route, name or content hash cannot transfer a link.

## Reading the result

- `unknown` discloses no details when scope, publication or inventory checks fail.
- `source-comparison` preserves both publication identities. It reports added, removed and modified files, plus resolution changes with unchanged file bytes. Paths use scanner IDs. Join each last page ID to the same side's `findings`. Subjects carry only the permanent ID, revision, edge ID and link basis.
- `linked` means one eligible candidate in that edition. `ambiguous` keeps competing candidates unselected. A broken or duplicate association can leave the entire choice unknown. Missing links never erase a valid source path.
- `partial` flags known gaps on either side. Read `gaps` and `unknownPages` before using a result. Dynamic imports, changed stylesheets and missing page paths can leave consumers unknown. Even an untruncated result covers only scanner evidence. Runtime dependencies, unscanned files, deployment, tests, acceptance criteria and behavior need independent checks. The preview reads no decisions and authorizes no action.

The comparison counts all changes and shows the first 64 by file ID. Each row cites up to 16 added and 16 removed imports. Each side walks at most 50,000 reverse edges and 12 hops per path. A visited set stops cycles. Sorted breadth-first traversal retains one shortest path per root and consumer, with separate limits of 64 page paths and 64 other paths. Product inputs allow 5,000 nodes and 5,000 edges per side. More than 12 containment edges on a page withhold all its candidates. Limits produce explicit gaps.

## Local checks

The [synthetic tests](../../lib/build/release-impact-preview.test.ts) use the actual scanner and inventory digest. They exercise old and new consumers, removed dependencies, shared code, moves, rollback, revert, repeated and reordered inputs, conflicting identities, time precision, missing evidence, foreign rows and traversal limits.

Run from the task checkout with the canonical dependency link.

```zsh
set -eu
python3 scripts/local-heavy-work.py status
NODE_ENV=test nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{release-impact-preview,product-identity,product-identity-contract,pages,features,experience}.test.ts
config=$(mktemp "$PWD/.impact-check.XXXXXX")
trap 'rm -f "$config"' EXIT
echo '{"extends":"./tsconfig.json","include":["lib/build/release-impact-*.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > "$config"
python3 scripts/local-heavy-work.py run typecheck nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p "$config" --pretty false
git diff --check
git diff --cached --check
```

Node 26.6.0 passed 51 tests with zero skips, including 15 preview tests. Strict targeted TypeScript passed through the local gate after two fixture type corrections. Both whitespace checks passed. No Prisma generation, database, service, worker, provider, full build, push or deployment ran.

The next step needs trustworthy historical Product snapshots and separate observations of serving behavior. Compare those observations with approved criteria before proposing any contradiction for review.
