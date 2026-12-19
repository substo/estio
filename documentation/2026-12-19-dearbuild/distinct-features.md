# DearBuild 2.2d3 — Review distinct purposes on one page

Server candidate on `t3/distinct-feature-identity`, based on `7f6bc6a2d159db45b1bab29e22c6b4f13641dc15`. The current browser still blocks another feature in the same edition. Keep shared writes disabled.

## Owner choice

Show existing features first. Two **Add source** buttons open the same dialog. Select the existing **Import video** record for either placement. Keep each [placement and pin](picker-prototype.md#two-controls-for-one-feature) separate. Leave uncertain pins unattached. This API never moves a pin.

**Search saved sources** has a different purpose. Compare the proposed purpose with every existing feature in the applicable editions. Let the owner open an existing record or explicitly confirm that the new purpose differs from all of them. Stop if the owner is unsure. Never preselect confirmation or infer it from a label change.

## Request contract for the next UI

Use the [identity API](identity-api.md) session, exact Origin, JSON and Fetch Metadata rules. Both steps use `POST /api/build/product-identity` and the existing server switch `DEARBUILD_OWNER_IDENTITY_ENABLED=1`. The switch defaults off. Keep the 65,536-byte request limit. Omit query parameters, project selectors, actors and approval data.

1. For a page without an overlapping feature, keep the [original command](feature-from-page.md). Without a separate review, an overlapping feature still causes HTTP 409.
2. Allocate one lowercase version 4 UUID for the new intent. Send the proposed creation fields with action `review-page-features`. Use [pageFeatureReviewRequest](../../lib/build/product-identity-api.ts). Use the exact active page ID and revision. Choose the edition explicitly. This read creates no records.

```json
{
  "action": "review-page-features",
  "id": "feature-d3436b46-70b7-40a9-a40a-a8af8904d63d",
  "pageId": "file-1dc3c1c3a8fde3ad8e7516e7",
  "pageRevision": 1,
  "name": "Search saved sources",
  "purpose": "Find saved sources by title",
  "primaryArea": "Studio",
  "app": "estio"
}
```

3. Require HTTP 200 and a strict `pageFeatureReview` response. Match `proposal` against all normalized input fields except `action`. Discard obsolete results after any session, input, selection or page change. Render text as untrusted plain text.
4. Display all `features` beside the proposal. Each entry contains only `id`, `revision`, `edgeId`, `name`, `purpose`, `app` and `primaryArea`. Keep the original ID order. Keep the opaque `fingerprint` private. Never build this response from a filtered Product list. The workspace omits link evidence.
5. After explicit owner confirmation, submit the exact response unchanged inside the [write schema](../../lib/build/product-identity-api.ts). For an existing feature, open its permanent ID and send no creation command.

```ts
const review = pageFeatureReview.parse(responseBody);
const command = ownerIdentityRequest.parse({
  action: "create-feature-from-page",
  ...review.proposal,
  distinctPurpose: { confirmation: "different-purpose", review },
});
```

6. Require HTTP 200 and the original `ownerIdentityReceipt` shape with the submitted ID and revision 1. Refresh the workspace. Check the exact node, page revision and directed link before opening feedback or Talk. Follow [receipt recovery](identity-ui.md#requests-and-recovery).

## Failures and retry

All responses use `Cache-Control: private, no-store`. The route keeps the [existing error bodies](identity-api.md#receipts-and-uncertain-outcomes).

| Result | Required action |
| --- | --- |
| 401 or 403, even late | Clear private data and drafts. Stop requests. |
| 404 | Close review and stop submission. |
| 400 | Correct malformed, oversized or incomplete input. Obtain a fresh review after a change. |
| 409 | Refresh the page and inspect the graph and scope. Require a new review. Never substitute newer evidence into an earlier command. |
| 503, lost response or invalid success | Discard an uncertain read. For a write, keep the exact command only in the authorized session. Inspect the saved ID. Permit only an explicit identical retry. |

Never retry automatically. Never allocate a replacement ID after an uncertain write. A missing link, changed review, different account or later feature revision prevents receipt recovery. Stop for authorized reconciliation if the ID or original command is lost.

## Server checks

- The [read](../../lib/build/product-identity-store.ts) rechecks the original account after body streaming. It uses the existing repeatable-read identity snapshot and holds the account lock through return. The server selects the pilot project.
- The [page check](../../lib/build/product-identity-page.ts) uses directed `contains` links to features. Estio includes Estio and shared features. Substo includes Substo and shared features. A shared proposal must cover both editions. Processes stay outside the set. Existing name and alias checks still cover overlapping processes and features across areas.
- Return one complete set of 1–12 confirmed features, at most 32 KiB of serialized review JSON. Empty, unconfirmed, ambiguous graph or oversized results fail closed. There is no truncation or continuation. Confirm unmanaged features separately. A successful read can show a duplicate for selection. It grants no permission to create.
- The write takes the Build advisory lock and locks the page, containment links and their targets. It verifies the complete current set, proposal, operator binding, edition, page source revision, feature revisions, aliases and link evidence. It compares the projection and recomputed digest. Same-ID link evidence changes invalidate the review. The [operator check](operator-recheck.md) runs again after writes.
- Equal purposes block insertion even after changes to case, punctuation, spacing, symbols, invisible characters and compatibility forms. The comparison retains letters and numbers after Unicode decomposition and case conversion. A matching draft purpose or existing name or alias also blocks the proposed purpose. Conflicting existing labels and purposes in overlapping editions require review. The owner judges paraphrases. There is no fuzzy matching or automatic merge.
- One transaction saves the owner confirmation and one edge. The reviewed edge ID is `contains-` followed by the new feature ID. The new edge revision appends `:distinct-v1:` and the review digest to the original page evidence. Earlier edges and receipts keep their format. Recovery excludes only the requested ID from the set and requires the original assignment and matching edge. It never repairs a partial write. No memory, job or approval grants authority. Naming adds no task, conversation, decision, release evidence or execution grant.

## Local verification and limits

The [new fixture](../../lib/build/product-identity-distinct.db.test.ts) runs the actual identity, memory and overview handlers with simulated Clerk and request headers. It uses disposable PostgreSQL 17.10 on private Unix sockets. The production switch stays unchanged.

- Start with a synthetic Library scan. Create **Add source** and rename it **Import video**. Retain the approved alias. Accept a decision about duplicate URLs. Describe **Search saved sources** after reviewing Import. Discard the first successful response. Two exact retries return the same ID and revision. The test compares every earlier node, edge, pin, job, approval, conversation and decision.
- Check the Search overview before saving its own decision. It has no guidance. Accept a case-insensitive search decision. Each fresh overview returns only its own decision revision 2 and feedback revision 1. Both reject the opposite edition. Release remains unknown.
- Submit one purpose concurrently under two names and UUIDs. One request succeeds and one returns 409. A fresh review still blocks the duplicate. A different purpose succeeds after refresh. A shared proposal must include both edition sets. The resulting shared feature appears in both reviews.
- Reject missing, altered, reordered, excessive and stale evidence. Change a link in place and replace its ID. Reject a retry after replacing the newly saved edge. Check duplicate names, aliases, cosmetic purpose changes, reversed links, unconfirmed identities and foreign graph records. Foreign fixtures use copies of migrated tables.
- Change a feature revision during a row wait. Demote the administrator during the edge insert. Force an error between inserts. All failed writes preserve the compared records.

Use the [isolated recipe](combined-checks.md) with Node 26.6.0 and private Prisma 6.19.2 packages and clients. Check local heavy-work status first. Run serially at reduced priority inside the temporary copy. Verify its absolute path and local Prisma directories before generation.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{access,operator-recheck.db,product-identity,product-identity-contract,product-identity-api.db,product-identity-page.db,product-identity-distinct.db,product-links,product-links-api.db,product-links.db,product-map-identity,product-memory,product-memory.db,product-memory-api.db,product-memory-store.db,library-history,subject-briefing.db,briefing-work.db,talk-identity.db,talk-policy,features,pages,workspace-view,workspace-scope.db,inventory-scope.db,retired-pages.db}.test.ts lib/auth/{host-brand,host-routing-policy,estio-public-site-policy,dearbuild-product-routing}.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/owner-request.ts","lib/build/product-identity*.ts","lib/build/product-memory*.ts","lib/build/product-overview*.ts","lib/build/product-links*.ts","lib/build/library-history.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/subject-briefing*.ts","lib/build/talk-identity.db.test.ts","lib/build/product-map-identity.test.ts","app/api/build/product-identity/route.ts","app/api/build/product-memory/route.ts","app/api/build/product-link/route.ts","app/api/build/route.ts","app/(main)/dearbuild/identity-session.tsx","app/(main)/dearbuild/identity.browser.test.ts","app/(main)/dearbuild/library-owner.browser.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

The focused run passed 242 tests with zero skips. Strict targeted TypeScript passed without emit or incremental output. Entry points included identity, memory, links, operator rechecks, subject briefings, Build handlers, the identity session and existing browser contract tests. Git whitespace checks passed.

During initial setup, a child shell lost the temporary path and regenerated the shared dependency client. No build, typecheck or deployment was active at the checks. The affected generated files were replaced from a private generation using the canonical schema and verified against that generation. The original bytes were unavailable for comparison. Both test clients and all test runs used the isolated copy.

The size limits apply to the projection. The existing project-wide page and label scan remains. Throughput on a large project is untested. Clerk-only sign-out during a request and temporary changes reversed before a check can escape detection. The tests exclude real sign-in, a browser session, shared databases, external services and worker processes. No UI, schema, rollout, full build, publication, integration or deployment is included. Keep the existing pilot audit and compatible-reader gates. Disable the switch and drain in-flight requests before rollback. Preserve all history.
