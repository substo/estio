# Find products by current name

At `085a3a3e`, offline Chrome showed no name matches when the owner typed `VIDEO`. Both the phone and desktop regression checks failed at the missing match count. The server test also shows that `Import video` needs review when used as an alias. [Product-link contract test](../../lib/build/product-links.db.test.ts)

Type part or all of a current name to move matching products to the top of the list. The list ignores case and repeated spaces and respects the edition filter. Each match shows its product ID so the owner can choose between identical names. Select a row to open its guidance. **Find product** still checks aliases and typed subject links. A review result stays visible when the owner selects a listed product. An already open product keeps its own panel while the owner searches.

The offline Chrome checks cover 390 × 844 and 1440 × 844. They check a unique current name, duplicate names, edition changes, review and unknown results, an obsolete reply after clearing the search, and the approved `Add source` alias. They also check keyboard focus and the unsent question. [Browser checks](../../app/(main)/dearbuild/owner-lookup.browser.test.ts)

All 22 Chrome checks passed with zero skips. Focused strict TypeScript and `git diff --check` passed. The checks use synthetic responses and a private Prisma client in a guarded scratch copy. Verification is limited to the offline browser and the focused typecheck. [Scratch setup](../2026-12-19-dearbuild/combined-checks.md)
