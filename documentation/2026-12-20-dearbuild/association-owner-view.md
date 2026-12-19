# DearBuild 3.5c4 — Review the filing of a saved comment

Local work on `t3/saved-comment-owner-association` started at reviewed base `074eecc3259be2ea94e340591da01e43c8dbe686`.

## Owner flow

1. Open **Saved comments** in the Workspace. Select a Studio Library comment. Check the original words, goal and capture details.
2. Use **Compare features** and **View Product overview** for independent reads. Neither action selects a feature or opens filing.
3. Choose **Review filing**. Check the current filing and the latest names, purposes, editions and Product revisions. A missing assignment at the first review differs from an explicit removal.
4. Choose one feature and select **Idea**, **Request** or **Undecided**. Optionally enter a reason and intended result. Check the summary, then choose **Confirm filing**. Repeat with a fresh review to correct the choice.
5. To remove an assignment, select **Remove assignment**. Choose the classification and use **Confirm removal**. The original and all earlier changes remain available.
6. Use **View correction history** and **Older changes** to read up to 20 changes at a time. A historical name appears only for an exact feature and revision match. Otherwise, check the saved reference and revision.

The [Form controls](../../app/(main)/dearbuild/review-note-filing.tsx) stay inside the existing dialog. Saving records a classification and feature choice. It starts no work and grants no approval.

## Recovery

The [filing session](../../app/(main)/dearbuild/use-comment-filing.ts) uses the [Workspace access boundary](../../app/(main)/dearbuild/access-boundary.tsx) and [3.5c3 contract](association-owner-api.md). It keeps draft text, the highest known revision and any unresolved command in memory per comment. Closing the dialog discards the displayed choices. Reloading the Workspace clears local recovery data.

- After an uncertain submission, **Retry same change** sends the exact original command. A retry can save the change if the first attempt failed. No automatic retry occurs.
- Each valid receipt triggers a new read. A receipt can acknowledge an earlier change. Only a fresh review supplies the current assignment. A failed check leaves the current filing unknown.
- A conflict or invalid entry requires a refresh and a fresh selection. Draft prose survives. A mismatched history page clears the displayed history and triggers a new review.
- A missing result clears the comment selection. A confirmed filing outage disables filing and history for the session. Comparison stays available.
- A 401 or 403 clears the private Workspace even after the owner leaves the comment. After authorized re-entry, check the current filing and history before making another change.

## Offline evidence

The [owner journey](../../app/(main)/dearbuild/filing-owner-journey.browser.test.ts) uses the [request bridge](../../app/(main)/dearbuild/offline-owner.test.fixture.ts), real middleware and handlers, simulated Clerk and Next request context, and disposable PostgreSQL on a private Unix socket. It starts with a persisted synthetic comment. The test process creates a temporary key in memory.

- A feature rename rejected the first submission. The owner selected the new revision and filed an idea. The browser lost receipt 1.
- The owner corrected the assignment and removed it through the handler. The browser retried the same bytes and recovered receipt 1. The fresh review still showed removal at change 3.
- The browser filed, corrected and removed again. History showed all six changes. The original note, Product data, guidance, tickets, control, jobs, discussions and membership matched the snapshot after the rename. Revocation then cleared the Workspace.

The [intercepted browser checks](../../app/(main)/dearbuild/review-note-filing.browser.test.ts) cover 390 × 844 and 1440 × 844, keyboard selection, focus return, Escape, long drafts, overflow, disabled filing, missing notes and private state. They exercise strict rejection, uncertain replies, stale revisions, delayed responses, two history pages, a mixed page and late denials. The [comparison journey](compare-owner-journey.md) still checks the read-only request sequence and unsent Product drafts.

