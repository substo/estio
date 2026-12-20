# DearBuild 3.4b2d4b · Reviewer-reported Library saves

**Disconnected pilot only. Live saves stay off.** The [owner decision](capture-boundary.md) covers the design. The [application route](../../app/api/build/review/route.ts) still passes null. Middleware uses the closed classifier. Neither admits a report. No new setting, database migration, privilege or proxy rule is required for these tests.

## Server contract

Choose one protocol on the server before Begin. Keep that choice across processes and tabs. Never select a mode from a request, a missing dependency or a failed check. Close admission and drain old launches and tickets before any change.

1. For each Review POST, give [handleReviewPost](../../lib/build/review-post.ts) the original unread request and exactly `{ mode: "reported", key, read, note: { readAdmission, readOriginal } }`. Supply both Note readers even on launch actions. Use the existing dedicated launch key. For the initial Library form, call `renderLibraryReviewLaunch(page, { mode: "reported", key, read })`. Keep the [reserved launch wire protocol](launch-http.md) unchanged.
2. Use [servingReviewEvidence](serving-review-evidence.md) with independent ingress and responder observations for this request. Supply its `read` and `readAdmission`. Pass the transaction unchanged to the publication reader. Lock admission for share through commit. Recheck the process, generation and all publication fields after waits. Preserve the exact timestamp and slot. Check alone cannot admit a write.
3. At Node request start, call `observeReviewListener(req, res)` before Next normalization. Bind the actual Request once with `bindReviewListener(request)` at route entry. Supply `originalReviewHeaders` as `readOriginal`. It returns the bound Request and the original alternating field names and values, or null. Never reconstruct these fields from a Fetch header map. Reject duplicates and transformations before any proxy can collapse them. Exclude credentials, report fields, bodies and reader errors from logs and traces.
4. Keep the [observer](reserved-note-http.md) on `mode: "reserved"` with its independent capture reader. Never pass a report as capture. The reservation and document verifier use a separate domain for reports. Issue and Exchange use a separate grant proof. Exchange, Check, End and Note use a separate tab proof. The session verifier binds that proof into the opening digest. Renaming a cookie, stripping the report or switching readers cannot change a ticket's mode.
5. The [Note transaction](../../lib/build/review-authority.ts) retains the original account, active Clerk session, pilot membership, Studio Location, ticket and opening checks. It repeats them under lock before commit and checks delivery again. It uses [reportedReviewNoteColumns](reported-selection-storage.md) only for reports. A uniqueness conflict rolls back. Receipt lookup repeats authorization, admission and exact projection in a new transaction. Existing records stay unchanged.

## Client and combined journey

- Keep the original opener, document, saved-source view and selection current. Follow the [editor instructions](reported-selection-editor.md). Keep drafts local until explicit Save. Freeze one event ID, placement, comment, optional goal and exact UTF-8 JSON. Send no mode or provenance field.
- Before the final Check, calculate SHA-256 over UTF-8 `library-save-v1:`, the 32-character Exchange selector, `:` and the exact Note bytes, in order. Send one `X-DearBuild-Review-Report` only on Note. Its value is `library-save-v1:` followed by 64 lowercase hex digits. Use the original selector, receiver proof and protected session cookie. Keep the 65,536-byte limit. The digest checks consistency only. An authorized script can choose both inputs.
- Require a private, no-store 200 JSON receipt with only the matching `eventId` and original UTC `recordedAt` in milliseconds. No response cookie or selector accompanies a Note. A complete authorized request can commit after tab exit. A disconnect can interrupt it. Never promise completion or rollback. Offer explicit retry only in the same live editor after fresh checks. Reuse the identical bytes and event. After exit, check **Saved comments**. Never resubmit on reopen.
- For the combined test, use an isolated server-selected classifier with `reviewPostInput(request, true)` at the test boundary. Keep the application defaults closed. Test both launch modes, exit before dispatch, exit after submission, revoked access, release changes, lost replies and one exact retry. Reopen through Saved comments and Product memory as the original owner. Verify one labelled original, unchanged legacy detail and no sharing, decision, routing or work.

## Offline verification

