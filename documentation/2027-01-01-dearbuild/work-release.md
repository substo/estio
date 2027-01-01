# Release controls in Work · 1 January 2027

[Queue procedure](../release-queue.md) · [Task settlement](../2026-12-23-dearbuild/thread-settlement.md) · [Earlier queue checks](deployment-queue.md)

## Owner workflow

Open the task in **Work**. For a DearBuild task, review the plan, approve work, inspect verification,
push and request deployment in the same detail view. **Finish after push** keeps a branch without deploying.
A task enrolled for automatic settlement retains that setting.

For independent T3 work, use a completed, registered thread with a clean, tested and pushed branch.
Select **Review deployment**. Read the branch and exact revision. Check the conversation for test evidence.
Select **Deploy**, confirm and select **Approve and queue**. Check progress in **Work → Deployments**.
After acceptance, open the independent thread and select **Finish & settle**. Choose **Settle only** to skip extra analysis.
The dashboard does not commit or push arbitrary T3 checkouts.

## Safeguards

The existing owner endpoint and authenticated Mac relay carry a versioned operation.
Only a supported relay can claim the request. The server verifies current access, the saved conversation
and one-time confirmation. The Mac verifies the latest T3 run, family, checkout registration and Git state.
A changed remote head or release base requires another review. The keeper verifies the database approval
and release scope independently. One queue covers both editions.

A lost receipt requires a read. A blocked or reconciled failed deployment requires fresh approval to retry.
A failed deployment can follow a successful merge. In that case the keeper must check the existing merge
and the actual release before any further operation. Only full revisions authorize a release.
The Mac checks the full queue before settlement, including jobs outside the twelve visible results.

## Verification scope

- The 390 px independent Work test used disposable PostgreSQL, the owner and relay routes,
  a simulated T3 project and a simulated queue response. It checked one approval, rejected a repeat,
  blocked early settlement, then recorded settlement only after a separate confirmation.
- The native Work tests covered a lost push reply, changed edition, drafts, competing approval, branch closure,
  publication and rollback. The retry fixture checked withdrawal, expiry and failure after merge.
- The private SQLite tests used concurrent senders and claimants, a changed release base,
  protected checkout identity, repeated approval, interrupted delivery and explicit recovery.
- Seven offline relay upgrade scenarios checked idle operation, pending work, lock contention,
  changed service state, preflight failure and recovery after restart failure.

Neither edition supplied a confirmed project rule about this change. Historical reports grant no access.
These checks do not prove a production release, physical phone behavior or a live deployment initiated from Work.
Verify the accepted build and queue order after the authorized idle relay upgrade. Keep the existing private Review gate closed.

## Local results

The final scoped TypeScript check passed. The first run identified a missing environment type
in the isolated helper invocation. The corrected relay bundle passed syntax, model catalog and switch checks.
The focused Node runs passed 55 Work, queue and settlement checks, 19 task and transport checks,
one native retry test and nine comment and thread continuity checks. All eight Python queue tests passed.
The phone test ran again in the combined set and counts once. Each database test uses its own process.

## Library release follow-up

During verification of the preceding rollout, signed-in Settings showed private Review off and
feature filing available. The November 21 inventory at `f074b58773b0` failed the Library link review.
Both editions of the project reader resolved “Import video” and “Improve how we add videos” to
the same pilot feature with historical reports and no accepted rule.

For the next guarded release, check the following metadata with read-only database access.
Return counts and flags only. Keep the existing worker off. Do not repair or reassign records.
The [link reader](../../lib/build/review-note-features.ts) needs one eligible Studio Library page.
The [confirmation checks](../../lib/build/pilot/library-links.ts) also validate the original pilot features.

```sql
BEGIN READ ONLY;
SELECT count(*) AS library_routes,
  count(*) FILTER (WHERE id='file-1dc3c1c3a8fde3ad8e7516e7' AND spec->>'app'='both'
    AND spec->>'product'='studio' AND spec->'sourceRefs'->>0='app/(main)/studio/(tenant)/library/page.tsx'
    AND spec->>'observed' LIKE 'Tracked source; %'
    AND spec->>'sourceRevision' ~ '^[0-9a-f]{40}:[0-9a-f]{64}$') AS matching_pages,
  count(*) FILTER (WHERE spec->>'observed'='Removed from tracked inventory') AS retired
FROM "BuildNode" WHERE "projectId"='estio-pilot' AND spec->>'kind'='page'
  AND spec->>'route'='/studio/library' AND spec->>'app' IN ('estio','both');
SELECT count(*) AS pilot_features, count(*) FILTER (WHERE revision=1 AND spec->>'app'='both'
  AND spec->>'kind'='feature' AND spec->>'product'='studio') AS original_shape
FROM "BuildNode" WHERE "projectId"='estio-pilot' AND id IN
  ('pilot-20261220-studio-library','pilot-20261220-studio-source-import','pilot-20261220-studio-source-search');
SELECT count(*) AS page_links,
  count(*) FILTER (WHERE evidence->>'source'='Owner described feature') AS described
FROM "BuildEdge" WHERE "projectId"='estio-pilot' AND kind='contains'
  AND 'file-1dc3c1c3a8fde3ad8e7516e7' IN ("fromId","toId");
ROLLBACK;
```

