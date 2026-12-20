# DearBuild Review · Reserved Library picker journey

**Offline candidate only. Keep Review disabled.** Only the offline fixture calls this receiver. The application still has no approved evidence source. The live POST still supplies null evidence.

## Host handoff

1. Follow the [reserved launch contract](reserved-browser.md). Keep both host subscriptions alive. Never select a Location for Review. Use the original eligible POST render once. Cancel a pending launch on disposal. Start a new attempt after failure. Never retry a gesture or switch protocols.
2. On the exact saved-source document, retain the original opener document and the public render ID. Pin the ID, shell, saved-source view and host identity. Abort on replacement, even after a change back. Keep the target name until the handshake clears it.
3. For a reserved session alone, keep using `receiveReservedLibraryReview`. For notes, use [receiveReservedNotes](<../../app/(main)/_review/library-notes.ts>) with [receiveReservedLibraryReviewWithNotes](../../lib/build/review-handshake.ts), the render ID, document source, host, opener document, status element, ready callback and mount callback.
4. The source receives the original Library document, render ID and lifetime signal. Return null on doubt. Supply `isCurrent()`, bounded fresh `check(signal)` and a terminal `revoked` signal. Verify authorization, document, original tab and release independently. Dispose on lifetime abort. Collect and Exchange keep the private reference inside the handshake.
5. Register abort cleanup synchronously in ready. Enable deliberate exit after initial Check. Call `review.end()` once on exit. Remove the UI on abort even if End fails. An unconfirmed session can remain until expiry.
6. Mount the supplied Selection under Form with its original application shell, transport and focus return target. Keep the editor mounted during matching pauses. The [shared adapter](../2026-12-19-dearbuild/review-page-picker.md) checks the document and session around the lazy import. It forwards both suspension edges. A successful recheck sends no note.
7. Keep the binding inside the verified editor lifetime. Follow the [reserved Note HTTP contract](reserved-note-http.md). Require explicit Save. Treat a lost receipt as uncertain. Only **Try again** repeats the frozen submission after fresh checks. A receipt confirms storage only.

## Verification boundary

The [journey](../../tests/dearbuild-ingress/delivery/reserved-picker.browser.test.ts) uses Chrome through the [local TLS fixture](../../tests/dearbuild-ingress/delivery/loopback.fixture.ts), the render service and injected handler. It uses disposable PostgreSQL on a private Unix socket. It simulates Clerk, framework request state, forwarding, host signals, selected Library dependencies and document checks.

The test fixes the expected keyboard placement, comment, goal and event ID before launch. It controls one editor UUID after selection. The simulated observer derives session correlation from the successful Exchange. The capture reader uses the predeclared UTF-8 digest. Admission uses separate publication and generation samples and locks a fixture row for share. Neither reader reconstructs proof from a submitted note.

HTTP cannot establish visibility or continued presence through commit. Production still requires independent capture verification, original ingress checks and a deployment lock across switches and rollback. This run excludes Caddy, real sign-in, actual production bundles and live release changes. It uses no shared database, agent, provider, full app build or deployment.

## Reproduce locally

Check `python3 scripts/local-heavy-work.py status` first. Use the [guarded archive](../2026-12-19-dearbuild/combined-checks.md) and [reserved browser instructions](reserved-browser.md#reproduce) through the offline fetch blocker. Archive the staged tree with both test directories. Use a clean environment and an empty temporary home. Copy both Prisma packages privately. Before each validation and generation, verify the sole generator, exact outputs and real paths inside the archive. Check the CLI and client generator too. Allow only the default candidate client and the isolated legacy client. Retain the EXIT trap. Add `review-page-entry` to the temporary GPU flag list.

Run the following inside that script under `python3 scripts/local-heavy-work.py run typecheck nice -n 18 zsh` with the script path. Require zero skips.

```zsh
echo '{"extends":"./tsconfig.json","include":["app/(main)/_review/library*.ts*","app/api/build/product-memory/route.ts","app/api/build/review/route.ts","lib/build/review-*.ts","tests/dearbuild-ingress/delivery/*.ts*","tests/dearbuild-picker/review-*.ts*"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-ingress/delivery/{reserved-picker,reserved}.browser.test.ts \
  tests/dearbuild-picker/{review-handshake,review-host-signals,review-note-transport,review-page-entry}.browser.test.ts \
  lib/build/{review-launch-http.db,review-reserved-note.db,review-note-history.db,review-history-api.db,review-document-binding.db,review-note-transaction.db,review-grant.db,review-authority.db,review-launch.db,review-page-entry.db,review-note}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
```

## Local evidence

**326 tests passed with zero failures and zero skips.** Focused strict TypeScript and Git whitespace checks passed.

The staged code and test tree was `e6d981a62bd9086b05c79d5cc6d120d1c4db6318` before this handoff. The run used Node 26.6.0, TypeScript 5.9.3, Prisma 6.19.2, PostgreSQL 17.10 and Chrome 159.0.8154.108 with GPU disabled. Both private Prisma schemas retained the existing unrelated `SetNull` warning.

- At 1280 × 844, Enter launched Begin and the native Library form. Collect, Issue, Exchange and initial Check succeeded. Two more checks surrounded the lazy picker import. Enter selected the real Library header **Add source** control. The editor accepted a multiline Unicode comment and a goal.
- Explicit Save sent one JavaScript fetch for Note. The fixture lost the reply after commit. Chrome delivered that request twice in this run. An earlier test assumed a maximum of two deliveries and failed. The test now counts JavaScript calls separately and verifies every transport copy against the independently fixed bytes and receipt.
- Overlapping host pauses kept both fields. A forced submission after only one host matched sent nothing. Recovery required another session and document check. Enter on **Try again** sent the second JavaScript fetch with identical UTF-8 bytes. The event ID and millisecond timestamp matched the original insertion.
- Done sent one End. The ticket count returned to its pre-launch value. The protected session cookie disappeared. Cleanup removed the editor and marker, restored focus and allowed the ordinary Add source dialog to open.
- With Review disabled, a fresh owner session read the original note through the Product memory route. One note retained the comment, goal, placement and release. No job, conversation, memory event, filing, consent, routing inbox entry, attempt or receipt appeared.
- The ordinary GET loaded no handshake or picker. Wrong render and stale document checks stopped without fallback. Replacing the opener at the same URL during Save blocked Note. A render change and reversal also stopped the editor. Cancel during suspension sent no End.
- The handler denied a mismatched capture, a one-microsecond publication change, a new generation, revoked membership and a launch-only server. None inserted a note. The reserved session-only fixture also checks that its callback receives exactly two arguments.

## Combined verification · 20 December 2026

Local candidate `02507cda` includes the receiver from `75dda542`, the [owner paging controls](feature-comments-paging-view.md) and the [ordinary write guard](guidance-write-guard.md). The combined run passed **351 tests with zero skips** and focused strict TypeScript. Use the reproduction steps above. Include `lib/build/product-memory-api.db.test.ts` and `lib/build/feature-comments.db.test.ts` in the compiler and test inputs. Use a 150-second per-test timeout.

The first Save made one JavaScript request. The handler received two identical copies after the simulated connection loss. The explicit retry sent one more copy. All three returned the original receipt at the handler. PostgreSQL kept one note with the original placement, comment, goal and timestamp. The fresh owner request read it through the API after End. No work started.

An ordinary Library visit did not load the picker. A different opener, revoked membership or changed publication blocked saving in the fixture. The [proxy checks](review-runtime.md#combined-https-run) used a separate client. A combined browser run through both proxy slots remains open.
