# DearBuild 3.4b2d3 · What Save can establish

## Owner decision · 20 December 2026

**Approved for the pilot design. Live saves stay off.** Label the selected control, page or region **Reviewer-reported**. The server verifies the reviewer’s access, active Library session, original document and serving release. The selection describes what the reviewer reported. These checks cannot prove what was visible.

**Before Save**, keep the comment, optional goal and selection local. Leaving the tab before submission sends no draft. **After Save**, allow an already submitted request to finish if it still passes all server checks. Closing the tab does not cancel a committed note. A lost connection can still interrupt the request. Never show a success message without a receipt.

Use this guidance near Save in the pilot.

> **Reviewer-reported**
>
> This selection comes from you. If you close the tab after you press Save, your comment may still be saved.

If the result is uncertain, check **Saved comments** before submitting again. In the same active editor, an explicit retry must reuse the original event and exact message. Reopening the Library must never submit a draft automatically.

Keep the selection label separate from the verified release and any later owner decision. Preserve older notes unchanged. Do not assign a source to them without evidence. Saving a private comment grants no permission to share it, approve a rule or start work.

## Implementation boundary

The [observer protocol](reserved-note.md#independent-proof) requires an independent observer. The [reviewer report protocol](reported-selection-server.md) accepts a selection from the reviewer. HTTP cannot prove what was visible. Do not populate `readCapture` from client data. Select a separate version on the server for an entire reserved launch. Refuse missing, mixed and unknown versions without fallback. Drain old sessions before changing modes.

- **Browser report.** The [test client](../../tests/dearbuild-capture/client.fixture.tsx) pins the original opener, Library document, render, saved sources and selection. It checks visibility and access at selection, explicit Save and dispatch. The editor freezes the event ID, placement, comment and optional goal. Before Check, the client computes SHA-256 over UTF-8 `library-save-v1:`, the Exchange selector, `:` and the exact prepared JSON. It sends `X-DearBuild-Review-Report` with `library-save-v1:` and the lowercase hex digest alongside the unchanged Note. No draft upload precedes Save.
- **Server checks.** Compare the report with the actual selector and bounded bytes for consistency only. An authorized script can choose both. A copy of all original credentials and bytes can look like a retry. Keep the receiver proof, protected cookie, session ticket, account, Location, permission and opening digest checks. Independently sample the responding release and lock admission through commit. Match the opening generation and exact publication again after waits. A fresh Check cannot grant a write. Exclude report headers, credentials and prose from logs.
- **Exit.** With identical requests and no later traffic, the server cannot distinguish a tab that stayed open from one that exited. A disconnect can interrupt delivery. It cannot guarantee rollback. Use **Try again** only in the same live editor with fresh checks and the original submission. After exit or a release change, check **Saved comments** before making another comment.

## Test boundary

At revision `713d6f4d`, the experiment compiled a separate Note service in memory. It changed only the reader input and binding call. The normal handler rejected the report. That experiment ran outside the strict compiler. The checks below describe that revision.

At revision `3a2efc17`, the [server fixture](../../tests/dearbuild-capture/server.fixture.ts) uses the compiled handler with explicit reporting dependencies. The [server verification record](reported-selection-server.md) describes the checks for this revision. The application still supplies no reporting dependencies. Both revisions use simulated sign-in, host signals, ingress and release evidence.

Closing a browser tab and disconnecting a server request are separate events. The offline server received a complete buffered request. Its transaction could finish after the tab closed. A transport interruption or failed authority check can prevent completion. Use the original receipt or saved history to resolve an uncertain result.

## Offline verification

Use the [private archive](../2026-12-19-dearbuild/combined-checks.md) and [path guards](guidance-consent-storage.md#local-checks) with the candidate and legacy clients only. Include `tests/dearbuild-capture` and `tests/dearbuild-ingress/delivery`. Follow the [reserved browser setup](reserved-browser.md#reproduce) for the gate, temporary home, private PostgreSQL and fetch blocker. Run inside the archive.

```zsh
echo '{"extends":"./tsconfig.json","include":["tests/dearbuild-capture/*.ts*","app/api/build/product-memory/route.ts","app/api/build/review/route.ts","lib/build/review-authority.ts","lib/build/serving-review-evidence.db.test.ts","tests/dearbuild-ingress/delivery/reserved-picker.browser.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-timeout=90000 --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-capture/*.browser.test.ts tests/dearbuild-ingress/delivery/reserved-picker.browser.test.ts \
  lib/build/{serving-review-evidence.db,review-reserved-note.db,review-launch-http.db,review-note-history.db,review-history-api.db}.test.ts
```

**69 passed, zero failed or skipped.** Staged test tree `fbe94c525359626134d8325b144df29ea233bbf9` on `t3/dearbuild-capture-boundary` passed focused strict TypeScript and Git whitespace checks. The base was `cb8e77f6`. Chrome 159.0.8154.108 used PostgreSQL 17.10 on private sockets. Both private Prisma 6.19.2 schemas retained the existing `SetNull` warning.

- [Retry](../../tests/dearbuild-capture/retry.browser.test.ts) generated pointer coordinates, multiline Unicode text and a goal after launch. Replacing the opener or changing and restoring the render stopped dispatch. Crossed tabs, changed proof, session, bytes, event, placement, goal and invalid reports failed. Chrome delivered the first Save twice during reply loss. One explicit retry returned the same event and timestamp. End blocked replay.
- [Exit](../../tests/dearbuild-capture/exit.browser.test.ts) observed both PostgreSQL lock waits. Closing admission first blocked the Save, even after rollback to identical files. With Save first, the tab closed before commit and the switch waited. A fresh owner session read the original blue comment after the switch to green.
- Each database retained exactly one original with its placement and goal. No filing, approval, consent, job, conversation or routing record appeared.

## Combined verification

Local candidate `713d6f4d` includes the experiment from `4c8a7cb4` with the [listener checks](serving-review-runtime.md) and [private evidence records](guidance-evidence.md). All 118 focused tests passed with zero skips. The repeat added the saved pin and capture and reopen browser journeys, publication admission, the note transaction and launch tests. Strict TypeScript covered the test sources and imported contracts. The dynamically compiled test variant ran outside the compiler. Both isolated Prisma clients retained the existing `SetNull` warning.

At this revision the normal handler rejected the experimental report. Only the isolated variant accepted it. This result grants no permission to change what the live service treats as evidence.
