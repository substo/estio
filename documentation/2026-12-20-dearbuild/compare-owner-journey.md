# Saved comments owner acceptance

The [browser test](../../app/(main)/dearbuild/compare-owner-journey.browser.test.ts) opens a persisted Studio Library comment through the real DearBuild Workspace. It uses headless Chrome at 390 × 844. The [request bridge](../../app/(main)/dearbuild/offline-owner.test.fixture.ts) passes the original request body through middleware and the actual owner handlers. It returns the handler status and JSON to the browser. The bridge simulates Clerk and Next request context. PostgreSQL uses a disposable cluster on a private Unix socket.

## Journey

1. Scan a synthetic Library page. Create **Import video** and confirm **Search saved sources** as a distinct purpose through the Product identity handler. Record accepted Estio guidance for Import video. Seed a persisted comment with its exact text, goal and historic capture details. [Data setup](../../app/(main)/dearbuild/compare-owner-journey.test.fixture.ts)
2. Leave unsent feedback and a reason in the Product form. Open **Saved comments** and select the original. Check that the browser requests only the comment list and detail.
3. Choose **Compare features**. Check both confirmed purposes and the full original text. Check that the browser makes no automatic choice or overview request.
4. Inspect **Import video**. Verify the exact permanent ID, Estio scope of the read, shared feature scope and current revision. Check the accepted guidance and its citations. The view reports the release as unknown. Return to the original and check that focus returns to the feature button.
5. Rename the feature through the owner identity handler. The stale revision 1 request returns 409. Return to the comment and check that the old choices disappear. Compare again and inspect revision 2. Close the dialog with Escape and check that both unsent fields kept their exact contents.
6. Reopen the persisted comment. Revoke the pilot OWNER membership. The next comparison returns 403 and DearBuild removes the private Workspace from the page. Check that the browser stops polling.

The test checks the complete browser request sequence. It compares database rows before and after the reads, with fresh snapshots after the intentional rename and revocation. The compared rows include original notes, associations, Product records and links, memory, Review tickets, control, jobs, conversations and membership.

## Reproduce

Run `python3 scripts/local-heavy-work.py status` from the checkout root. Run the [guarded source archive recipe](../2026-12-19-dearbuild/combined-checks.md) under `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>`. Use the committed test candidate as the archive source. Generate only `prisma/schema.prisma` in the checked Python block. Use the existing canonical dependencies as the copy and link source if the checkout has no dependency link. Copy `prisma` and `@prisma` into scratch and exclude the shared `.prisma` and `.cache` directories. Skip the legacy schema, export and migration rehearsal.

Run these checks in the private source copy with the recipe's test environment. Use the local Chrome and PostgreSQL 17 tools.

```zsh
set -e -o pipefail
suites=(
  'app/(main)/dearbuild/compare-owner-journey.browser.test.ts'
  'app/(main)/dearbuild/library-owner.browser.test.ts'
  'app/(main)/dearbuild/review-note-features-view.browser.test.ts'
  'app/(main)/dearbuild/saved-comments.browser.test.ts'
  lib/build/review-note-features-api{,.db}.test.ts
)
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap "${suites[@]}" | tee result.log
grep -q '^# skipped 0$' result.log
node -e 'const fs = require("node:fs"); fs.writeFileSync("focused.json", JSON.stringify({
  extends: "./tsconfig.json", include: ["middleware.ts", ...process.argv.slice(1)],
  compilerOptions: { strict: true, noEmit: true, incremental: false }
}));' "${suites[@]}"
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

Run `git diff --cached --check` before committing a staged candidate. For a committed candidate, run `git show --format= --check HEAD`.

## Result

All 37 focused tests passed with zero skips on tree `cb575674f36d356dc69ff5dea663418223e6a9c7` before this evidence entry. Strict targeted TypeScript 5.9.3 and Git whitespace checks passed. The run used Node 26.6.0, Chrome 159.0.8154.108, PostgreSQL 17.10 and Prisma Client 6.19.2 generated in private scratch.

## Limits

The fixture starts from a persisted note. It covers the browser view, middleware match and handler execution in process. Live Clerk sign-in, Next.js HTTP dispatch, the proxy, real capture, physical touch, screen readers and release status remain unverified. The run uses synthetic data and local services.
