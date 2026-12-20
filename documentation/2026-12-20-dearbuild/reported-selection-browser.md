# DearBuild 3.4b2d4c3 · Reviewer-reported Library browser transport

**Offline pilot only. Live saves stay off.** The [owner decision](capture-boundary.md) covers the design. The ordinary Library entry, default middleware and null POST evidence stay unchanged.

## Trusted receiver

1. Select the [reported server protocol](reported-selection-server.md) before Begin. Follow the [reserved launch instructions](reserved-browser.md). Use one host per document. Pin the original authorized render and revoke it on any change, including a change back.
2. On that Library POST render only, pass [receiveReportedLibraryReviewWithNotes](../../lib/build/review-handshake.ts) to [receiveReservedNotes](<../../app/(main)/_review/library-notes.ts>). Supply the public render ID, trusted document source, host, original opener document, status element and callbacks. Keep the existing [document and suspension checks](reserved-picker-journey.md). A visibility change ends this receiver.
3. Mount the supplied Selection with the original application and transport. The frozen save binding identifies the selection source. The [picker](../../components/dearbuild/library-review-selection.tsx) obtains the **Reviewer-reported** label from that binding. The session, document, independent observer and saved-pin receivers do not opt in. Never choose a second receiver after a failure.
4. Keep drafts local. A trusted click on **Save comment** or **Try again** starts submission. Keyboard and pointer activation use the same path. A scripted click or form submission cannot start a report. A retry in the same editor requires the original frozen note.

The handshake validates the selection and exact prepared JSON. It computes SHA-256 over UTF-8 `library-save-v1:`, the original Exchange selector, `:` and the unchanged JSON, in order. It rechecks both hosts, the session, original documents, visibility, saved-source view and active target after hashing and after the final Check. The Note alone carries `X-DearBuild-Review-Report` with the prefix and lowercase digest. The selector and proofs stay inside the handshake. The digest checks consistency. It cannot prove which pixels the reviewer saw.

The [editor](reported-selection-editor.md) confirms storage only after a matching receipt. A complete authorized Save can commit after tab closure. A disconnect can interrupt delivery. Check **Saved comments** after an uncertain result. Reopening never submits a draft.

## Offline verification

Use the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) and [Prisma guards](guidance-consent-storage.md#local-checks) under the local typecheck gate. Seed a temporary Git index at `3a2efc172ebad68be1f88c41060cb4071243c380`. Add only the handshake, editor, selection and capture fixture and test changes. Include `tests/dearbuild-capture`, `tests/dearbuild-ingress/delivery`, `tests/dearbuild-picker` and `types` in the archive. Use private candidate and legacy clients, an empty home, dummy URLs and the [offline fetch blocker](reserved-browser.md#reproduce). Disable GPU use in the temporary Chrome suites.

Run strict TypeScript with no emit or incremental output. Include the Review browser modules, both POST routes, capture and delivery fixtures and the relevant picker suites. Run these groups serially in the archive.

```zsh
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-timeout=90000 --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-capture/*.browser.test.ts
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-timeout=90000 --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-ingress/delivery/{reserved-picker,reserved,saved-pin}.browser.test.ts \
  tests/dearbuild-picker/{library-selection,review-editor,review-handshake,review-page-entry,review-note-transport}.browser.test.ts \
  lib/build/{review-note,review-launch-http.db,review-reserved-note.db}.test.ts
```

The [capture client](../../tests/dearbuild-capture/client.fixture.tsx) mounts the real receiver. Playwright counts logical Note requests outside the page. The loopback server counts individual TLS deliveries. It buffers the body and supplies a header map. The tests simulate Clerk, framework context, document evidence, forwarding and the serving process. Each database fixture uses a fresh process and disposable PostgreSQL on a private Unix socket.

## Local results

**230 tests passed with zero failures and zero skips.** The capture group passed 15 checks. The existing suites passed 215 checks. Focused strict TypeScript and Git whitespace checks passed.

The pinned code and test tree was `c59067f6f84850ce6dd047845439ab2320cb645c` before this handoff. The first run lost one Chrome test process to SIGKILL. The repeat separated the observer and reported database fixtures into different test files. The cause of the signal is unknown. Both private Prisma 6.19.2 schemas retained the existing `SetNull` warning.

- [Reported selection](../../tests/dearbuild-capture/reported.browser.test.ts) blocked synthetic Save, cancellation and exit before Save. Losing the target during hashing prevented the final Check. Changes to the opener, render, saved-source view, visibility, access or target during Check stopped dispatch.
- [Retry](../../tests/dearbuild-capture/retry.browser.test.ts) checked the Exchange selector, receiver proof, Unicode bytes and report. Chrome delivered one Save twice after reply loss. One deliberate keyboard retry recovered the original receipt. The database held one labelled original.
- [Exit](../../tests/dearbuild-capture/exit.browser.test.ts) verified both release lock orders. Closing admission first blocked storage. A complete authorized Save committed after the tab closed while the release switch waited.
- [Observer isolation](../../tests/dearbuild-capture/observer.browser.test.ts) used the existing observer client against the reported server. It showed no label and sent no report. The server denied the Note. The browser did not switch modes.

No live sign-in, shared database, full application build, activation or deployment ran. The next combined journey must reopen the same note in both owner views.
