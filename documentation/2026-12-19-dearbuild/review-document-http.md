# DearBuild Review · Initial document exchange over HTTP

**Local candidate only. Keep Review disabled.** Branch `t3/review-document-http-integration` starts at `905aea28f47186eb758669cdb10fe63384c9210a`. The [application POST](../../app/api/build/review/route.ts) still passes `null`. It cannot exchange a document reference or save a note. Leave both [Review settings](review-endpoint.md) unset.

## Browser contract

Use the [original Library render](review-document-binding.md) and the [two-tab handshake](review-handshake.md). This change supplies only the server adapter. The browser has no document transport yet.

1. Keep the 64-character lowercase hex reference in the original receiver's memory. Generate an independent 32-byte random tab proof as lowercase hex. Send only the following commitment as the Issue proof through the verified port. Use UTF-8 and lowercase hex for the digest.

   ```text
   SHA256("dearbuild.review.document.v1:" + reference + ":" + proof)
   ```

2. Follow the [existing POST contract](review-endpoint.md#browser-contract-for-32c2) for the path, same-origin fetch, headers, Location and protected cookie. Send exactly `{"routeTemplate":"/studio/library"}` for Issue, Exchange, Check and End.
3. On Exchange only, send one `X-DearBuild-Review-Document` with that exact reference. Use the original tab proof and Issue selector. Leave the host-only grant cookie to the browser. Never send the reference on Issue, Check, End or Note.
4. Accept only the empty private 204. Exchange replaces the selected cookie with a 600-second Secure, HttpOnly, SameSite=Strict session at `/api/build/review`. Erase the reference after the attempt. Require a fresh Check before use. Keep the original proof and selector private for subsequent actions.
5. Reject redirects, stale results and responses after cancellation or identity changes. Start a new launch after any uncertain exchange. Never retry without the reference or substitute the commitment for the proof. A failed response can leave the grants spent.
6. Follow the [note contract](review-note-http.md) for explicit Save and retry. Preserve the exact prepared bytes and event ID after an uncertain response. Retry only on explicit request under the same verified capture. Never infer write permission from a Check.

Keep references, proofs, commitments, selectors, cookies, correlation values, tenant data and bodies out of URLs, logs, traces, analytics and shared storage. Never echo the reference. Check proxy and framework header handling before activation. Fetch can normalize whitespace and intermediaries can collapse duplicates before application code sees them.

## Server contract

The [middleware](../../middleware.ts) and [handler](../../lib/build/review-post.ts) share the [input check](../../lib/auth/dearbuild-review-http.ts). The check rejects aliases, joined values, incorrect length or case, and the header on any other action. The handler also compares the original request with Next's ambient headers. Missing headers remain possible at middleware because ordinary Exchange has no reference. Only the server selects the protocol.

| Server argument to `handleReviewPost(request, evidence)` | Issue and Exchange | Note |
| --- | --- | --- |
| `null` | Existing session-only grant. Reject any document header. | Deny before reading the body. |
| Complete [ReviewPostEvidence](../../lib/build/review-document-evidence.ts) | Bind the Issue commitment to the selector under a separate grant label. Require the reference on Exchange. | Require the selected document session and matching observations on every sample. |
| Incomplete reader pair | Deny. | Deny. |

Use the same mode for Issue and Exchange. This prevents a second server in session-only mode from redeeming a document grant with the commitment itself. Check and End keep the original session proof rules. The [authority service](../../lib/build/review-authority.ts) checks the original reference during Exchange and consumes both grants in one transaction. Failure never selects another exchange. Denial sets or clears no cookie. Disabled requests return an empty 404. Handler failures return an empty 403.

Supply only trusted, request-local, read-only evidence readers. Return null on uncertainty. Do not cache samples, read the body again, issue grants or supply a replacement authorization check.

- `readServing(scope)` independently identifies the responding artifact and active route. Return exactly `{ origin, routeTemplate, view, serving }`. Refresh this evidence during Exchange and every opening check.
- `readLiveView(request, sessionBinding, scope)` independently verifies the same live document, tab, session and visible saved-source view. Return exactly `{ origin, routeTemplate, view, captured }`. Reject navigation, restoration or replacement. The original request body is already consumed. The private correlation can precede ticket validation. Treat it as sensitive and unverified.
- Both readers receive a frozen server scope. Require `https://estio.co`, `/studio/library` and `saved-sources`. Use the [strict publication format](../../lib/build/release-publication.ts). Match revision, build ID, fingerprint, slot and exact UTC publication string. Preserve microseconds.

The handler snapshots each live observation. It calls `readLibraryReviewOpening` with the original request, private correlation, transaction scope and independent serving reader. That check reconstructs the session and compares fresh serving observations with its opening digest. The live publication must match too. An ordinary session has no opening digest. The [note transaction](review-note-transaction.md) retains its own lock, authority checks, repeated samples and exact receipt lookup.

## Local verification

**187 tests passed with zero skips.** Strict targeted TypeScript and Git whitespace checks passed. Node 26.6.0 and Prisma 6.19.2 used disposable PostgreSQL 17.10 on private Unix sockets.

The [endpoint tests](../../lib/build/review-endpoint.db.test.ts) exercise the matcher, middleware, Next POST and injected handler in process. They use actual server-issued grant and session cookies with synthetic Clerk, Next request state and evidence. The existing offline Chrome test covers ordinary session cookies. The document cases use NextRequest. The [binding tests](../../lib/build/review-document-binding.db.test.ts) also exercise concurrent launches, expiry, revocation and restore.

- Crossed headers, references, proofs, selectors and cookies failed. The handler rejected omitted, duplicate, malformed and changed references, extra body fields, publication claims and protocol changes. A reader threw private values. The test observed no console calls or disclosure in the denial.
- A publication change one microsecond later during deferred Exchange commit suppressed the session cookie. Replay failed. An ordinary session could still pass Check but could not save.
- Mismatched live evidence and a matching new pair of live and serving observations both failed against the original opening. Loss of live evidence at note commit hid the receipt. An exact retry recovered the original record. Changed bytes failed. No work started.

Use the [guarded private archive](combined-checks.md) through the legacy client export in one fresh zsh process. Check `python3 scripts/local-heavy-work.py status` first. The run archived the staged Git tree with `git write-tree`. Keep both private Prisma copies, generation guards and EXIT cleanup. Run the [focused note commands](review-note-http.md#local-evidence) in that archive. Add `lib/build/review-document-binding.db.test.ts` to the same test invocation. Require zero skips.

**Remaining limits.** No real serving or live-view reader exists. Samples can miss a change that reverts between observations. Verify original ingress, private delivery, authenticated Next dispatch, duplicate rejection and log redaction at every hop. Rehearse cutover, rollback and lost responses with the real browser before activation. Follow the [ticket purge and restore procedure](review-document-binding.md#migration-and-recovery). No live requests, shared database, full build, worker, push, release integration or deployment occurred.
