# Follow a Library comment into Product and Chats

## Owner workflow

### Find unfiled comments

Open **Saved comments**. Select **Unfiled only** to show originals that have no current feature assignment. This includes comments that never had an assignment and comments whose latest assignment was removed. Select the same button again to return to all comments. Each switch starts at the newest page.

Use **Older comments** and **Newer comments** to browse the filtered results. Open a comment to read the original and choose **Review filing**. If the filing changes in the current Workspace, select **Refresh comments** before using the list again. A change in another session can remain unseen until the next read.

The private Product memory POST accepts `unfiled-review-notes`. The lookup dashboard requires the existing history and filing grants. Each read checks the original owner and session. The database selects the latest association revision before filtering and limiting the page to 20 results. The list returns references and revision numbers only. Opening a comment uses the separate original read. The filter cannot change an assignment or start work.

The [filing journey](../../app/%28main%29/dearbuild/filing-owner-journey.browser.test.ts) checks seven filing revisions, including two removals and a lost reply. The [paging journey](../../app/%28main%29/dearbuild/saved-comments-pages.browser.test.ts) checks both directions at 390 and 1440 px. The [handler test](../../lib/build/review-history-api.db.test.ts) checks separate authors, foreign boundaries and disabled filing access. An empty list originally added an unnecessary keyboard stop. The filter now appears only when there are comments or the filter is active.

The local candidate passed 90 checks with zero skips and focused strict TypeScript. Tests used offline Chrome, simulated sign-in and disposable PostgreSQL. Live access and production query performance remain unverified. Prisma retained its existing SetNull warning.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{filing-owner-journey,saved-comments-pages,saved-comments,review-note-filing,compare-owner-journey,delivery-history,filed-comments-owner-journey,filed-comments}.browser.test.ts lib/build/{review-history-api.db,feature-comments-api,feature-comments.db,review-note-history.db}.test.ts
```

### Inspect a filed comment

Open **Saved comments**. Select the original and choose **Review filing**. A current feature can show two groups.

- **Check guidance and requests** shows the approved decisions and related requests. For Import video, expand **Compare rule and result** when a current signed observation matches the exact decision and its original feedback. Use **Check again** after a release. The evidence describes one dated check.
- **Check work and releases** shows open Ask AI tasks and recent changes for the same Estio feature. Select a task to continue in Chats. Expand a change to inspect its reason, implementation and checks. Use **Refresh work and releases** to refresh both lists.

Only an explicit feature link connects an Ask AI task to these lists. Another request can concern the same feature. **Check delivery** still reports the separate delivery history of the original comment. Opening the work view sends no comment text, goal, event ID or filing draft to Ask AI.

A pending release request keeps the feature busy for new Library planning. A different deployment cannot clear that hold. The [planning check](../../lib/build/routing-plan.ts) requires accepted publication evidence for the requested commit. Earlier publication remains part of history after rollback. The current release can exclude that commit.

The [work view](../../app/%28main%29/dearbuild/filed-feature-work.tsx) rechecks the filing after each page and before navigation. A correction can invalidate the results. Use **Refresh filing** to see the new selection. A late access denial closes the private workspace. Idle results remain snapshots. The owner can return to Product from linked chats. Drafts remain in memory in this tab while moving between these views.

## Connect an existing pilot feature

The catalog import confirms product identities. Filing also requires a current, confirmed relationship to the Studio Library page. A deployed file or a matching label alone cannot confirm that relationship.

1. Open **Settings** for Estio or all editions.
2. Select **Review Library links**. Check the inventory revision and the feature purpose.
3. Choose **Link Import video** only if it describes this page.
4. Select **Confirm link to Import video**. Reopen the list if the reply is lost. A linked item needs no second submission.
5. Review each earlier link again if a new inventory scan changes the page revision. Stale links can keep filing unavailable until that review finishes.

The pilot supports the original shared **Studio Library**, **Import video** and **Library search** catalog entries. Each confirmation affects one shared page relationship. It does not create a feature, change an existing comment or decision, or grant access to Substo. The page link is the owner's description. It cannot verify behavior.

## Access and recovery

The [setup handler](../../app/api/build/pilot-setup/route.ts) requires the existing lookup, setup, history and filing gates, the configured filing key and the production Review environment. The additional switch `DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED=1` defaults off. No live switch changed. The handler requires one eligible pilot owner. It checks the account and session before and after each operation.

The [link service](../../lib/build/pilot/library-links.ts) requires a scanned Library page and exact original catalog metadata. Confirmation checks the reviewed inventory, existing links and membership version under the Build ledger lock. Concurrent changes require a fresh review. The reader validates the resulting link before commit. Renewal can replace the evidence on an earlier link from this workflow only. Invalid or unrecognized stale evidence needs operator inspection. The owner cannot remove a mistaken link from this view.

Disable the switch to stop confirmations. Existing links remain in BuildEdge. No migration or new grant is required. Review a mistaken confirmation separately before changing stored records. The feature work reader uses existing chat and filing permissions independently of the link setup switch.

## Local acceptance · 22 December 2026

- At `2bab864b7` the [routing test](../../app/%28main%29/dearbuild/owner-task-filing.browser.test.ts) reproduced a second plan after a handoff without publication. The corrected planner refused the offer and a previous submission. An unrelated release kept the task open. An accepted release containing its commit cleared the hold.
- At `f752a0e50` all 130 tests in 21 files passed. The phone journey opened a release in Chats, returned to the correct Product and preserved two drafts. A correction in another session prevented navigation. A late denial after closing the work panel cleared the private workspace.
- At `fd13caa0d` all 181 tests in 26 files passed. The [link journey](../../app/%28main%29/dearbuild/owner-library-links.browser.test.ts) checked the original authority, lost receipt recovery, a change to the publication and the rule comparison. A second page scan invalidated the earlier link. Concurrent renewal requests produced one update. A stale link from a different workflow stayed untouched.
- The [full catalog journey](../../app/%28main%29/dearbuild/pilot-setup.browser.test.ts) verified both links after import. A replaced membership invalidated the earlier review. Import video and Library search retained their product identities. All 40 original product rows and the decision events remained unchanged. The final rerun of both browser files passed three tests.

These runs overlap. No test was skipped. Strict TypeScript passed for 290 changed files and their imports, excluding the root instrumentation entry. Tests used offline Chrome, private PostgreSQL and simulated sign-in, release and relay evidence. No live task ran.

## Stopped and expired requests

The [filing journey](../../app/%28main%29/dearbuild/owner-task-filing.browser.test.ts) reproduced two failures. After a confirmed stop the planner returned an incomplete check. After a first request expired the Product list still showed open work.

At `8c8e3ea81`, a confirmed stop or an unclaimed first request past its deadline allowed a new planning preview. A pending stop and a mismatched reply kept the hold. A separate transaction claimed an earlier request during submission. The planner waited and refused the stale submission, even with different wording. The expired request remained in Chats.

All 138 checks in 29 files passed with zero skips. Strict TypeScript passed for 292 changed files and their imports, excluding the root instrumentation entry. Tests used offline Chrome, disposable PostgreSQL and simulated authorization and Mac responses. No live task ran.
