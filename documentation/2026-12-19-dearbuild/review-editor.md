# DearBuild 3.3c — Library comment editor

The [editor](../../components/dearbuild/library-review-editor.tsx) uses FormDialog, Form fields and Form buttons. It supports the Library page, a selected area and the three declared Library controls. The labels come from fixed local text. The editor has no application caller. Review stays disabled.

## Draft and save

Comment is required. Goal is optional and accepts multiple lines. A blank Comment or a Goal that contains only whitespace shows a field error. An empty Goal is omitted. Each field counts UTF-16 code units against the shared 4,000-unit limit. An emoji can count as two units. Neither the field nor draft restoration truncates text. The editor preserves whitespace, Unicode composition and original line endings in the prepared note. Textareas display line endings as LF. Edits preserve the original endings in untouched text. Paste uses the line endings the browser exposes.

An explicit save calls [prepareLibraryReviewNote](../../lib/build/review-note.ts). It passes the frozen event ID and JSON body to the host. A pending attempt blocks another save and keeps both fields read-only. A rejection or unusable receipt leaves the attempt in memory. **Try again** passes the same object and body. A valid receipt has the matching event ID and a canonical UTC timestamp in the [server transaction format](review-note-transaction.md). A confirmed receipt clears the draft and shows **Comment saved**. Cancel and Escape dismiss an idle editor. Done dismisses a confirmed save.

## Picker and host interface

- Mount the editor after the host verifies access and the picker selects a target. Supply a capture object containing one immutable `LibraryReviewSelection`. Use the same object for the lifetime of that selection. Follow the [pin resolver](library-pin-resolution.md) and [region frame rules](review-note.md). Suspend picker shortcuts while the dialog is open.
- Pass `capture={null}` when the target becomes uncertain. A replacement object has the same effect. The editor keeps the original label and draft and blocks submission. Returning the original object does not restore the selection. **Choose a target** calls `onReattach` with the exact Comment and Goal. After the reviewer selects a new target, mount a new editor with that capture and the returned `initialDraft`. The host controls picker focus during this handoff.
- Supply `save(prepared, signal)` as an adapter. Recheck access and the live capture before handing the exact body to a future protected endpoint. Forward the abort signal and return the decoded receipt. An abort can occur after a write commits. An uncertain attempt whose target becomes stale cannot be retried or moved from this editor. The original draft remains visible until exit. Reconcile any such write through future authorized receipt recovery.
- Supply an `access` signal for this editor instance. Abort it on loss of authority or a change to the authorized host context. The editor aborts pending work, removes its fields and clears its draft and prepared state. It suppresses late results on withdrawal, unmount and access loss. The host must clear any draft it holds during a reattachment handoff.
- Use `onSaved` for the validated receipt. Use `onExit` to unmount and leave the editor. Supply `returnFocus` for the Cancel, Close, Escape and Done paths. The host owns focus after access loss. Keep all draft and attempt data in authorized session memory. The editor uses no storage, network calls, logs or customer context.

## Offline evidence

The focused run passed 47 tests with zero failures and zero skips. It used Node 26.6.0, Chrome 159.0.8154.108 and TypeScript 5.9.3. Strict targeted TypeScript and Git whitespace checks passed. The checkout used the existing dependency link. No Prisma generation was needed.

The eleven [editor browser cases](../../tests/dearbuild-picker/review-editor.browser.test.ts) used actual Form components and synthetic captures. They checked 1,280 × 844 desktop and 390 × 430 narrow layouts, including the dark Form sheet. They covered keyboard focus, Tab containment, cancellation and multiline entry. They also checked Unicode boundaries, restored text, CRLF paste, repeated lines, duplicate submissions, invalid receipts and exact retries. The remaining cases checked reattachment, unavailable targets, late responses and host access loss. Chrome blocked service workers and external traffic. Each editor case saw one intercepted document request and empty browser storage.

Run from the checkout root with the existing dependencies and local Chrome.

```zsh
python3 scripts/local-heavy-work.py status
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/review-note.test.ts tests/dearbuild-picker/{review-editor,library-pin,picker}.browser.test.ts \
  lib/studio/library-search-policy.test.ts 'app/(main)/studio/_components/library-auto-enrich.test.ts'
git diff --check
```

The targeted compiler used the repository settings with `strict: true`, `noEmit: true`, `incremental: false`, and the existing Node types. Its entry points were the editor, its browser test and the shared note test. It also checked their imports.

The fixture uses an in-memory save callback. Live authorization, transport, persistence, release binding and the mounted picker handoff remain integration work. Physical touch input, screen readers and other browser engines still need checks.
