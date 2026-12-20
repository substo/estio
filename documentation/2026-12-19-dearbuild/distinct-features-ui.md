# DearBuild 2.2d3b — Compare feature purposes in Product

The local branch `t3/distinct-feature-owner-ui` fast-forwarded to `05fe94567947e1a6ade561b96cca5fa8fcb6ae21` before edits. The registered checkout stays available for unpublished integration.

## Owner flow

Open **The app → Studio → Library → Describe missing feature**. Read the existing names and purposes first. Two **Add source** buttons that open the same dialog can use the existing **Import video** record. **Open Import video** follows its permanent ID through Product. Close the review if the purpose is uncertain. This flow leaves pin placement and accepted decisions alone.

Choose **Describe a different purpose** to enter a name, purpose, area and edition. A page without a feature in the chosen edition keeps its original creation review. When there is overlap, **Review details** requests the complete comparison for the normalized proposal. A proposal for both apps compares both editions, even when Product shows only one app.

Read each existing purpose beside the proposal. The phone view puts the existing features first. Record IDs and revisions sit in **Technical details**. Select the unchecked confirmation only when the proposed purpose differs from every listed purpose. Then choose **Create feature**. **Edit details** discards the comparison and its confirmation. Escape closes the inline editor and returns focus to its opener. [Product controls](../../app/(main)/dearbuild/product-identity.tsx)

## Request and recovery

The existing access boundary sends the review through the owner identity endpoint. The editor checks HTTP 200, the strict response and all normalized proposal fields. The workspace snapshot can reject changed page, feature or link details. The server comparison supplies the complete ordered list and private fingerprint.

The reviewed write sends the original comparison and the owner's confirmation. A validated receipt must match the new ID and revision 1. Product opens the record after the refreshed snapshot shows the expected feature, current page revision and directed link. [Identity session](../../app/(main)/dearbuild/identity-session.tsx) · [Server contract](distinct-features.md)

- A conflict refreshes Product and requires another review. Editing, changing the Product selection, or observing a changed page or comparison clears the draft approval.
- A failed comparison permits an explicit read retry. A lost or ambiguous write retains the exact command and UUID in the authorized document. Check Product before submitting that command again. A changed assignment or comparison blocks retry.
- The shared boundary clears private state on 401 or 403, including a late denial. A 404 closes naming for the document. The owner switches remain off by default.

## Offline verification

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'{access-denial.browser,distinct-features.browser,identity.browser,product-overview.browser,status}.test.ts \
  lib/build/{product-identity-contract,product-identity,features,workspace-view,pages,product-links,product-map-identity,library-history}.test.ts
git diff --check
```

The focused run passed 144 tests with zero skips, including 12 comparison cases. Git whitespace checks passed.

The Chrome fixtures exercise the real Workspace and Form controls at 1440 × 844 and 390 × 844. They intercept browser requests. Cases cover same-purpose reuse and cancellation, shared-edition comparison, keyboard approval, and focus on return. They also cover missing and altered evidence, edits, changed page revisions and links, stale replies, session denial, duplicate clicks, uncertain saves and exact retry. [Comparison browser cases](../../app/(main)/dearbuild/distinct-features.browser.test.ts)

Strict targeted TypeScript covers Workspace and the offline identity, overview and denial fixtures. It uses the repository configuration with `strict: true`, `incremental: false`, and `noEmit: true`. The shared client predates the Build project schema. Both Prisma 6.19.2 clients were generated with the guarded [isolated recipe](combined-checks.md), private packages and network access disabled. The exit trap removed the scratch copy.

## Remaining verification

Signed-in acceptance, physical phones, screen readers and a database-backed browser rehearsal remain open. The browser fixtures use synthetic responses. The server contract and rollout checks remain in [the server evidence](distinct-features.md). This task stayed local and unpublished.