## Reproduce

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>` with the [guarded private archive setup](../2026-12-19-dearbuild/combined-checks.md). Archive the staged tree from `git write-tree` or the committed candidate. Use the canonical dependencies as the copy source if the task checkout has no dependency link. Copy both Prisma packages privately and exclude shared generated clients and caches. Keep the dummy URLs, path checks and cleanup trap. Generate only the current schema inside the Python guard. Reject an output override. Omit the legacy steps.

Add `--disable-gpu` to Chrome's launch arguments in the scratch copy. Run these commands there.

```zsh
set -e -o pipefail
suites=(
  'app/(main)/dearbuild/'{filing-owner-journey,review-note-filing,review-note-features-view,saved-comments,compare-owner-journey,product-overview}.browser.test.ts
  lib/build/review-note-association-api{,.db}.test.ts
  lib/build/review-note-features-api{,.db}.test.ts
)
node -e 'const fs=require("node:fs");fs.writeFileSync("focused.json", JSON.stringify({
  extends:"./tsconfig.json",include:["middleware.ts","app/(main)/dearbuild/workspace.tsx",
    "app/(main)/dearbuild/offline-owner.test.fixture.ts",...process.argv.slice(1)],
  compilerOptions:{strict:true,noEmit:true,incremental:false}}))' "${suites[@]}"
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap "${suites[@]}" | tee result.log
grep -q '^# skipped 0$' result.log
```

## Result and limits

All 63 focused tests passed with zero skips on staged tree `300b0eb2da543f8c0af08aeeb1a53efb30bd4f98`. Strict targeted TypeScript and `git diff --cached --check` passed. Only this evidence file changed afterward. The exit trap removed the temporary source archive and generated client.

The checks use synthetic data, Node 26.6.0, Chrome 159.0.8154.108, PostgreSQL 17.10, Prisma Client 6.19.2 and TypeScript 5.9.3. They exclude live sign-in, Next HTTP dispatch, proxies, real capture, physical touch, screen readers and release verification. No shared database, agent, provider, work dispatch, full build, push or deployment was involved.

## Local integration with delivery status

The owner controls entered the local candidate at `b3b2db8e` from `e8451870`. The [conditional handoff test](routing-conditional-handoff.md) followed at `d0bba04d` from `a19d2b0a`. The two tests cover different kinds of lost replies.

| Lost reply | What the owner can verify | What stays unchanged |
| --- | --- | --- |
| The first filing succeeded but its reply never reached the browser. | An explicit retry returns receipt 1. The fresh review shows the later removal at revision 3. | The correction history has no duplicate. The original comment and goal remain intact. |
| A simulated destination accepted a request but its reply never reached the consumer. | The status stays uncertain until the original attempt receives verified evidence. A subsequent correction remains current. | The earlier confirmation stays with revision 1. The simulated destination accepts the request once. |

For the first case, a temporary extension to the [owner journey](../../app/(main)/dearbuild/filing-owner-journey.browser.test.ts) called the real Product memory handler with `read-review-note-routing` and the same event ID. The test read the record immediately before retry, after the fresh review and after the final removal. Revisions 3, 3 and 6 all showed an unfiled, undecided comment. Delivery remained unknown with no local attempt evidence. The test did not infer delivery from a filing receipt.

For the second case, the [offline transport](../../lib/build/routing-conditional-handoff.db.test.ts) used synthetic permission and destination evidence. It reconnected to the database within one test process. A real restart and the actual harness still need independent verification. Neither test started a job.

The combined browser and database run at `b3b2db8e` passed **229 tests with zero skips**. Focused strict TypeScript passed. Use the reproduction steps above with the [pre-association and pre-inbox clients](association-next-route.md#combined-verification). Add the access denial and Library owner browser suites, all routing suites at that revision, and the history, association and Product memory database tests. The three delivery reads were temporary assertions inside the same journey. Each private Prisma schema retained the existing `SetNull` warning.

At `d0bba04d`, the conditional handoff and subject discussion database suites passed **27 tests with zero skips**. Focused strict TypeScript and Git whitespace checks passed. Both clean, unpublished task checkouts remain registered for integration. Neither had application build output.
