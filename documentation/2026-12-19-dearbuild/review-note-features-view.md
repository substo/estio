# DearBuild 3.5b3 — Compare features for a saved comment

Open **Saved comments** in the DearBuild Workspace. Select a recent Library comment, then choose **Compare features**. The comparison appears beside the original on desktop and below it on a phone. It keeps the original comment, optional goal and capture details.

The comparison shows the current names and purposes in the order the reader returns. It distinguishes a suggestion, several choices, conflicting or missing evidence, and incomplete results. Each feature shows the type of Library link, the text match and what the saved target contributes. Choices remain unselected. [Comparison view](../../app/(main)/dearbuild/review-note-features-view.tsx) · [Read contract](review-note-features-api.md)

Choose **View Product overview** for one feature. The view checks the selected permanent ID, Product revision, edition, kind, name and scope. It reads the exact Estio overview and reuses the accepted guidance, proposed work and verified work sections. Release status stays unknown. The saved target, revision and build belong to the original capture. [Inspection view](../../app/(main)/dearbuild/review-note-overview.tsx)

Choose **Back to saved comment** to restore the original and focus the same feature button. If Product changed, compare again before opening another overview. Back focuses **Compare features** when the old choices no longer apply. Escape closes Saved comments and focuses its Workspace button. The flow sends only reads and keeps unsent Workspace drafts in their existing session.

## Access and recovery

- The existing memory session sends each read through the Workspace access boundary. Strict parsers check the response and bind it to the selected comment or feature.
- A newer request, a different comment or a closed view invalidates earlier responses. Late 401 or 403 responses still clear the Workspace. A 404 closes Saved comments. The canonical disabled response also closes Product memory for the page.
- A stale Product revision or a conflict with the current overview requires a fresh comparison. A Product refresh can check the same exact choice. It cannot follow a rename or open another revision automatically.
- Temporary failures offer a deliberate retry. An invalid request stays blocked for its current selection. An unavailable comment gives no feature choices. The comparison and overview use volatile state.

## UI acceptance

- Open from a recent comment. Check that opening the dialog and reading the original causes no comparison or overview read.
- Compare one suggested feature, two eligible features, conflicting evidence, a partial result and an empty result. Check that feature text stays literal and all choices remain unselected.
- Inspect one Estio feature revision. Check the guidance, verified work and proposals. Confirm that the view reports the release as unknown.
- Return to the note with its original text, goal and focus. Close the dialog and confirm that the unsent Product draft is still present.
- Delay a comparison, then change comments or close the dialog. Delay an overview, then inspect another feature. Verify that late successes cannot replace the current view.
- Return 401, 403 or a disabled 404 while another request is outstanding. Check that private text disappears. Return malformed results, a temporary failure and an invalid request to verify recovery.
- Rename a feature and increase its Product revision. Check that the old result cannot open as current. Require a new comparison and an explicit inspection of the new revision.
- Check keyboard use, focus and overflow at 390 × 844 and 1440 × 844 in offline Chrome. Use synthetic responses with the real Workspace, Form and access boundary.

Run `python3 scripts/local-heavy-work.py status` before the checks. Use the gated private source copy and guard from the [combined checks](combined-checks.md). Generate only the current Prisma client for this selection. Run strict TypeScript with no emit or incremental output. Include the DearBuild page, workspace, both new views, the browser files below and the feature contract test.

```sh
node --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'{review-note-features-view.browser,saved-comments.browser,product-overview.browser}.test.ts \
  lib/build/review-note-features-api.test.ts
```

Use the fixture’s intercepted responses. Disable GPU acceleration in the scratch Chrome arguments if Chrome stalls. Live authentication, physical touch, screen readers and release verification are outside this run.

All 32 focused tests passed with zero skips on tree `f12915caf19f92924a0e9dad5a4bfc1b2851e885` before this evidence entry. Strict targeted TypeScript and Git whitespace checks passed. The run used installed Chrome with GPU acceleration disabled and Prisma Client 6.19.2 generated in private scratch.

## Add explicit confirmation

Add a separate owner action after the comparison. Show the selected feature, purpose, Estio scope and original observation in the confirmation. Start with no selected feature. Keep inspection as a read.

Recheck the original author, session and pilot owner authority at commit. Read the original event and revalidate the complete choice set, exact feature and revision, current page and directed Library link in the write transaction. Treat partial results and concurrent changes as reasons to compare again. Require the owner to confirm the new choice explicitly.

Append an association revision tied to the original event. Preserve each correction or removal and the original comment and goal. Bind retries to the exact confirmed request and return the original receipt for an identical retry. Keep guidance, routing and approval as distinct operations. Verify revocation, stale links, concurrent confirmation, loss of a receipt and replay before enabling the write.
