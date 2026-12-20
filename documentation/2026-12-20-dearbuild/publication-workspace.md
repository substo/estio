# DearBuild publication comparison in Workspace

Product shows **Compare source changes** when a successful normal `GET /api/build` snapshot has the top-level field `publicationComparison: true`. The action stays hidden in lookup-only mode. An accepted snapshot without literal `true`, or a refresh failure, removes the action and closes the comparison. A refresh failure keeps the last Product data available.

Open the dialog and choose Estio or Substo. Select **Read comparison** to send `{"action":"publication-summary","edition":"estio"}` or the corresponding Substo request to `POST /api/build/product-memory`. The Workspace uses its same-origin request with caching disabled and redirects rejected. Opening the dialog and choosing an edition make no request. The existing Workspace poll keeps its interval. [Owner request contract](publication-owner-read.md)

The reader validates the full reply for the requested edition. A missing comparison has its own message and omits the observation times and features. A failed or invalid reply clears the previous result. [Dialog states](publication-summary-view.md)

Successive grants keep the open dialog and its result. Withdrawal ends that grant. A delayed success from an ended grant cannot appear after a new grant. A 401 or 403 closes the Workspace, even when the comparison has closed or its grant has ended.

## Local verification

The offline Chrome suite mounts the normal Workspace and intercepts its HTTP requests. It covers desktop and mobile, exact request shape, grant changes, stable polls, late responses, errors and denial. It also checks lookup-only mode and keyboard opening and closing. The checks verify that the Product search filter and an unsent process draft stay available. [Chrome suite](../../app/(main)/dearbuild/publication-workspace.browser.test.ts)

Focused strict TypeScript uses a private Prisma client. Browser requests use synthetic snapshots and summaries. The checks cover the client Workspace and its access boundary. [Isolated check procedure](../2026-12-19-dearbuild/combined-checks.md)

The test archive used base `aae950cd` and the Workspace comparison paths. All nine new Chrome cases and 109 regression cases passed with zero skips. Focused strict TypeScript and Git whitespace checks passed.
