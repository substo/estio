# Project guidance in Saved comments · 3.5f5

## Owner flow

1. Open a Library original in **Saved comments**. Choose **Project guidance**.
2. Check the current filing. Open a pending proposal to read its original feature, revisions, submission time, feedback, decision, reasons and citation. Use **Older proposals** to continue even after an empty page. Proposals from earlier filings appear in a separate group.
3. Choose **Write project submission** when the current request has a verified feature. Enter project feedback, its reason, a proposed decision and its reason. All four fields start blank. The project can read all four after sharing. The proposed rule applies to Estio.
4. Choose **Preview submission**. Compare the exact project copy, audience and filing. Choose **Share with project** only when the preview is ready. A receipt confirms the submission. A new lookup shows its pending status.
5. Open an eligible proposal and choose **Review proposal**. Choose **Accept proposal** or **Dismiss proposal**. Enter a separate project review reason. Choose **Preview review**. Check the proposal, feedback citation, outcome and reason. Confirm the outcome in a separate action.

For a duplicate URL request, enter “Entering the same URL can create two Library sources” as project feedback. Use “Two sources split the notes” as its reason. Propose “Reuse the existing source when the URL matches” with the reason “Keep the notes on one source.” For acceptance, use a separate reason such as “The owner verified this rule against the duplicate URL case.” For dismissal, use a reason such as “The project needs separate sources when the import settings differ.” Both review reasons are visible to the project.

The original stays in Saved comments. The guidance flow uses the event reference from the authorized original. It submits only the fields entered for the project and the selectors required by the guidance contract. Filing and proposal review record decisions only. They start no work. [Saved comments view](../../app/(main)/dearbuild/saved-comments.tsx), [guidance view](../../app/(main)/dearbuild/review-note-guidance.tsx)

## Changes, drafts and receipts

- **Back to proposals**, **Back to original comment** and normal dialog closure preserve entered drafts for this Workspace document. Each original has separate submission fields. Each opened proposal has a separate review draft. A new preview follows any edit or return to an editor.
- A filing change invalidates the displayed comparison. The view uses the Workspace revision floor shared with filing, delivery and Filed comments. An older page must match the current filing and requested cursor. Mixed filings, repeated cursors and duplicate proposals require a refresh.
- After an uncertain reply, choose **Check receipt**. The browser checks the original again under current authorization and sends the exact retained display to the matching recovery action. A valid receipt confirms the earlier operation even after removal of the filing. A checked conflict requires a new lookup, preview and confirmation. A missing proposal alone supplies no receipt evidence.
- A request can finish after closure. The obsolete result does not replace the reopened view. The document retains an unresolved confirmation for an explicit receipt check. A late access denial still clears private state and aborts the Workspace requests. A reload clears drafts and retained confirmations. Pending proposals can reopen, but lookup cannot reconstruct a lost recovery request.

[Guidance session](../../app/(main)/dearbuild/use-comment-guidance.ts), [private entry and recovery contract](guidance-entry.md)

## Handoff for the PostgreSQL journey

Mount the actual Workspace with `guidance={{ authority: "owner" }}` after the test establishes the synthetic owner. This capability controls disclosure. The server must authorize every request independently. The application page omits the capability, and the existing app route exports remain disabled.

Use the actual Saved comments flow for the original lookup and for the reauthorization read before recovery. Connect the two POST paths through the existing guidance handler fixture with disposable PostgreSQL. Assert that an older cursor, both distinct consent actions and each exact recovery request reach the expected handler. Check the original and the project briefing separately. The handler suite supplies the existing synthetic authority and release inputs. [Workspace entry](../../app/(main)/dearbuild/workspace.tsx), [handler fixture](../../lib/build/review-guidance-http.db.test.ts), [browser contract](../../lib/build/review-guidance-api.ts)

## Offline verification

Run the focused checks through the local work gate and the private archive procedure. Archive the staged tree, copy the Prisma packages privately and keep the remaining dependency links read-only. Validate and generate only the current schema in that archive. Use the dummy database URL and block external fetches. Run strict TypeScript with no emit or incremental output. Include the Workspace, Locate fixture and the following browser suites. Enable the offline Chrome arguments from the Locate verification in the scratch runner. [Archive procedure](../2026-12-19-dearbuild/combined-checks.md), [Locate verification](locate-saved-view.md#offline-verification)

```zsh
suites=('app/(main)/dearbuild/'{guidance,saved-comments,review-note-features-view,review-note-filing,filed-comments,locate-saved-comment,access-denial}.browser.test.ts)
node --require ./offline.cjs --import tsx --test --test-concurrency=1 "${suites[@]}"
```

The Chrome fixture checks the actual React views and Form controls at 1440 × 844 and 390 × 844. It intercepts the HTTP requests and supplies synthetic responses. The [3.5f6 test](guidance-owner-journey.md) checked the complete journey through the handlers, database and briefing reader. Physical touch, assistive technology and other browser engines remain outside this run. [Browser fixture](../../app/(main)/dearbuild/guidance.browser.test.ts)

Staged tree `c7f9aff0e4b8cabc33b78bdb7d24aaefd4027d96` passed 136 browser tests with zero failures and zero skips. The result includes nine guidance tests and 127 regression tests. Strict focused TypeScript 5.9.3 and Git whitespace checks passed. The run used Chrome 159.0.8154.108 and Node 26.6.0. The private Prisma 6.19.2 client retained the existing `SetNull` warning. The runner removed the temporary source and client.

## Combined verification

Local candidate `db2b362a` includes the owner interface from `2622f610` at `b4fdb979` and the [discussion inspection](routing-inspection.md) from `77ed797d`. All 212 selected tests passed with zero skips. Strict TypeScript passed across 397 matching inputs in the DearBuild, Build, Form and test directories. The two private Prisma clients retained the existing `SetNull` warning.

Use the [private archive setup](../2026-12-19-dearbuild/combined-checks.md) with a temporary home. Include the association, capture and ingress test directories. Disable remote fetches. Use the same offline Chrome settings as the interface check above. Run these files in one process group with serial test files.

```zsh
suites=(
  'app/(main)/dearbuild/'{guidance,locate-saved-comment,saved-comments,review-note-features-view,review-note-filing,filing-owner-journey,compare-owner-journey,filed-comments-owner-journey}.browser.test.ts
  tests/dearbuild-ingress/delivery/capture-reopen.browser.test.ts
  lib/build/{review-history-api.db,review-guidance-http.db,review-guidance-owner.db,agent-briefing.db,briefing-assignment-flow.db,routing-conditional-handoff.db,routing-inspection.db,routing-association.db,routing-work-evidence.db,routing-preview,talk-destination,talk-history,talk-policy,review-note-history.db,feature-comments.db}.test.ts
)
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-timeout=150000 --test-concurrency=1 --test-reporter=tap "${suites[@]}"
```

The normal Workspace showed no guidance action and issued no idle guidance request. The guidance interface used intercepted responses. Separate tests exercised the private handlers with disposable PostgreSQL and verified the assigned briefing at startup and before editing. See the [separate acceptance check](guidance-owner-journey.md) for the browser submission through to the cited briefing. No signed-in production session, live harness, full build or deployment ran.
