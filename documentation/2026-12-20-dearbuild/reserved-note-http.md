# DearBuild Review · Reserved Library Note over HTTP

**Offline server candidate. Keep Review disabled.** The [application route](../../app/api/build/review/route.ts) still passes `null`. It cannot save a note. This change adds no production reader, middleware, setting, schema or UI.

## Server caller

Choose one protocol on the server for the whole [Library launch](launch-http.md). Pass the original unread request and request-local dependencies to [handleReviewPost](../../lib/build/review-post.ts). Use plain records with exactly these own, enumerable data fields.

| Server argument | Behavior |
| --- | --- |
| `null` | Plain sessions only. |
| `{ readServing, readLiveView }` | Original initial GET document flow, including its publication-only Note checks. |
| `{ mode: "reserved", key, read }` | Reserved launch, Check and End. Reject Note before reading the body. |
| `{ mode: "reserved", key, read, note: { readAdmission, readCapture } }` | Same reserved flow with generation-bound Note verification. |

Use the [dedicated 32-byte secret KeyObject and launch reader](launch-reservation.md#evidence-and-keys). Supply both [independent Note readers](reserved-note.md#independent-proof) together. Omit the entire `note` field for launch-only use. A present but empty, partial or mixed pair blocks the whole request. Credentials and headers can disqualify a request. They never select a protocol. Never fall back after failure.

1. Complete Begin, the original saved-source render, Collect, Issue, Exchange and Check. Keep both hosts, the tab, the active session and the selected Studio Location current. Check alone gives no write authority.
2. On explicit Save, follow the [Note POST contract](../2026-12-19-dearbuild/review-note-http.md#browser-contract-for-the-later-editor). Send the original selector, receiver proof and selected session cookie. Send only the prepared UTF-8 JSON, up to 65,536 bytes. Omit the document reference, seed and all evidence claims.
3. Verify original ingress, generation and serving publication independently. Lock admission for share on the supplied transaction through commit. Use a fresh generation on each opening, including rollback. Preserve publication microseconds.
4. Verify the original tab, view, session correlation and prepared bytes from independent capture state. Never derive that state from the incoming Note. Keep both readers local and read-only. Return null on doubt.
5. Accept only private, no-store 200 JSON with the original `eventId` and UTC `recordedAt` in milliseconds. Note sets no cookie or selector. The disabled handler returns empty 404. Denials return empty 403. Middleware can refuse earlier.
6. A lost response can follow commit. Retry only on explicit request with identical bytes and the original live authority and capture. Ignore late replies after any context change. Send End on exit while authorized. A receipt confirms storage only.

Keep headers, secrets, correlations, note content and errors out of logs, caches and traces. Drain old tickets before changing protocols. Follow the [restore and purge procedure](launch-reservation.md#storage-expiry-and-recovery).

## Limits

The [HTTP fixture](../../lib/build/review-launch-http.db.test.ts) runs real middleware, the injected handler, the render service and PostgreSQL transactions. Clerk, Next request context, ingress, publication, admission locking and capture are synthetic. No browser submitted a form. No live proxy rejected raw duplicate or transformed inputs. HTTP alone cannot prove visibility or continued presence through commit. A session snapshot can miss later revocation. Production still needs independent capture verification and a [deployment lock](review-delivery-path.md#provenance-and-deployment-before-writes) across every switch and recovery path.

## Local verification

Follow the [launch HTTP checks](launch-http.md#local-verification) with the staged tree and the [private path guards](guidance-consent-storage.md#local-checks). Use only the default candidate and legacy outputs from the [combined checks](../2026-12-19-dearbuild/combined-checks.md). Use a clean environment and an empty temporary home. Verify the sole generator, exact outputs and unlinked private Prisma paths before each validation and generation. Include the Product memory route in focused strict TypeScript. Add `review-reserved-note.db`, `review-history-api.db` and `review-note-history.db` to the serial test list. Block fetch and exclude Chrome by name.

The first run exposed an intermittent [plain session fixture](../../lib/build/review-document-binding.db.test.ts) failure. Its random selector could set the reserved bit. The test now obtains both credentials through the session-only HTTP handler.

**232 tests passed. Zero failed or skipped.** Staged tree `0a0dab1a6f17a61a296b56d28a338d0a821ef9c7` passed focused strict TypeScript and Git whitespace checks. Only this evidence changed afterward. Node 26.6.0 used disposable PostgreSQL 17.10 clusters on private Unix sockets. Both private Prisma 6.19.2 schemas retained the existing unrelated `SetNull` warning.

The test interrupted delivery after commit. An exact retry returned the original database timestamp. A competing End blocked another retry. The owner read the single original note after End with Review disabled. No job, conversation, memory event, filing, consent or routing record appeared. The checks also covered stale captures, same-publication generation changes, a one-microsecond publication change, wrong credentials, mixed protocols, forbidden headers, session changes and interruption before commit.

## Combined handler verification

Local candidate `52b7be6e` includes the handler and the reserved HTTP test from `330fe69f`. Both branches changed the same ordinary session test. The candidate kept the [earlier fix](launch-http.md#local-integration-with-the-existing-browser-and-note-services) at `994e232f`. Both versions obtain the selector and session from the HTTP handler. This version also checks the selector range explicitly.

All 272 tests passed with zero skips. The combined run used the server suites above, included the offline Chrome case and added [browser note transport](../../tests/dearbuild-picker/review-note-transport.browser.test.ts). Focused strict TypeScript and Git whitespace checks passed. The reserved save used simulated capture evidence. The browser test covered the original document protocol. This run did not verify a reserved browser save through the production proxy.