## Production observations after the first queue release

The keeper accepted `bd2cfc017ab92a34d66e1abe4904b21b38f872e1`, green build `keuCsiNbDVw9oiOMggPbJ`.
The idle relay preflight matched the build. The replacement bundle returned HTTP 200.
The previous launcher remains available. A new signed-in 390 px Work view showed the first accepted
release and the second in preparation. The page width matched the viewport.

One approved private verification comment was saved from the Add source control on that release.
It reappeared in Saved comments as reviewer-reported. Locate in Library outlined the control at desktop
and phone widths. The 390 px outline and control had identical bounds. No task started.
The feature list was incomplete. Keep the existing unfiled comment for the next check.
Do not save a second test comment. No shared feature link was written.

Choosing to include the comment opened an editable Review plan draft. It was discarded without sending.
The live editor was above the viewport. The regression test reproduced the return of focus to the old
dialog trigger. The fix suppresses that return only when opening a draft.
The draft, Library feedback and Library link browser tests passed, as did the scoped TypeScript check.
Verify the focus change after a subsequent release. These observations do not verify deployment from Work.

## Combined replacement for request 2

The keeper reported that the GitHub revision check timed out during upload.
The release guard stopped request 2 before cutover. No Work migration ran.
The first accepted build stayed live. The owner approved one replacement after checks.
The remote release commit `6eff7729bd61945604ed2646b5c65451f79c1f43` and task commit
`a09880ade2e60322069d52775bc9c93209304637` have identical Git trees.

The keeper counted one matching Library page, three original pilot features and two page links.
Neither link had the source marker for a current owner description. These counts do not identify
the records. The earlier writer in `f074b58773b0:lib/build/store.ts` created descriptions
before Product identities existed. A disposable database with two such descriptions reproduced
the incomplete list. The expected initial state was an empty list of filing choices.

The 390 px test in `app/(main)/dearbuild/legacy-library-links.browser.test.ts` now links
Import video in Settings and files an existing observation through the owner endpoint.
Both older links survive. A corrupted evidence revision blocks setup and filing.
The descriptions count toward the page limit and prevent automatic selection.
The association test now gives the second synthetic owner platform access so middleware can
pass the request to the author isolation check. Production permissions did not change.

After acceptance, verify the live links before confirming Import video. Use the existing
verification comment. Check the feature view, draft focus and release order in Work.

The combined replacement passed 123 Node checks across 20 files, with no skips.
All eight Python queue tests and the scoped TypeScript check passed.
The installed relay bundle answered HTTP 200. GitHub returned both expected branch tips.
These checks precede the replacement deployment.

## Production acceptance of request 3

The release operator accepted blue `46e25848cb5d93bfea90ddd8df6e71b8ece91a27`, build
`55BYdrnb5RfYqr5wZwPPv`. The operator reported the Work migration applied, green retired
and two healthy samples. The release tree matches the tested task tree at `66e6e1ac1`.

In a signed-in 390 × 844 browser, Work showed zero waiting and requests 3, 2 and 1
as accepted, failed and accepted. The active thread could not settle. A stopped native
task showed its stage, result and next step. No deployment or settlement was initiated
from the live panel. Private Review remained off. The existing comment opened in Saved comments.
After selecting the comment and choosing Create a task, the editor had focus and stayed
within the viewport. The draft was discarded without sending.

Library link setup still refused the inventory. The review returned `incomplete-links`,
zero candidates and no filing. A separately approved read-only check found two forward
links to distinct shared Studio features. Both links had confirmed evidence at the target
revision. Neither feature had confirmed coverage, a Product identity or a generated page
draft key. The previous regression used the wrong record type for this incident.

## Unconfirmed Library ideas

The [earlier Product fixture](../../lib/build/features.test.ts) includes an inferred Library
idea. The new [phone check](../../app/(main)/dearbuild/legacy-library-links.browser.test.ts)
uses synthetic names and both unconfirmed coverage values. It reproduced the incomplete
list before the fix. The reader now distinguishes a confirmed relationship from the
confirmation of the feature itself. Ideas remain part of the review fingerprint and page
limit. They supply no filing option or automatic selection. Invalid evidence still blocks
the operation. The check links Import video, files the original as Undecided and reopens
it from Filed comments in a new browser session.

The existing production comment remains unfiled pending a separate release and live check.

The focused run passed 91 checks in 14 files, with no skips. Scoped TypeScript passed.
The phone test kept all older nodes and links unchanged, recorded one filing and created
no job or chat. A changed idea invalidated the earlier review. A mismatched revision,
stale evidence or an invalid owner description prevented filing. No new live comment
is needed for the approved follow-up.
