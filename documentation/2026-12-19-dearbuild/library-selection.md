# DearBuild Phase 3 — Select a target in Studio Library

The [selector](../../components/dearbuild/library-review-selection.tsx) opens the [comment editor](review-editor.md) in an offline fixture. No application page imports the selector. Review stays disabled. Branch `t3/library-selection-ui` started from `1a8c3e9adb5621d90d9c15c0663486769d479f07`.

## Reviewer actions

- Select a highlighted control by click, tap, Enter or Space. The [resolver](library-pin-resolution.md) supplies the fixed labels and checks each [declaration](library-placements.md). Keyboard selection uses the center. Pointer selection uses the point relative to the control.
- Select **Whole page** for a Library page comment. Select **Select area** to drag between two corners. For keyboard input, move with the arrows and press Enter at each corner. Shift increases the step. **Back** returns to the choices.
- Enter the comment and optional goal. **Save comment** prepares one [note](review-note.md). Escape or Cancel closes an idle review and restores focus. A confirmed receipt proves storage only.
- If the target becomes uncertain, select **Choose a target**. The next editor receives the exact draft. A returning key cannot restore a lost selection. The reviewer must choose again.
- If a save becomes uncertain, use **Try again** only after access and the original selection verify. This sends the same event ID and bytes. A stale target blocks retry and reattachment of an uncertain submission. Reconcile it separately before sending another note.

The [geometry code](../../components/dearbuild/library-selection-geometry.ts) measures the live browse root. It tests control centers and pointer hits under the selection layer. The application remains inert for event dispatch. Synchronous hit testing temporarily removes inert and restores it before returning. The picker mutes announcements on the shell so the Form dialog can isolate the editor without invalidating the Library declarations. It restores the original attributes on exit.

Area selection orders both corners inside one measured border box. It rejects outside points and zero width or height on the 1,000-unit grid. Layout, viewport and content changes can invalidate an area. The picker conservatively detaches on observed shell mutations, including changes outside the selected area. It cannot infer semantic identity from screen geometry. Use stable controls when available.

## Connect a future page

1. Keep ordinary Studio visits free of review code. Load the selector only after the [two-tab handshake](review-handshake.md) and independent verification of the signed-in document, session, Location, edition and publication. Check both tabs again on resumption.
2. Mount one `LibraryReviewSelection` per authorized attempt under Form. Supply a stable `application` element around the entire app and launcher. Keep it separate from the body portal. Close other application dialogs first. Pass the launcher's ref as `returnFocus`.
3. Supply `readContext()` from the actual [LibraryBrowse](../../app/(main)/studio/_components/library-browse.tsx) branch. Return its current main element, the literal route template `/studio/library` and the rendered view. Imported and Watched channels use `sources` and `channels`, including search results. Exclude Trends. Never infer the branch from a label or pathname alone.
4. Set `suspended` during temporary host checks. Selection stops, the editor becomes read-only and an outstanding save aborts. The prepared bytes remain available for deliberate retry. Abort the original `access` signal on denial, identity change, navigation, expiry or lost publication. Unmount on exit. Use a fresh signal and mount for another authorized review.
5. Inject `save(prepared, signal)` through the future [protected transport](review-note-http.md). Recheck authority before dispatch and after waits. Forward the signal and exact body. Return the decoded receipt. Keep credentials inside the transport. Handle `onSaved` as a receipt and `onExit` as dismissal. Never retry automatically.

Only fixed target metadata and reviewer-entered prose enter the prepared note. The selector reads no customer text, input values, record identifiers, query strings or fragments. It records no screenshots, logs or browser storage.

## Offline evidence

All 60 focused tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The run used Node 26.6.0, Chrome 159.0.8154.108 and TypeScript 5.9.3 with the canonical dependency link. No Prisma generation was necessary.

The ten [selection cases](../../tests/dearbuild-picker/library-selection.browser.test.ts) used actual Library browse, import and search controls with synthetic rows, mocked Next navigation and isolated server actions. Chrome blocked service workers and external traffic. Each case used one intercepted document. The checks found no browser errors, cookies or local or session storage entries.

- At 1280 × 844 and 390 × 844, the tests checked empty, populated and search views, keyboard focus, touch, cancellation and toolbar fit. They also resized a phone view to 375 × 844.
- A header pin followed a remount, label change and resize. Adding the first row removed the empty-state target. Explicit touch reattachment preserved the multiline comment and goal. The saved body excluded synthetic customer content.
- Hidden, covered and duplicated controls failed selection or submission. Trends and a route change blocked capture. Mouse, keyboard and emulated touch exercised area selection, invalid corners, cancellation and reattachment.
- Suspension interrupted a pending save. A late receipt had no effect. Only an explicit retry sent the original bytes. Denial before entry, during reattachment and during a save removed or prevented Review. Library action counters stayed at zero during selection. Normal controls worked after denial.

Run from the task checkout with the existing dependencies.

```zsh
python3 scripts/local-heavy-work.py status
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/review-note.test.ts tests/dearbuild-picker/{library-selection,review-editor,library-pin,picker}.browser.test.ts \
  lib/studio/library-search-policy.test.ts 'app/(main)/studio/_components/'{library-browse.test.tsx,library-auto-enrich.test.ts}
git diff --check
```

The temporary compiler configuration extended `tsconfig.json` with strict mode, no emit, no incremental files and Node types. It included the tested files, their fixtures, the selector, the editor and their imports.

This evidence covers components and an injected in-memory save. Signed-in navigation, shell integration, publication binding, protected HTTP, database persistence and ordinary-session bundles still need verification. Check physical touch, assistive technology and other browser engines before activation. No full build, worker, live service, push or deployment ran for this task.
