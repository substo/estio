# DearBuild 3.5d2 · Locate a saved Library pin

**Offline only. Keep Review disabled.** Only the test fixture connects these modules. No product page starts this flow. The application still lacks approved original-render and release evidence.

## Saved comments contract for 3.5d3

1. Keep one [savedPinSession](<../../app/(main)/_review/saved-pin.ts>) per authorized DearBuild document and owner session. Create it outside the dialog with the live Review host and existing Product memory session. Keep both host subscriptions active. Follow the [reserved host rules](reserved-browser.md). Never choose a Location for Review.
2. Open one original through [private owner history](../2026-12-19-dearbuild/review-history-api.md). Check its event ID against the requested ID. Keep the validated detail, prose, goal, ID, drafts and focus target in DearBuild.
3. Check `pins.needsReattachment(eventId)` when reopening. If true, show that the control needs reattachment. Otherwise await `pins.prepare(original, current, onReattach)`. Return the same original object from `current()` only while that exact detail is selected. Call `pins.cancel()` synchronously on dismissal, refresh, selection change or disposal. Cancel even if the owner immediately returns to the same selection.
4. Enable the native button only for a returned attempt with a live signal. Call `attempt.launch(event.nativeEvent)` synchronously from its click. Use the same path for pointer and keyboard activation. A true result confirms only that DearBuild sent the selection. It cannot certify display. Disable reuse. Observe `attempt.signal` for cancellation, failure or closure. Prepare a new attempt for each new action.
5. The callback `onReattach()` carries no data. Update the owner view for that original. The session remembers the event ID across Close, End, dialog dismissal and fresh detail reads. Preparing another attempt cancels the previous one. There is no reset or editing action. The in-memory result ends with host disposal or page replacement. A new document must independently authorize and read the original again. Other owner documents do not share this state.

## Library contract

Call [receiveSavedPin](<../../app/(main)/_review/library-saved-pin.tsx>) once on the exact authorized saved-source POST render. Supply its live host, original opener document, render ID, connected focusable status element, private document source and synchronous React render callback under Form. Accept `null` to remove the view. Keep the status element mounted for focus return. Never try a second receiver after failure.

Follow the [document source contract](reserved-picker-journey.md). Pin the application shell, saved-source root, tab, render, identity and release. Abort on any change, including a change back. The root and route can disqualify a document. Neither can authorize it.

The [handshake](../../lib/build/review-handshake.ts) requires both ends to opt in. It preserves the original session, document and reserved Note paths. This receiver gets no Note binding. After Exchange and initial Check, the opener makes a fresh `read-review-note` POST. It checks the original ID and exact saved selection, including thousandths. The receiver checks the document and session again before acknowledging readiness. Only the challenged port delivers one detached selection. Neither the window name nor the URL carries a placement or note identifier.

After lazy import, the receiver repeats the owner read, document authorization and Check. It samples both hosts again immediately before displaying [LibraryReviewReopen](reopen-placement.md). Known pauses during startup stop the handoff. Later pauses hide the marker and invalidate pending results. Both hosts must match before fresh checks can restore it. Revalidation sends no second placement. Close and Escape end a live Review once. Loss of access or exit while suspended removes the view locally. Unconfirmed tickets can remain until expiry.

## Repeat the offline checks

