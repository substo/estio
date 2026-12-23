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

### Find saved ideas in Product

Select **Estio** in **Product**. Open a confirmed Studio feature. Under **Ideas**, choose **Saved ideas**. Open an idea to read the original comment and goal. Press Escape to return to the button. **Filed comments** still includes every classification.

The action requires owner history access. Opening Product does not fetch private ideas. The list retrieves only references, with up to 20 per page. **Older ideas** and **Newer ideas** use the original observation order. The server checks each comment's latest filing before it limits the page. A correction, move or removal can change the list. Refresh to see later changes.

The private Product memory request uses `feature-ideas`, the exact feature ID, revision, Estio edition and a page boundary. Use `after: null` for the first page. Cursors cannot cross between ideas and the full list. The browser checks the selected filing before and after reading the original. If the filing changes, select again from the refreshed list. A denial closes the private view.

Ideas stay separate from Build job proposals. Reading one creates no task, sends no prompt and changes no decision.

The [owner journey](../../app/%28main%29/dearbuild/owner-ideas.browser.test.ts) verified the original, keyboard return and unchanged data at 390 and 1440 pixels. The phone test also changed an idea to a request between listing and opening. It verified that the browser withheld the original, hid the action in Substo and closed the workspace after access loss. The [database cases](../../lib/build/feature-comments.db.test.ts) covered three pages, cross-list cursor rejection, corrections and removal.

On 23 December, 18 focused checks passed on the candidate. A temporary copy with the separate Home shortcut from `a2b2652f4` passed 128 overlapping checks and focused strict TypeScript. Both runs used offline Chrome, simulated sign-in and disposable PostgreSQL. Neither run skipped any tests. Live owner access remains untested for this action.

### Find the plan started from a filing

Open **Saved comments**. Select the original request, then **Review filing → Check work and releases → Find latest plan from this filing**. The shortcut opens the most recent task submitted from this revision of the request. The list below still shows related work for the whole feature. **Check delivery** reports discussion delivery separately.

The shortcut requires the existing owner, task, filing and routing capabilities. A missing link can mean the task predates this change. A correction starts a different filing revision, even if the owner later selects the original feature again. An old task remains in Chats under its own permissions.

Only the separate **Create plan** action can establish a link. The server verifies the one-use offer and the current request. It inserts the link and the new first turn in one transaction. Failure rolls back both inserts. Replaying a turn cannot connect an existing task to a comment. The [migration](../../prisma/migrations/20261223010000_dearbuild_review_plan_link/migration.sql) adds an immutable relation and an index. It does not infer previous links from the feature, question or date.

The private filing handler checks the latest revision, author, session and feature. The chat reader checks the ownership and account versions and the chat policy. A mismatch withholds the link. The browser checks the first turn and refreshes the filing before opening Chats. Neither the relay prompt nor the chat read needs the event ID. The owner writes the planning request separately. Opening the link cannot resume a stopped task or authorize a send.

Apply the migration before using the new writer. Keep the table during an application rollback. Older writers cannot record links. After a restore, check owner access again. Recovered queued or sending turns stay uncertain.

The [owner journey](../../app/%28main%29/dearbuild/owner-task-filing.browser.test.ts) verified the exact task from a fresh 390 px browser after a lost response. It covered a competing plan, an unavailable link table, a completed unrelated task, a filing correction and revoked membership. There was no additional send. The 18 focused files passed 97 checks with zero skips. Strict TypeScript passed for the eight changed TypeScript files and their imports.

The [migration rehearsal](../../scripts/test-dearbuild-project-migration.cjs) passed on empty, populated, repeated and restored databases. The recovery test rejected a missing link table entry. A complete restore preserved the link and the Review options without restarting the task. Four backup tests passed. Prisma retained the existing SetNull warning. The checks used disposable PostgreSQL 17.10, offline Chrome and simulated sign-in and relay responses.

## Connect an existing pilot feature

The catalog import confirms product identities. Filing also requires a current, confirmed relationship to the Studio Library page. A deployed file or a matching label alone cannot confirm that relationship.

1. Open **Settings** for Estio or all editions.
2. Select **Review Library links**. Check the inventory revision and the feature purpose.
3. Choose **Link Import video** only if it describes this page.
4. Select **Confirm link to Import video**. Reopen the list if the reply is lost. A linked item needs no second submission.
5. Review each earlier link again if a new inventory scan changes the page revision. Stale links can keep filing unavailable until that review finishes.

The pilot supports the original shared **Studio Library**, **Import video** and **Library search** catalog entries. Each confirmation affects one shared page relationship. It does not create a feature, change an existing comment or decision, or grant access to Substo. The page link is the owner's description. It cannot verify behavior.

## Correct a Library feature link

The local candidate lets the owner remove a mistaken link from the shared Studio Library page. This affects both editions. To correct one comment instead, use **Saved comments → Review filing**.

