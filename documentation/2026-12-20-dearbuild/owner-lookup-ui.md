# DearBuild owner lookup UI · 2.7e2

The client selects the Product view from a validated lookup response. The normal workspace starts after its first valid snapshot. A change of mode closes the view and requires a fresh page load. [Lookup contract](owner-lookup.md)

The trial lists confirmed products first. Use the edition filter and enter a name, alias or typed subject link. Open current guidance to see its reason and exact revisions. Open a citation to read that revision in its own scope. **Decisions and feedback** pages through direct history. A question remains in the browser until **Preview guidance** runs. A revision conflict reloads the list and keeps the draft. An access denial clears the view and cancels pending requests.

## Local verification

The offline Chrome suite uses 390 × 844 and 1440 × 844 viewports. It checks keyboard lookup, edition switching, citation focus and history paging. It also checks malformed modes, stale results and late denial. The trace confirms zero polling, zero writes and zero requests from Ctrl/Command+Enter. Chrome sends the expected Origin for both POST routes and rejects a redirect. [Browser suite](../../app/(main)/dearbuild/owner-lookup.browser.test.ts)

The combined run passed all 135 tests, including 16 lookup cases. Focused strict TypeScript and Git whitespace checks passed. The run used synthetic browser responses in a guarded scratch copy with a private Prisma client.

The next verification step connects the browser to the real handlers and disposable PostgreSQL. Signed-in access and serving-slot checks remain open. The trial stays disabled.