Use the [private archive](../2026-12-19-dearbuild/combined-checks.md) and [Prisma path guards](guidance-consent-storage.md#local-checks) under `python3 scripts/local-heavy-work.py run typecheck`. Base a temporary Git index on `9f0be8a1823ca890008e46ef9812b1746fcbb6ef`. Add only the server, HTTP test and two capture fixture changes. Include `tests/dearbuild-capture` and `tests/dearbuild-ingress/delivery` in the archive. Validate and generate only the private candidate and legacy clients. Use an empty home, dummy URLs, blocked fetch and private PostgreSQL sockets.

Run strict TypeScript without incremental output on middleware, both Review and Product memory routes, the shared Review classifier, `lib/build/review-*.ts`, `lib/build/serving-review-evidence*.ts`, the PostgreSQL fixture and `tests/dearbuild-capture/*.ts*`. Use a 3072 MiB heap. Run these tests serially in the archive.

```zsh
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-timeout=90000 --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-capture/*.browser.test.ts lib/build/review-note.test.ts \
  lib/build/{review-launch-http,review-reserved-note,review-publication-admission,serving-review-evidence,review-reported-selection,review-note-transaction,review-note-storage,review-note-history,review-history-api,review-document-binding,review-grant,review-authority,review-launch}.db.test.ts
```

The [capture fixture](../../tests/dearbuild-capture/server.fixture.ts) now calls the compiled handler. It checks the source on the owner's exact detail before comparing the original fields. Its loopback server buffers the body and supplies a header map. The [HTTP suite](../../lib/build/review-launch-http.db.test.ts) tests raw duplicates separately with synthetic Node requests. Clerk, Next context, ingress and the responding artifact are simulated. These checks cannot prove visible pixels, immediate remote revocation, actual proxy behavior or a live deployment lock.

### Result

Pinned code tree `4010d05bd93b06ac35f2535f6e32a89bdd618a39` passed strict focused TypeScript and Git whitespace checks. **159 tests passed. Zero failed or skipped.** Node 26.6.0 used disposable PostgreSQL 17.10 clusters. Both private Prisma 6.19.2 schemas retained the existing required-field `SetNull` warning.

- Crossed reservation, document, grant, session and Note modes failed. Missing, duplicate, malformed and altered reports failed. A matching report could not add provenance to the body.
- A publication change during a wait and a generation change before commit blocked storage. Revocation during a ticket wait blocked a new Save and receipt recovery. A changed session in the retry transaction blocked the receipt.
- In the offline Chrome fixture, a complete Save committed after tab exit while a release switch waited. Closing admission first prevented the Save, including after rollback. An explicit retry after reply loss returned the original receipt. Each browser database held one labelled original and no downstream actions.

The first strict runs exposed an overly broad launch type and an inferred optional field in test data. The final run includes both corrections. No live sign-in, shared database, full application build, activation or deployment ran.

## Combined check with the original Chrome headers

The integration check used committed revision `3a2efc17` and the private archive procedure above. In the temporary archive, the [loopback listener](../../tests/dearbuild-ingress/delivery/loopback.fixture.ts) passed a frozen copy of Node's `req.rawHeaders` to the [server fixture](../../tests/dearbuild-capture/server.fixture.ts). For actual Note requests the fixture supplied this array plus the simulated forwarded host and protocol to the report reader. Synthetic replay cases retained their own inputs. No application or handler code changed for this check.

The first run passed focused strict TypeScript and 90 tests. One Chrome test process ended with SIGKILL after the two release lock cases. The cause was undetermined. The repeat ran only the exit and retry suites. It used the same private database for the unsent draft and the two lock cases. All eight checks passed with zero skips. Focused strict TypeScript passed again.

- Closing two filled editors before Save sent no Note and left no note, job or conversation.
- Closing admission first prevented storage, even after rollback. When Save acquired admission first, the owner recovered one labelled original after the tab closed.
- The explicit retry recovered one receipt with the same bytes. An opener or Library change during the final check stopped dispatch.

The checks used a test browser adapter, simulated forwarding and a fully buffered request. They did not exercise the application entry, a live proxy or the final browser transport. The private archive and test clients were removed.
