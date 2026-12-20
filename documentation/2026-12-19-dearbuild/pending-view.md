# DearBuild 2.4c3a — Pending decisions in Needs you

The [Needs you component](../../app/(main)/dearbuild/pending-decisions.tsx) opens through **Review decisions**. Open the list or select **Refresh decisions** to request pending references. A populated result triggers a fresh Product read before names appear. The list identifies each proposal by Product name, kind and history. Shared, Estio and Substo each have their own history.

An empty result requires complete coverage. A truncated result shows the first 32 verified proposals and a warning. Failed, malformed or incomplete responses show unavailable coverage. Closing, refreshing or choosing another proposal discards the obsolete response. The shared session and access boundary handle disablement and denial. A late denial still clears private state.

Select a proposal to read exactly one history page at its position minus one. The first row must match the reference and still be the draft at the head of its record. The comparison uses that page for the proposal, any accepted guidance and both original notes. A mismatch or conflict refreshes Product and the pending list once. Choose a proposal again to continue.

## Integrate in 2.4c3b

1. Mount `PendingDecisions` inside the existing **Needs you** section under `DearBuildAccess`. Pass the same workspace-level `ProductMemorySession` that Product uses and the latest unfiltered scoped workspace nodes. Its `refreshProduct` must return only the nodes from a successful refresh. Its `targetIsCurrent` must use the latest accepted snapshot. Keep the existing memory feature setting and denial boundary.
2. Provide `renderReview(selection)` with a React component that reuses the Product memory review controller and `MemoryReviewForm`. Use `selection.id` for the form, `selection.edition` for its label, and the supplied `page`, `change` and `afterPosition` as its initial comparison and cursor. The selection already ran `readMemoryPage` and `startChange`. Start the existing controller at that comparison so its initial render sends no second history request.
3. Use `selection.current()` before a send or retry and after every awaited response. Reuse the shared controller's `changeKey`, `matchChange`, `canSend`, `changeRequest`, `validReceipt` and `recordedChange` paths. Save unsent reasons and exact pending commands in the same session stores as Product history. Offer saved text for copying if the version changes. Restore it automatically only when the exact comparison matches. Keep the existing feedback and review write guards.
4. Call `selection.close()` on Escape or **Close review** to return focus to the selected proposal. Call `selection.refreshAfterConflict()` when the review command conflicts. Keep the existing journal check and exact retry for an uncertain receipt. Use the existing fresh page read after a valid receipt. Refresh the pending list through its explicit control.

The test mount supplies a small adapter to exercise the real form and protocol helpers. Product history owns the full write and recovery workflow. The production workspace mount and shared controller integration belong to 2.4c3b.

Point the component's type import and the fixture's hook import at the shared session module when that module moves.

## Verification

Chrome ran the [permanent browser fixture](../../app/(main)/dearbuild/pending-decisions.browser.test.ts) at 390 × 844 and 1440 × 844. It mounted the actual Form styles, access boundary, memory session and review form. The fixture intercepted requests and used synthetic nodes and journal pages. The browser bundle excludes Prisma and the memory store.

- Checked keyboard opening, focus order, Escape, focus return and long text wrapping on both viewports. Verified no lookup while collapsed and no polling after opening.
- Checked complete empty, truncated, incomplete, malformed, invalid and unavailable results. Checked transport loss and a failed history read. Names appeared only after a fresh scoped Product match.
- Checked all three histories, an assigned process, stale Product identities, exact draft references, distinct originals and a concurrent edit. A historical draft never opened the form.
- Checked that a fresh reason is required after an edit and that an unsent reason stays with its edition and version. Checked a valid receipt, a lost receipt, disablement, denial and late responses. Existing Product tests cover full journal reconciliation and deliberate retry.

Run the focused checks from the task checkout with the canonical dependency link.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'{pending-decisions.browser,access-denial.browser,status}.test.ts \
  lib/build/{product-memory,workspace-view,features}.test.ts
```

For strict TypeScript, use the [guarded setup](combined-checks.md) and include `app/(main)/dearbuild/pending-decisions*.ts*` in the focused configuration. Use private Prisma 6.19.2 packages and remove the temporary copy on exit. The linked client predates the project schema. For this check, generation ran with network access blocked and emit and incremental output were off.

All 107 focused tests passed with zero skips, including 17 new Chrome cases. Strict targeted TypeScript and Git whitespace checks passed.

The task branch fast-forwarded to `5924691a0735e898ea842200abae25eae5bf5af7` before edits. The registered checkout stays clean and unpublished for integration. The checks used no live mount, real sign-in, shared database, credentials, worker, full build, push or deployment. Physical devices and screen readers remain unverified.
