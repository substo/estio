# DearBuild owner lookup UI · 2.7e2

The client selects the Product view from a validated lookup response. The normal workspace starts after its first valid snapshot. A change of mode closes the view and requires a fresh page load. [Lookup contract](owner-lookup.md)

The trial lists confirmed products first. Choose an edition. Type part of a [current name](owner-name-search.md) and select the matching row. Use **Find product** to check an approved alias or permanent subject link. Open current guidance to see its reason and exact revisions. Open a citation to read that revision in its own scope. **Decisions and feedback** pages through direct history. A question remains in the browser until **Preview guidance** runs. A revision conflict reloads the list and keeps the draft. An access denial clears the view and cancels pending requests.

When the question has no selected feature, [opening a citation](owner-advisory-choice.md) leaves the suggestion and the question intact. **Select suggested product** opens the overview. **Preview guidance** then checks the selected feature.

## Local verification

The offline Chrome suite uses 390 × 844 and 1440 × 844 viewports. It checks keyboard lookup, edition switching, citation focus and history paging. It also checks malformed modes, stale results and late denial. The trace confirms zero polling, zero writes and zero requests from Ctrl/Command+Enter. Chrome sends the expected Origin for both POST routes and rejects a redirect. [Browser suite](../../app/(main)/dearbuild/owner-lookup.browser.test.ts)

The combined run passed all 135 tests, including 16 lookup cases. Focused strict TypeScript and Git whitespace checks passed. The run used synthetic browser responses in a guarded scratch copy with a private Prisma client.

The [two-slot API check](owner-lookup-runtime.md) used simulated sign-in. The [restored owner test](owner-lookup-journey.md) connected this interface to the real handlers with synthetic sessions and disposable PostgreSQL. Live access remains unverified. The trial stays disabled.

## Combined verification

On 20 December, local commit `085a3a3e` passed 277 tests with zero skips. Focused strict TypeScript and whitespace checks passed. Both temporary Prisma clients retained the existing `SetNull` warning.

The [isolated setup](../2026-12-19-dearbuild/combined-checks.md) covered the lookup view, access denial, overview, pending decisions and Talk preview. It also repeated the normal Library, filing and guidance journeys. Lookup browser cases used simulated data. The separate handler tests used disposable PostgreSQL. This run did not connect the lookup view to a restored database.

The [link test](../../lib/build/product-links.db.test.ts) distinguishes approved aliases from display names. **Add source** can resolve when approved as an alias. Searching for the current name **Import video** can require review. The [name search checks](owner-name-search.md) cover explicit selection and duplicate names in both editions.
