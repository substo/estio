# App architecture

## Find a connection

Open **DearBuild → Product → App architecture**. Select **Studio → Import video**. The first path follows the form, API route, import service and Studio records table. Select a node to explore its other links. **Uses** goes downstream. **Used by** goes upstream. Each line number belongs to the source file that contains the reference.

Use **Linked features** to see potential downstream effects of a change to the selected file. The search field accepts feature names and repository paths. Select a layer to browse all matching files. The chart supports keyboard navigation. Escape returns to Product.

The chart uses the source catalog. A matching confirmed feature can supply its current name by permanent ID. The chart never assigns, confirms or renames a feature. Some catalog entries point to shared policy files. A separate starting file makes the main implementation easier to find. **Catalog reference** retains the original file when these differ.

All editions includes the web and Build sources. A single edition starts from its own and shared catalog features. It follows their file dependencies. A shared file can import code for both editions. A source link does not grant access to either app.

## Find a route or table

Open **Product → App architecture → API routes and data**. Open a feature or a source file first. The list includes indirect connections. Search for a route or table. Select its row to see a path with line numbers. Select any other file on that path to inspect it. Use **Back** to return.

For example, select **Studio → Import video**. Filter destinations by `studio/studio_records`. The path leads from the import form to the API route, the service and the table. Each line number belongs to the file directly above it. For the reverse lookup, open the table and select **Linked features**.

The feature view includes the primary implementation and any catalog reference. Choose **Main implementation only** to start from the main file alone. Use **API** or **Data** to narrow the results. A file view starts from that file only. The list excludes the currently displayed node. It shows eight rows initially. It searches all rows within the authorized edition response. Expanding a path sends no network request.

Agents can run these commands in a trusted checkout.

```sh
node scripts/build/source-graph.cjs studio-source-import
node scripts/build/source-graph.cjs studio-source-import --to studio/studio_records
node scripts/build/source-graph.cjs app/api/studio/library/import/route.ts --to lib/studio/library-import.ts
```

The first command returns `reachable` with API and data nodes. The second and third accept one exact target from the source scan. An unknown target fails. A known target with no path gives an empty `steps` array. The CLI uses the full checkout. The browser uses its selected edition. Compare the digest and starting files before comparing results.

Both tools ignore type-only references and stop at cycles. A direct starting file takes priority. Otherwise the first starting file that reaches the target supplies one shortest path. The `partial` flag reports unresolved evidence anywhere in the reachable files. A path shows a possible dependency. Check the actual code and runtime before drawing conclusions about reads or writes.

### Forward lookup checks · 23 December

The staged source tree `3c555cb61` passed 58 focused checks, strict focused TypeScript and 25 compiled checks. No test was skipped. The [browser checks](../../app/%28main%29/dearbuild/owner-dashboard.browser.test.ts) covered 390 and 1440 CSS pixels. They verified switching the starting file, layer filtering, more than eight results, empty results, access loss and the return to an expanded path. The [signed fixture](../../tests/dearbuild-review-runtime/signed.browser.test.ts) used simulated sign-in, disposable PostgreSQL, Chrome, Next.js and loopback TLS Caddy on both web slots. The forward and reverse paths matched, including the line numbers. No production session or Library save was involved.

The [scanner checks](../../scripts/build/source-graph.test.ts) traced every recorded API and data destination for each catalog entry. The local Import video lookup found 13 API routes and 75 data references across both starts. The main form alone reached 41 destinations. The path to `studio/studio_records` went through the request at line 45, the import at line 6 and the SQL reference at line 20. The scan also reported unresolved links. These counts describe the tested sources. They are not a list of operations performed by one import.

## Trace a linked feature

