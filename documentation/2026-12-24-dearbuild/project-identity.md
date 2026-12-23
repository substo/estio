# Choose the right project and feature

Independent project console · 24 December 2026 · Plan items 5.1 and 5.4

## Open a decision

1. Open **All projects**. If project names repeat, check the second line. Owners see the repository. Reviewers see the audience and a project reference. The list uses the full project ID if short references collide.
2. Select the project. Check the repository or short project reference under the heading.
3. Search for the feature by name, purpose or route. If two features have the same name and purpose, check the page on the link. **No page** identifies a feature without a page. Filtering the list retains these labels.
4. Open the link. Check the feature revision, page and decision source before editing or sharing.

The [project list](../../scripts/build/projects/connector.ts) uses the current membership to select the additional text. Repository names remain restricted to owners in these labels. The [console](../../app/%28main%29/dearbuild/project-console.tsx) uses the original project and feature IDs for navigation. The short reference cannot grant access. Page change warnings include the missing page in each link.

## Local verification

At `21667bdc4`, the [identity test](../../scripts/build/projects/identity.browser.test.ts) showed two identical project buttons for both roles. The test stopped at that first failure. The feature links also omitted the page when the name and purpose matched.

The corrected console distinguished two projects named Shop. Each had three Search features with the same purpose. The routes were `/catalog`, `/offers` and no page. The phone owner and desktop reviewer opened each decision by keyboard. The test checked all six stable links per role, route filtering, a long repository name and horizontal fit. Revoking one membership closed the reviewer window. The next list contained only the permitted project. All six decision records stayed unchanged.

All 36 checks across 13 files passed without skips. Focused strict TypeScript passed. The [installed Codex client check](../../scripts/build/projects/codex.acceptance.ts) used version 0.177.3, a temporary profile, disposable PostgreSQL and a local model simulator. The test checked the actual prompt payload, withheld a stale rule, withheld a reply after revocation and reopened question receipts. No live model or account participated.

Run the project and source tests with the repository dependencies on macOS. Run the separate [Codex check](../2026-12-21-dearbuild/project-service.md#connect-a-coding-tool) with the installed client.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  scripts/build/projects/*.test.ts scripts/build/source-graph.test.ts
NODE_ENV=test DEARBUILD_TEST_CODEX_BIN="$(command -v codex)" \
  DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 node --import tsx --test scripts/build/projects/codex.acceptance.ts
```

## Route comparison

The [page scanner](../../scripts/build/projects/project-pages.ts) matched all 160 regular page paths in the canonical Next.js build of `2847a4959`. The comparison used the tracked file names from that release and from `21667bdc4`. Both sets matched. The app manifest also contained Next.js's internal missing-page entry and two Contact modal variants. Both modals have ordinary view and edit routes. Each ordinary route appeared once. No repository was enrolled for this comparison.

The console runs separately from the Estio web application. These tests used local accounts and sample repositories. They do not establish live onboarding, real directory access or the status of an external device.