Check `python3 scripts/local-heavy-work.py status` first. Use the [guarded archive](../2026-12-19-dearbuild/combined-checks.md) and [reserved picker procedure](reserved-picker-journey.md#reproduce-locally). Run the archive script under `python3 scripts/local-heavy-work.py run typecheck nice -n 18`. Archive the staged tree with both test directories. Use an empty temporary home and the canonical checkout's installed dependencies. Keep both Prisma packages private. Check the sole exact generator, schema, CLI, client generator and resolved output paths before each validation and generation. Generate only the candidate and legacy clients inside the archive. Keep automatic cleanup. Disable GPU for the existing Chrome tests in the temporary copy, including `library-browser.ts`.

Use the offline fetch blocker in the archive. Run the following in zsh with `set -e -o pipefail`.

```zsh
echo '{"extends":"./tsconfig.json","include":["app/(main)/_review/*.ts*","app/api/build/product-memory/route.ts","app/api/build/review/route.ts","lib/build/review-*.ts","tests/dearbuild-ingress/delivery/*.ts*","tests/dearbuild-picker/review-*.ts*","tests/dearbuild-picker/library-reopen.*.ts*"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-timeout=150000 --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-ingress/delivery/{saved-pin,reserved-picker,reserved}.browser.test.ts \
  tests/dearbuild-picker/{library-reopen,review-handshake,review-host-signals,review-note-transport,review-page-entry}.browser.test.ts \
  lib/build/{review-launch-http.db,review-reserved-note.db,review-note-history.db,review-history-api.db,review-document-binding.db,review-note-transaction.db,review-grant.db,review-authority.db,review-launch.db,review-page-entry.db,review-note}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
```

## Evidence boundary

The [Chrome journey](../../tests/dearbuild-ingress/delivery/saved-pin.browser.test.ts) seeds a synthetic saved observation directly in disposable PostgreSQL on a private Unix socket. It uses the actual Product memory session, owner POST, render service, launch-only Review handler, Library browse controls and read-only view. A loopback TLS fixture simulates Clerk, framework headers, forwarding, release evidence, host signals and document authorization. Selected Studio dependencies are substitutes.

Trusted same-origin scripts and timely host notifications remain prerequisites. Neither HTTP nor a browser marker can prove uninterrupted remote access or current release identity. The test excludes production sign-in, Caddy, public traffic, full application hydration, capture through subsequent reopen, physical devices, other browser engines and deployment.

## Local results

**All 359 focused tests passed with zero failures and zero skips.** Strict targeted TypeScript 5.9.3 and Git whitespace checks passed.

The new journey passed 14 scenarios and the enclosing database and network checks. The staged code and test tree was `50822a7348f004a70a113b4a8ba01c1c3cb45f88`. The run used Node 26.6.0, Chrome 159.0.8154.108, Prisma 6.19.2 and PostgreSQL 17.10. Both private schemas retained the existing required-field `SetNull` warning.

- Enter opened the reserved Library. The saved point stayed at 30% across and 65% down **Add source** after a rename and resize from 1280 × 844 to 390 × 844. Clicking the marker left the ordinary dialog closed.
- The owner port sent the exact selection once. Window messages contained only handshake fields. Request, console, DOM and storage checks found no private note data outside the owner read. No Note request occurred.
- A duplicate control required reattachment. Removing the duplicate, closing Review and reopening the detail did not reset the result.
- Revoked membership, stale document evidence, a different ID, changed coordinates and excess coordinate precision prevented transfer. Replacing the opener at the same URL, changing the choice, replacing and restoring the render ID or changing Location invalidated a delayed owner reply.
- A second attempt disposed of the first receiver while its history response was still pending. Only the second Library displayed the marker. Access loss during the final Check prevented display after transfer.
- Overlapping pauses hid the marker. Recovery required another owner read and Check. Escape restored focus and sent one End. The ticket and protected session cookie disappeared. Exit during a suspended recheck sent no End.
- The single seeded note and Build controls stayed unchanged. No map entry, job, conversation, memory event, filing, guidance permission, review, consent or routing record appeared.

The first run pressed Enter before preparation finished. The fixture now waits for the enabled control. The denial cases also exposed an unnecessary Cancel after Issue and delayed document disposal during an owner read. The handoff now stops reservation cancellation after Issue and releases document evidence immediately on abort.

## Combined verification

Local candidate `839823c9` includes the handoff from `683ef323` at `2052ce69`. All 197 checks passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. Chrome ran with GPU acceleration disabled in the private copy. The candidate and legacy Prisma schemas retained the existing `SetNull` warning.

Use the archive and serial test commands above with these suites. Include the Saved comments browser test and the serving evidence files in the focused compiler inputs.

```zsh
suites=(
  'app/(main)/dearbuild/saved-comments.browser.test.ts'
  tests/dearbuild-ingress/delivery/{saved-pin,reserved-picker,reserved}.browser.test.ts
  tests/dearbuild-picker/{library-reopen,review-handshake,review-note-transport}.browser.test.ts
  lib/build/{serving-review-evidence.db,review-launch-http.db,review-reserved-note.db,review-note-history.db,review-history-api.db,review-note}.test.ts
)
```

The existing capture test and the saved placement test ran separately. The placement fixture started with a stored observation. It verified that the other tab received the placement once, without the private note ID, comment or goal. An ambiguous control required reattachment for that owner session. The serving check used the real database lock in a separate server test. The browser test still used simulated launch and release evidence.
