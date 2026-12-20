# Product story grouping • 20 December 2026

The [owner audit](owner-trial-audit.md#reproduced-objection-to-first-confirmation) identified two changes in the display of completed work. Both failed under the new tests on `683d8bdc`. After the first confirmation, **Add source** moved from its story group to the remaining Substo feature. With one matching feature, **Check duplicates** moved from the feature to a story group.

[Product](../../lib/build/features.ts) now uses explicit job references for stored features and assigned processes at every revision. A story alone stays under **Work by story**. A unique inferred process or technology also needs matching inventory files. A reused display key requires review. Direct job links still identify the job. No stored assignments change.

## Local verification

The [projection tests](../../lib/build/product-map-identity.test.ts) cover one and two matches, edition filters, renames, additions, explicit references and collisions. The [handler test](../../lib/build/product-identity-api.db.test.ts) uses identity POST and workspace GET with simulated authentication. It compares saved jobs including approvals, curated edges and controls. It also checks aliases, memory citations and Talk selections.

The run used the [guarded scratch recipe](../2026-12-19-dearbuild/combined-checks.md) with the changed files overlaid on the base archive. Both Prisma clients stayed in scratch. PostgreSQL 17.10 used disposable Unix sockets. Chrome used intercepted requests.

All 236 tests passed with zero skips. They covered Product, identity, links, story parsing, page history, workspace projection, Talk and briefing. The offline browser suites covered access denial, identity and Product overview. The [390 × 844 phone check](../../app/(main)/dearbuild/identity.browser.test.ts) opened the separate work by keyboard after confirmation. Focused strict TypeScript and Git whitespace checks passed.

No shared data, signed-in service, worker, provider, full build or deployment participated. The remaining trial checks in the audit still apply.