**Show path** explains why a file or table appears under **Linked features**. The [web release](architecture-release.md#linked-paths-and-thread-recovery) includes this control.

1. Open **Product → App architecture**. Search for `studio/studio_records` and select the table.
2. Open **Linked features**. Choose **Show path** under **Import video**.
3. Follow the form, request handler and import service to the table. Each line number belongs to the file directly above its arrow. Select any file to inspect its other connections. Use **Back** to return to the table.

A direct feature entry needs no intermediate steps. For an indirect link, the chart prefers the main implementation if it reaches the selected source. Otherwise it checks the catalog reference. It shows one shortest path from that starting point. A shared table can have many independent consumers.

Agents can run `node scripts/build/source-graph.cjs studio/studio_records`. The output preserves `relatedFeatures`. Each item in `relatedPaths` identifies the feature by its stable ID. Each step gives the source file, link type and line leading to the next file. The last step identifies the target. For a feature query the target can be any of its entry files. Check the digest and edition before comparing results with a running build.

The [shared path search](../../lib/build/architecture-paths.cjs) follows incoming references once, ignores type-only imports and stops at cycles. The chart uses the existing authorized edition response. Expanding a path sends no network request. The command uses only the local checkout. Neither view can establish which code ran for a particular request.

### Linked feature checks · 23 December

The first scan reached the records table from a secondary catalog page. The revised path starts at the main import form. The local command found 15 linked features. A direct source check matched the request at line 45 in the form, the import at line 6 in the route and the table at line 20 in the service. These line numbers apply to this checkout.

Both browser widths initially found duplicate paths inside closed disclosures. The chart now renders the path only after the owner opens it. The focused run passed 26 checks and strict TypeScript. The browser tests covered 390 and 1440 CSS pixels, keyboard disclosure, following a step, Back, no results and a delayed denial. Graph tests covered cycles, multiple starting files, edition isolation, type-only imports and a clean agent checkout.

All 25 compiled browser checks passed on the two local slots combined. The compiled panel test compared each displayed line against the authorized response and confirmed that no work started. Both suites reported zero skips. They used local Chrome, simulated sign-in and disposable PostgreSQL. The compiled suite built a restricted Next application. The full release and signed-in production checks are separate.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  scripts/build/source-graph.test.ts 'app/(main)/dearbuild/owner-dashboard.browser.test.ts' \
  lib/build/owner-panels-api.test.ts lib/build/owner-panels.db.test.ts
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B tests/dearbuild-review-runtime/run.py --reported-browser
```

## Keyboard navigation

A compiled browser test timed out opening the Uploads API after Watched channels. A separate test at 390 and 1440 CSS pixels reproduced a focus problem. The previous navigation could move focus to its heading after the user entered the search field.

The [blue release](architecture-release.md#keyboard-focus-and-closed-library-checks) focuses the heading as soon as the new path appears. A new search keeps keyboard focus, even before the next screen repaint. The [dashboard checks](../../app/%28main%29/dearbuild/owner-dashboard.browser.test.ts) exercise both cases. This correction follows the green release at `474cb9ad6`. All 25 compiled browser checks passed on both test slots combined at `61a5271a7`. After a test-only button type correction at `5841d4f96`, all nine dashboard checks and focused strict TypeScript passed without skips.

## Example from Studio

```mermaid
flowchart LR
  F["Import video"] -->|entry| A["Library import form"]
  A -->|POST| B["/api/studio/library/import"]
  B -->|imports| C["lib/studio/library-import.ts"]
  C -->|SQL| D[("studio.studio_records")]
  L["Studio Library"] -->|entry| P["Library screen"]
  P -->|imports| S["lib/studio/library.ts"]
  S -->|SQL| D
```

The two paths meet at the records table. To check a schema change, inspect both readers and writers. The chart shows possible dependencies. It cannot certify which branch runs for a given request.

## Agent workflow

Use the scanner in the trusted checkout you want to inspect. The command reads that checkout's files, including uncommitted changes.

A new T3 worktree can lack installed packages. When Node cannot find TypeScript, the command looks up the registered `release/studio-go-live` checkout in the same repository. Both lockfiles must specify the same TypeScript version and integrity value. The installed package must report that version. This is a dependency compatibility check. It requires a trusted release checkout. The command does not install dependencies, create links or change Git state. The server build uses its own dependencies.

```sh
node scripts/build/source-graph.cjs --list
node scripts/build/source-graph.cjs studio-source-import
node scripts/build/source-graph.cjs 'app/api/studio/library/import/route.ts'
node scripts/build/source-graph.cjs 'studio/studio_records'
node scripts/build/source-graph.cjs --json
```

The feature query returns each starting file, its outgoing links, direct consumers, reachable API and data nodes, and related catalog features. The full graph uses tuples of target path, link type and one-based source line. A reverse lookup uses the consumer path instead. Type-only imports remain visible. Transitive impact excludes type-only imports. The graph walk handles cycles.

Compare the digest with the dashboard scan before assuming a local checkout matches a release. The digest covers scanned sources, the schema, feature catalog and generated links. It does not certify publication. Inspect source and tests before changing a shared service. Treat file paths as data. Avoid executing repository commands from untrusted changes.

## What the planner receives

The deployed relay at the time of the chart release gives task planners the general source map command. New tasks use a separate checkout from `origin/release/studio-go-live`. **Ask only** uses a pinned checkout. That checkout can predate the chart.

The release at `2da871a37` adds one short path from the web build to the planning prompt. The owner must first select a confirmed feature. The server checks the owner, current product revision, edition and guidance before it releases the prompt. The chart and the prompt use the same path selection. Each link gives the line number in the previous file. The lookup command uses the stable catalog ID, so a rename keeps the same target.

For **Import video**, the planner can check the local sources with `node scripts/build/source-graph.cjs pilot-20261220-studio-source-import`. Check the files before relying on the example. The web build can differ from the task checkout. Use the actual checkout for the plan.

An unconfirmed suggestion, missing scan, unknown feature or mismatched edition supplies no path. The server omits the path if it would exceed the prompt limit. It preserves the owner’s question and existing evidence. The extra path stays out of the poll response, **Ask only**, implementation and verification requests. It grants no permission to edit or execute work.

The [rename test](../../app/%28main%29/dearbuild/owner-product-revision.browser.test.ts) reproduced the missing lookup before the fix. With the change, all 45 focused checks passed. The [selection test](../../app/%28main%29/dearbuild/owner-product-selection.browser.test.ts) verified that an ambiguous request receives the path only after the owner chooses a feature. The [compiled test](../../tests/dearbuild-built/task.smoke.ts) checked the original question, the complete Import video path and refusal of a second prompt release.

The isolated production build at `9ef507b20` passed both compiled checks. The graph digest matched the CLI and stayed out of browser chunks. Strict TypeScript passed for ten test entries and their imports after setting `NODE_ENV` in the clean checkout fixture. All three scanner checks passed again, including a lookup by permanent ID without local packages. No tests were skipped. Verification used simulated sign-in, a T3 fixture and disposable PostgreSQL. The build retained the protobufjs dependency warning. No production prompt or task ran.

## Scope and limits

The [local scanner correction](../2026-12-24-dearbuild/architecture-evidence.md) removes three test programs, follows Prisma calls through type assertions and distinguishes schema declarations from application links.

The Node server build uses a webpack loader to build the graph in memory. It scans TypeScript in app, components, lib, utils, scripts/build and the root middleware. It omits symlinks, test fixtures and typical test files. It extracts static imports, type references, literal lazy imports, requests to identifiable route handlers, common Prisma model expressions and Studio SQL references in tagged templates. Each file keeps the first line per target and link type.

Layer labels use file conventions, directives and server-only imports. A screen can render on the server. A module can serve either side. Database references are inferred from syntax. The chart selects one short path of at most five nodes. The direct link lists retain alternate paths. Dynamic routing, wrappers, some aliases, implicit Next.js relationships, queue delivery, SQL functions, external services and native clients can be absent. A missing link alone cannot prove isolation.

The existing private owner panel route checks the Estio pilot owner and session before and after each request. Responses use private no-store caching. The graph contains paths and link metadata. It excludes code snippets, credentials, query strings, comments and customer records. A missing build snapshot returns an unavailable result. The application never scans the production filesystem. The web release checks access when you open the chart and again after you return to its tab.

### Return to an open chart

The [web release](architecture-release.md#closed-tasks-and-chart-access) hides the chart when the tab goes into the background. Returning to the tab or restoring the page triggers a fresh owner check. This also works when chat is unavailable.

- The same source scan restores the search, selected path and expanded links. A new scan resets navigation and shows a notice.
- A failed read clears the chart. Select **Try again** to request it again.
- An access denial closes the private workspace. This includes late denials after a successful refresh.
- The browser retains hidden chart elements during the check. It cannot revoke data already delivered. An idle, continuously visible chart has no revocation feed.

The phone test reproduced the visible chart before the fix. After the fix, 57 dashboard, graph and panel checks passed. Another 25 compiled checks passed on local ports 3001 and 3002. Both runs had zero skips. Focused strict TypeScript passed. Chrome retained the expanded Import video path after a second authorized response. Tests used simulated page lifecycle events and sign-in with disposable PostgreSQL. Real browser cache restoration, iPhone behavior and live sign-in remain unverified.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-dashboard,owner-lookup,owner-panels}.browser.test.ts scripts/build/source-graph.test.ts lib/build/{owner-panels-api,owner-panels.db}.test.ts
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B tests/dearbuild-review-runtime/run.py --reported-browser
```

## Verification

The source scan covered 40 catalog entries and 12,432 direct links across 2,983 code and data nodes in this candidate. It flagged 91 files for incomplete resolution. These counts change with the source tree.

Focused TypeScript and 71 tests passed with no skips. Chrome followed the real Import video chain at 390 and 1440 pixels. Tests covered reverse navigation, search, empty results, edition mismatch, keyboard return and a late denial. The owner route tests used simulated authentication and disposable PostgreSQL. The browser fixture served the same scanner output over intercepted HTTP.

Run the graph tests with the existing combined runner. The isolated production rehearsal also compares the scanner digest with server and public chunks.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  scripts/build/{source-graph,chat-task-bridge}.test.ts lib/build/{owner-panels-api,owner-panels.db}.test.ts \
  'app/(main)/dearbuild/'{owner-dashboard,owner-panels,owner-lookup}.browser.test.ts
python3 -B scripts/test-dearbuild-built.py
```

## New task checkouts and signed browser verification

A fresh source archive reproduced the missing TypeScript dependency. Four of the five retained task worktrees also lacked a resolvable local compiler at inspection. The CLI test creates a disposable repository and linked task checkout. It traces the task's own files with the release compiler. It refuses a mismatched lockfile and an unrelated branch. The revised command returned the same complete graph as the original scanner with explicitly supplied dependencies. Three graph checks passed with focused TypeScript.

The [signed browser test](../../tests/dearbuild-review-runtime/signed.browser.test.ts) opens Product through the private TLS listener on both local slots. Its small Next application uses the complete staged graph as the input to the real owner route. Chrome checked the private response, matching digest, Import video path and reverse reference. No new chat turn or saved note appeared during chart browsing. The entire signed suite passed 25 checks without skips. The first run exposed an outdated assertion that counted one dashboard visit. The chart and Review now each have a separate direct visit.

This test uses simulated Clerk, fixture certificates and disposable PostgreSQL. The full build test separately checks that webpack emits the same graph as the CLI in server code only. Neither test establishes live owner access.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B tests/dearbuild-review-runtime/run.py --reported-browser
```

## Additional request links

The local scanner at `4a2f6df1a` found 120 distinct caller and handler pairs. The scan at `2da871a37` found 72. All 72 remain. The 48 additional links cover 29 calling files and 40 handlers. Both scans contained 40 catalog features and 2,983 nodes. These counts describe the checked revisions only.

In **Product → App architecture**, search for **Watched channels**. Follow the request to **monitors** and select **Used by** to return to the calling component. The component calls a shared Trends client. A link belongs to the caller that supplies the path. Other consumers of that client do not inherit all its destinations.

The same lookup works from a trusted checkout.

```sh
node scripts/build/source-graph.cjs studio-watch-channel
node scripts/build/source-graph.cjs 'app/(main)/studio/(tenant)/uploads/api/route.ts'
node scripts/build/source-graph.cjs 'app/api/admin/conversations/scheduled-messages/[id]/route.ts'
```

- Route groups do not appear in the request path. Studio handlers under an action directory show the action name in the chart.
- A complete encoded parameter can match a single route segment. An unknown value that could select a literal sibling prevents a match. Unencoded substitutions, catch-all patterns and uncertain helper calls can remain unresolved.
- The scanner recognizes a named import of a function that forwards a path argument after a fixed API prefix. It checks the function body and the argument at the call site. The request line belongs to that caller.
- The output contains source paths and line numbers. It excludes argument values and queries. Inspect the handler before assuming how a request behaves.

The [signed browser test](../../tests/dearbuild-review-runtime/signed.browser.test.ts) verified the original import, the Trends helper and the uploads route on both local slots. All 25 checks passed with simulated Clerk, TLS Caddy, stock Next.js, Chrome and disposable PostgreSQL. The [dashboard test](../../app/%28main%29/dearbuild/owner-dashboard.browser.test.ts) checked the chart at 390 and 1440 CSS pixels.

At `f08143d06`, all 72 checks passed across eleven files with zero skips. Strict TypeScript passed for those files and their imports. Both editions received the Watched channels path for an authorized selection. Work listed the three recent DearBuild builds in order. A different build ID withheld the description. These checks used private fixtures. They sent no live prompt and made no deployment.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  scripts/build/{source-graph,chat-task-bridge}.test.ts lib/build/{owner-panels-api,owner-panels.db,release-evidence,owner-chat.db}.test.ts \
  'app/(main)/dearbuild/'{owner-change-history,owner-product-selection,owner-product-revision,owner-dashboard,owner-panels}.browser.test.ts
```
