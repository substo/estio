# DearBuild 4.5b · Observe Product links during one publication

**Offline only.** The [reader](../../lib/build/publication-map.ts) has no application caller or durable storage. The [PostgreSQL test](../../lib/build/publication-map.db.test.ts) supplies synthetic publications. No route, permission gate, deployment step or schema changes.

## What the Library example shows

The owner confirmed **Add source** for Library. Two reads during the blue publication found the same link. The fixture removed the link without changing either node. A third read during blue found no link. All three readings had the same publication identity. Each had its own database time.

The scanner then found a change in a helper that Library imports. No Build job existed. After reconciliation, the owner confirmed **Search Library** against the new page revision. The green publication named blue as its predecessor.

- Comparing the first blue observation with green cited the original and corrected edge IDs in both editions. The original edge had already left the database.
- Comparing the third blue observation with green left the earlier association unknown. A missing blue observation gave only `unknown`.
- Republishing the original bytes in blue required a new observation. Reconciliation changed the page revision again. The corrected link remained in Product, but its page binding was stale. The rollback comparison withheld the association. Repeating the first comparison still returned the original result.

**The gap before each read stays open.** A BuildEdge has no timestamp. A confirmation before publication cannot date an edge. A link could change between publication and the query, or between two queries. Even a complete source comparison leaves `linksAtPublication`, deployment and behavior unknown. Owner intent stays unassessed. No result authorizes work or changes a decision.

## Private handoff

1. Supply an [issued operator](../../lib/build/project-access.ts), the exact expected publication and one complete scan to `observePublicationMap`. Use a separate [reviewed inventory pin](../2026-12-19-dearbuild/inventory-provenance.md) in server configuration. The reader accepts no Product rows, capture timestamp or historical selector.
2. The reader rechecks the Estio operator and locks the pilot repository registration. It compares the [admission generation](publication-admission.md) and [local release evidence](../2026-12-19-dearbuild/release-evidence.md) before, during and after the transaction. It checks the predecessor too. The gate holds a shared lock through commit. The protocol depends on all switches and restores honoring that gate.
3. One read-committed SQL statement samples the scoped map. It records PostgreSQL statement start in UTC with microseconds. The time identifies the read, without an exact commit boundary. The reader checks the saved head and scan time, active file set, paths, hashes and import pairs. A curated uses edge can supply an expected pair. Extra static imports fail. Only the pinned scanner supplies source paths for traversal.
4. The statement includes every scanned page, all incident containment edges in either direction and all their endpoints. It never filters out a competing sibling to select one winner. More than 5,000 projected nodes or 5,000 containment edges rejects the observation. The [preview limits](../2026-12-19-dearbuild/release-impact-preview.md) still apply, including 12 links per page. Unchanged sources can retain older revision prefixes. The preview requires corroboration before using a retained page revision.
5. Keep the original frozen handle in memory. It exposes only publication identity and observation time. Invalid reads return null. Pass two original handles to `previewPublicationMaps` with current operator authority. The reader checks the registration again. The earlier capture must precede the next publication and match its full predecessor identity. Copies, reversed order, skipped publications and missing observations give only `unknown`. The comparison never queries today's Product rows.

The two clocks must agree. Neither a database timestamp nor a matching artifact proves traffic, the responding process for a particular request, or the document a person saw. See [serving evidence](serving-review-evidence.md). Observations can become stale after return. Recheck authority before any later use. Verify [commit ancestry](../2026-12-19-dearbuild/release-ancestry.md), tests, accepted criteria and runtime behavior independently.

## Requirements for later storage

Retain each observation independently, including repeats and conflicting observations of the same publication. Assign a stable observation ID and protect complete records against replacement. A revision, pair of node revisions or publication timestamp alone cannot identify an observation.

- Bind project, repository ID and identity, environment, opening generation, exact current and predecessor publications, and separate observation time. Preserve original timestamp precision and spelling.
- Retain the complete checked scan and independent approval evidence or immutable references to both. Preserve scanner and validation versions, source IDs, paths, hashes, uncertainty and directed imports.
- Preserve the exact scoped page and feature revisions, route and edition evidence, source bindings, confirmation history needed for eligibility, and every directed containment edge with its own ID and evidence. Preserve absence and conflicts. Keep a versioned completeness check. Never fill gaps from current rows.
- Keep this evidence private. Reauthorize retrieval and verify the binding and integrity of both inputs before comparison. Do not serialize the handles. The process-local projections omit unrelated text, attribution and aliases. They cannot survive a restart or support new evidence rules.

## Local verification

Start from reviewed base `b05d2acbb895c8de71e70d937ecf5a445c904692`. Check `python3 scripts/local-heavy-work.py status`. Run the [isolated staged archive](../2026-12-19-dearbuild/combined-checks.md) under `python3 scripts/local-heavy-work.py run typecheck`. Use an empty home, dummy URLs, blocked fetch and private copies of both Prisma packages. Validate and generate [five private clients](guidance-consent-storage.md#local-checks) only after checking paths, generators and outputs. Run the existing prepared-client Build migration rehearsal in disposable PostgreSQL.

Use strict TypeScript with no emit or incremental output. Include `lib/build/publication-map*.ts`, `lib/build/release-impact-*.ts`, `lib/build/serving-review-evidence.db.test.ts` and `lib/build/review-publication-admission.db.test.ts`. Run the new test separately, then the regression suites.

```zsh
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap lib/build/publication-map.db.test.ts
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap \
  lib/build/{release-impact-preview,review-publication-admission.db,serving-review-evidence.db,release-evidence,product-identity,product-identity-page.db,inventory-scope.db,pages,experience}.test.ts
```

The fixture uses the real admission functions and release reader with private files, synthetic web process settings, simulated sign-in and independent synthetic inventory pins. Only setup receives temporary Product write privileges. The fixture grants column update permission for the registration lock. No live privileges were tested. The reader never writes Product. No network request, shared database, agent, full build or deployment is required.

### Result

Staged code tree `c2fece7ca0131f616c3ed8c8f9aebda419609bd4` passed **85 tests with zero skips** on Node 26.6.0 and PostgreSQL 17.10. Eight checks covered the new reader. The other 77 covered the preview, admission, serving evidence, inventory scope, identity and page mapping. Focused strict TypeScript and Git whitespace checks passed. Only documentation followed.

The Build rehearsal passed for empty, populated, repeated and restored fixtures on private sockets. All five Prisma 6.19.2 schemas retained the existing unrelated `SetNull` warning. The first run used an invalid repository name in a rejection test. The corrected test uses a valid foreign identity so the reader must reject it.

## Combined verification

Local candidate `b2514bca` passed 107 tests with zero skips on 20 December. The combined run added Product identity projection and owner lookup to the ten suites above. It used the current and legacy private clients and disposable PostgreSQL. Focused strict TypeScript and Git whitespace checks passed. Both schemas retained the existing `SetNull` warning.

The first comparison still cited the original link after removal and rollback. A later observation could not reconstruct the removed link. This run used in-memory observations and synthetic release evidence.
