# DearBuild 4.5d6 · Compare restored observations in Workspace

The [offline Chrome test](../../app/(main)/dearbuild/publication-workspace-journey.browser.test.ts) opens the normal Workspace with its access boundary. It intercepts Chrome requests and passes them to the [Workspace GET](../../app/api/build/route.ts) and [Product memory POST](../../app/api/build/product-memory/route.ts). The test translates the isolated browser origin and simulates proxy headers and Clerk sign-in. It checks the request URL, origin and fetch options. It supplies missing Fetch Metadata from those checks.

The [history fixture](../../lib/build/publication-summary-journey.test.fixture.ts) captures three observations on a disposable PostgreSQL Unix socket. The test archives the private schema with `pg_dump` and renames the original schema. It removes the reader's access to the original and uses `pg_restore` in the same cluster. The public schema supplies the existing trigger function and current Product records. This check covers the private history restore only.

## Owner journey

- With no setup, Product has no comparison action. The normal Workspace poll returns the same snapshot. The lookup-only trial returns its limited Product list. Neither view requests a comparison.
- With server selection and active pilot ownership, the normal GET adds only `publicationComparison: true`. Opening the dialog, choosing an edition and polling make no history request. Each explicit read sends only the action and edition.
- For the original pair after rollback, Estio shows **Add source** at revision 1 and **Import video** at revision 2 together. Substo shows **Browse library** on both sides. Selecting the later observation and rollback on the server gives two uncertain links and no supported feature.
- The test checks the strict comparison response, the UTC times and the dialog. The existing administrator snapshot still contains current Product details. The comparison supplies no private identifiers, keys or source evidence. It cannot establish deployment, behavior, links at publication or owner intent.

## Membership loss

Revocation sends no immediate notice. The open result stays visible while idle and while the next 15-second poll response waits for delivery. When Chrome receives the response, the comparison action and dialog disappear. The administrator retains Product access. A successful response from an earlier request cannot restore the comparison. A second check restores membership in the same session and selects Estio again. The earlier success cannot fill the new dialog.

In a separate visit, the owner loses membership after a successful GET. A comparison refresh before the next poll receives HTTP 403. The test dismisses the dialog before it delivers the denial. The Workspace then removes private content, focuses **Reload DearBuild** and stops polling.

The test compares stored Product nodes, edges, control, jobs, conversations, memory events, admission and sealed observations across restore and reads. It changes pilot membership separately for the access checks.

## Local verification

Use the [isolated archive procedure](../2026-12-19-dearbuild/combined-checks.md) under the local typecheck gate. Start a temporary Git index at `737bb479680981b26c6d54a5d36d9b9f69bea1ee`. Add only the new browser test. Check [private Prisma paths and the sole generator](guidance-consent-storage.md#local-checks) before validation and generation. Use only the current private client. Set an empty home, dummy database URLs and blocked Node fetch.

```zsh
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap \
  'app/(main)/dearbuild/publication-workspace-journey.browser.test.ts' \
  'app/(main)/dearbuild/publication-workspace.browser.test.ts' \
  'app/(main)/dearbuild/publication-summary-journey.browser.test.ts' \
  lib/build/publication-{availability.db,owner.db,summary.db,summary-api}.test.ts
```

Run strict TypeScript without emit or incremental output. Include the three browser tests, Workspace, both routes and the availability and owner database tests.

Code tree `7b4f19a563df3dd455780f7339bb7166f9a3a7ad` passed **45 tests with zero skips**, including six new Chrome cases. Strict targeted TypeScript and Git whitespace checks passed. The browser used 390 × 844 and 1440 × 844 viewports. Node 26.6.0 and PostgreSQL 17.10 ran locally. Prisma 6.19.2 retained the existing unrelated `SetNull` warning.

The first run lacked same-origin Fetch Metadata on intercepted requests. The next run waited for a response body after the access boundary aborted the denied fetch. The final test waits for the denial screen and bounds successful network waits. These were test setup issues. The checks found no product defect. They used no live sign-in, proxy, provider, shared database, full build or deployment.
