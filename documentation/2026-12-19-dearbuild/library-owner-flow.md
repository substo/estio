# DearBuild 2.7b — Library owner acceptance

The local branch `t3/dearbuild-library-owner-test` started from `a2e9a56a3a23c12225cbbb3aa8382d4fdffcc596`. The registered checkout stays available for unpublished integration.

## What the test covers

The [owner flow](../../app/(main)/dearbuild/library-owner.browser.test.ts) runs the real Workspace and Form controls in headless Chrome at 390 × 844. It uses keyboard actions and checks the width of both populated histories.

The [offline bridge](../../app/(main)/dearbuild/offline-owner.test.fixture.ts) takes the browser's method, path, headers and original JSON string from the [browser fixture](../../app/(main)/dearbuild/offline-browser.ts). It adds synthetic Estio host, origin and same-origin metadata. Each NextRequest must match middleware, enter the simulated Clerk callback once and pass without a redirect or rewrite. The bridge sends the same request to the corresponding handler. It returns the actual HTTP status and JSON to React. The test controls polling and handles each expected request in order.

[buildTestDatabase and buildTestAdmin](../../lib/build/test-postgres.ts) create a private PostgreSQL cluster on a Unix socket and simulate Clerk and Next headers. The real administrator checks use the disposable account. Only the test process enables both owner APIs.

1. Scan one synthetic Studio Library page and reconcile it in process. Open **The app → Studio → Library**. Create **Add source** for both editions. Check the revision 1 receipt and the refreshed Product record.
2. Save distinct original notes and reasons. Propose and accept a decision in each edition. Edit and replace the Estio decision. Keep another edit pending. Check each receipt against a fresh history read. Review produces nine events, zero jobs and zero conversations. The complete paused control row stays unchanged.
3. Rename the feature to **Import video** and explicitly retain **Add source**. Check revision 2 and reload. Find the former name. Verify the same permanent ID and Library link. Open both decisions and compare the original words, line breaks, spaces, emoji and reasons.
4. Ask “Improve how we add videos.” from Product with Estio selected. Verify the saved subject, revision, synthetic read-only profile and single unsent message. The queue stays paused. No thread or plan item starts.
5. Call [readAgentBriefing](../../lib/build/agent-briefing.ts) separately with the plain question in each edition. Check the rendered evidence against its structured data. Compare the suggested subject with an explicit selection. A selection from before the rename returns no subject or guidance.
6. In a separate subtest, save one note in the empty shared history. Drop the real response after commit. Choose **Retry same feedback**. Compare the complete request string and the original receipt, including its timestamp. Only the duplicate flag changes. The database still contains the same single shared event.
7. Simulate impersonation and select Estio again. The memory handler returns 403. The browser clears its private view and the briefing reader returns only a denial.

| Edition | Accepted guidance | Citations |
| --- | --- | --- |
| Estio | Reuse the existing source for a duplicate URL. Preserve human notes. | Decision 4 and original feedback 1 |
| Substo | Create a separate source for each import of a duplicate URL. | Decision 2 and original feedback 1 |

The test compares project, feature, edition, record IDs and revisions with the records created through the browser. The evidence excludes raw notes, draft reasons, the previous rule, pending edit 5 and the other edition's rule. Open work and release status remain unknown. The test creates no jobs.

## Local verification

Use the [isolated source and client recipe](combined-checks.md) through client generation. Run the following commands in that temporary copy. The suite needs local Chrome and `DEARBUILD_TEST_PG_BIN`. Require zero skips.

```zsh
set -e -o pipefail
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'*.browser.test.ts lib/auth/dearbuild-product-routing.test.ts \
  lib/build/{library-history,product-identity-page.db,product-memory-api.db,product-links-api.db}.test.ts | tee focused.log
grep -q '^# skipped 0$' focused.log
echo '{"extends":"./tsconfig.json","include":["middleware.ts","lib/auth/dearbuild-product-routing.test.ts","app/(main)/dearbuild/*.browser.test.ts","lib/build/product-identity-page.db.test.ts","lib/build/product-memory-api.db.test.ts","lib/build/product-links-api.db.test.ts","lib/build/agent-briefing.db.test.ts","lib/build/library-history.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 112 focused tests passed with zero skips. They include 71 existing browser cases, the Library flow and its receipt recovery subtest. Strict targeted TypeScript and Git whitespace checks passed. The run used Node 26.6.0 and PostgreSQL 17.10. Both Prisma 6.19.2 clients were generated in scratch with private Prisma packages and a temporary home. The task checkout links the canonical dependencies.

The first strict run found TS2304 in the existing [startHistory helper](../../app/(main)/dearbuild/access-denial.browser.test.ts). The unchanged base reproduced the error in isolation. Adding the missing `TestContext` type import fixes the helper without changing its behavior.

## Limits

This is an offline integration check. It does not cover live sign-in, Next.js HTTP dispatch, proxies, physical devices, screen readers or production data. The test reads the briefing separately. It does not prove delivery, acknowledgement or model behavior. No worker, external service, shared database, full build, push, release integration or deployment was used. The runtime and rollout gates are unchanged.