1. Open **Settings → Review Library links** in Estio or All editions.
2. Check the feature name, purpose and page revision. Choose **Remove link to Import video** for that feature.
3. Check the effect on new filing choices. Select **Confirm removal**. Cancel or press Escape to keep the link.
4. If the reply is lost, reopen **Review Library links**. Check the last removal date and current link status before making another change.

Only links created here have a removal action. An earlier link that still needs review can also be removed. Removing a link leaves the feature, original comments, decisions and filing history intact. It does not reassign any original or start work. Linking the same feature again creates a fresh link. Review old filings against the current link before relying on them.

## Check a filing after a Library change

1. Open **Saved comments**. Select the original and choose **Review filing**. Use **Refresh filing** if the panel is already open.
2. Read the saved request and check the current choices. If the inventory is incomplete, check the page links in Settings first.
3. If the same feature and revision are available, select **Use previous details** to copy the saved choice, classification, reason and intended result. The button appears only with an empty form. It cannot replace a draft.
4. Check the feature purpose and your wording. Select **Confirm filing** to add one revision. To leave the previous filing intact, go back without confirming.

Removing the last link leaves the original and its history available. The owner can leave the filing in place or remove the assignment. A replacement link needs a new review even if the feature name and revision are identical. A confirmation does not transfer a prior plan, start a task or approve a decision.

The [owner reader](../../lib/build/review-note-association.ts) accepts `compare: true` only for review. It checks the complete saved comparison in the same snapshot used for new choices. This includes the inventory revision and the individual links. Earlier requests keep their response format. The browser withholds the filing shortcuts if the comparison is missing, stale or unavailable. It checks again before displaying results. The screen does not poll while idle.

The [phone test](../../app/%28main%29/dearbuild/owner-library-links.browser.test.ts) reproduced a stale guidance shortcut on `99dbd75a5`. The updated test kept an unsent draft and restored keyboard focus. Reusing the details made no request. Confirmation added one revision and preserved the original. Another link replacement during a delayed read withheld guidance even though the feature, revision and link description stayed the same.

All 219 tests in 30 files passed with zero skips. Strict TypeScript passed for 162 inputs and their imports, including the Locate fixture declaration. The run used offline Chrome, disposable PostgreSQL and simulated sign-in. No production check or new migration ran for this change.

## Access and recovery

The [setup handler](../../app/api/build/pilot-setup/route.ts) requires the existing lookup, setup, history and filing gates, the configured filing key and the production Review environment. The additional switch `DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED=1` defaults off. No live switch changed. The handler requires one eligible pilot owner. It checks the account and session before and after each operation.

The [link service](../../lib/build/pilot/library-links.ts) requires a scanned Library page and exact original catalog metadata. Confirmation checks the reviewed inventory, existing links and membership version under the Build ledger lock. Concurrent changes require a fresh review. The reader validates the resulting link before commit. Renewal can replace the evidence on an earlier link from this workflow only. Invalid or unrecognized stale evidence needs operator inspection.

Apply the [removal migration](../../prisma/migrations/20261223030000_dearbuild_library_link_removal/migration.sql) before enabling this version. Verify SELECT and INSERT on `BuildLibraryLinkRemoval` and the existing BuildEdge permissions, including DELETE. The migration grants no new access. The handler deletes only the reviewed edge and saves its previous evidence, owner and date in one transaction. Each removal advances the link identifier on the next confirmation. A prior removal request cannot apply to the replacement link.

Disable the switch before rolling back to a writer that cannot check this history. Keep both tables. An older writer can reuse an earlier link identifier. Do not reconnect it after removals. Check the current page and filing choices after restoring a backup. The [restore check](../../scripts/postgres/dearbuild-restore.sh) requires both the Atlas observation data and Library removal data when their migrations have run. The feature work reader uses existing chat and filing permissions independently of the link setup switch.

## Correction checks · 23 December 2026

The [phone and desktop test](../../app/%28main%29/dearbuild/owner-library-links.browser.test.ts) reproduced the missing action on `30796923a`. It checked Escape and focus, session expiry, role changes, a failed history insert, a lost removal reply and two removal cycles. Re-linking invalidated a previously offered filing choice. Other links stayed outside the removal permission. The [catalog test](../../app/%28main%29/dearbuild/pilot-setup.browser.test.ts) submitted two simultaneous requests against a stale page link. Exactly one succeeded. The other link and the 40 catalog records stayed intact.

All 117 focused checks passed with zero skips. Strict TypeScript passed for 143 changed files and their imports. The [migration rehearsal](../../scripts/test-dearbuild-project-migration.cjs) covered empty, populated, repeated and restored databases. It checked forced rollback, older clients and a private restore with both histories. Removing either table from the archive list blocked recovery. The tests used offline Chrome, simulated sign-in and disposable PostgreSQL 17.10. Prisma retained the existing SetNull warning. Live permissions and deployment remain unverified.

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
