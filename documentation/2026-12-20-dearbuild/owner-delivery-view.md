# Check delivery for a saved Library comment

Open **Saved comments** and select the original comment. Choose **Check delivery**. The check reads one saved event through the private Product memory session. The original comment and goal stay visible. The check is available when filing is disabled. [Delivery view](../../app/(main)/dearbuild/review-note-delivery.tsx)

The result shows the current assignment at the time of the check. It distinguishes an untouched comment from an explicit removal. A separate result explains a possible send, a rejection, a confirmation or unknown evidence. An earlier receipt stays with its original classification. The panel offers no destination link or delivery action. [Status contract](routing-owner-status.md)

**Compare features** is a separate read. The check shows a feature name only when a complete authorized comparison contains the exact feature ID and revision. The routing result must also confirm that the comparison matches the filing. The panel shows the saved reference and asks for review when the comparison is stale or unknown. [Feature view](../../app/(main)/dearbuild/review-note-features-view.tsx)

Opening the filing review clears any delivery result and marks the open disclosure for refresh. Returning from filing keeps draft prose and the exact uncertain command available. Wait for a filing response that is still in progress before checking delivery. The session keeps the highest validated classification revision per event, including a late filing receipt. A refresh, closure or note change discards obsolete responses. The access boundary still handles late denials. [Filing session](../../app/(main)/dearbuild/use-comment-filing.ts)

## Local checks

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>` with the guarded private archive. Use the current Prisma schema only. Validate and generate it from private package copies. Add `--disable-gpu` to Chrome in the archive. Block external fetches and use disposable PostgreSQL on private Unix sockets. [Scratch setup](../2026-12-19-dearbuild/combined-checks.md)

Run focused strict TypeScript with no emit or incremental output. Include the Workspace, middleware, fixture and these suites.

```zsh
suites=(
  'app/(main)/dearbuild/'{filing-owner-journey,review-note-filing,review-note-features-view,saved-comments,compare-owner-journey,product-overview}.browser.test.ts
  lib/build/{routing-owner-status-api,routing-owner-status.db,review-note-association-api,review-note-association-api.db,review-note-features-api,review-note-features-api.db,review-history-api.db}.test.ts
)
node -e 'require("node:fs").writeFileSync("focused.json", JSON.stringify({
  extends: "./tsconfig.json",
  include: ["middleware.ts", "app/(main)/dearbuild/workspace.tsx",
    "app/(main)/dearbuild/offline-owner.test.fixture.ts", ...process.argv.slice(1)],
  compilerOptions: { strict: true, noEmit: true, incremental: false }
}))' "${suites[@]}"
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 "${suites[@]}"
```

The intercepted Chrome checks cover 1440 × 844 and 390 × 844, keyboard disclosure and focus return. They cover disabled filing, delayed replies, note changes, conflicts, strict response checks, revocation and an earlier confirmation after removal. The real handlers serve the status of an actual removal in the fixture after the filing key is cleared. Revoking the synthetic owner then clears the Workspace. [Browser checks](../../app/(main)/dearbuild/review-note-filing.browser.test.ts), [handler journey](../../app/(main)/dearbuild/filing-owner-journey.browser.test.ts)

All 93 tests passed with zero skips on code tree `21a5460da85534b253f61f68d2613e6297f5b197`. Strict focused TypeScript and Git whitespace checks passed. Only this evidence file changed after the run. The temporary source archive and client were removed.

The checks used Node 26.6.0, Chrome 159.0.8154.108, PostgreSQL 17.10, Prisma Client 6.19.2 and TypeScript 5.9.3. Prisma validation reported the existing `SetNull` warning on a required field. The checks use synthetic data and simulated Clerk and Next request context. They exclude live sign-in, full Next HTTP dispatch, production proxies, physical touch, screen readers and release verification.
