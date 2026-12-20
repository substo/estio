# DearBuild 3.4b2c1 — Bind the initial Library document to one Review session

**Keep Review disabled.** Local branch `t3/review-document-binding` starts at `cbfd3cfc81970b4fb1d923b2a2c4dd5a35debc3d`. The [server service](../../lib/build/review-authority.ts) has no application caller for these operations. The page, handshake, HTTP adapter, middleware and Next route remain unchanged. The production route still has no capture verifier.

## Contract for the initial Library response

1. Follow the [host gate](review-host-gate.md). Use only the original authorized saved-source render at `https://estio.co/studio/library`. Pass the exact page facts, complete empty query, selected Location and actual Studio access. Preserve normal Library behavior on failure. Never select a Location or change the DearBuild gate.
2. Call `openLibraryReviewDocument(page, readInitial)` once from that render. Supply a trusted server closure over this original request and rendering process. The [reader types](../../lib/build/review-document-evidence.ts) receive a frozen server scope. Keep every reader local, read-only and free of side effects. Return null if any observation is missing, old, conflicting or uncertain.
3. Each initial observation must supply `method: "GET"`, `originalTarget: "/studio/library"`, `initialDocument: true`, `origin: "https://estio.co"`, `routeTemplate: "/studio/library"`, `view: "saved-sources"`, `rendered` and `serving`. Verify original ingress before normalization, rewrites and redirects. Identify the actual rendering artifact independently. Refresh the responding route and publication on every call. Reject prefetch, client transitions, restoration and reused responses. Neither a Referer nor a later sample can supply the original observation.
4. Both publications must match the [strict guard format](../../lib/build/release-publication.ts). Preserve revision, build ID, source fingerprint, slot and exact UTC `at` string. Never round the time through a JavaScript Date. A new publication one microsecond later invalidates the match.
5. On null, omit Review. On success, call `.take()` once for a 64-character lowercase hex reference. Deliver it privately to this initial receiver only. Keep the response private and no-store. Exclude shared caches, URLs, logs, analytics, persistent storage, public headers and ordinary visits. Never expose a grant or session secret in page data. Verify confidential delivery and disposal before wiring the page.

The existing host hint remains read-only. This separate operation uses a read-authorized administrator only to mint a short-lived document reference. It checks the account, membership, origin, Location, access path and profile under lock. A document reference cannot serve as the owner's grant. Its verifier uses the grant table and 30-second lifetime with a distinct HMAC purpose. The database clock sets the deadline.

## Contract for the two tabs and Exchange

1. Preserve [both host checks and deadlines](review-handshake.md). Generate the receiver's independent random 32-byte proof as before. Keep it and the reference inside the receiver. Check the original document, opener and live identity after every wait.
2. For Issue only, send the following commitment through the dedicated port in place of the proof. Hash the exact UTF-8 string and use lowercase hex. The existing Issue adapter binds that value to its fresh launch selector.

   ```text
   SHA256("dearbuild.review.document.v1:" + reference + ":" + proof)
   ```

3. Send the original receiver proof for Exchange, Check, End and Note. Keep the selector, protected cookie and exact existing body rules. A future adapter must transport exactly one reference privately on Exchange only. The current header allowlist rejects new Review headers. Update both HTTP gates, duplicate checks, ambient header comparison and logging protections together before using a new header. Never accept a reference on Issue, Check, End or Note.
4. Call `exchangeLibraryReviewDocument(originalRequest, reference, readServing)` instead of ordinary Exchange for this flow. Supply only `origin`, `routeTemplate`, `view` and fresh `serving` in each trusted observation. The service reads the selected grant, proof and launch from the validated request. It recomputes the Issue commitment. A different receiver reference or proof cannot redeem the same grant.
5. On success, take the new session secret once into the existing HttpOnly cookie. Erase the reference. On failure, return a private empty denial. Never fall back to ordinary Exchange or retry automatically. Discard delayed results on cancellation or changed context. Require a fresh launch after uncertain delivery.

Exchange deletes both exact grants and inserts one session in the same transaction. The document verifier binds the full opening publication and the same authority as the owner grant. The session carries a private opening digest keyed by its random secret over its ticket verifier and all five publication fields. No raw reference, credential, tab proof, Location, customer content or HTTP session correlation value enters that row. A failed transaction restores both grants. After commit, lost delivery leaves both spent. Check and End retain their normal behavior. End removes the digest with the ticket.

## Contract for future submissions

Call `readLibraryReviewOpening(request, sessionBinding, scope, readServing)` inside each sample of the [note adapter](review-note-http.md). Pass the original request, private correlation and exact server scope unchanged. Never read or clone the note body again. The helper reconstructs the correlation from the selected protected session and launch-bound proof. It rechecks current authority, scope, ticket, database time and opening digest with plain reads. It takes no second session lock behind a queued End. An ordinary or restored session cannot acquire a binding from a new sample.

The result is a frozen publication or null. Hold on null. Independently verify the live document, saved-source view, tab continuity, responding artifact and active route. Compare that fresh evidence with the opening result. Keep the [note transaction](review-note-transaction.md) and its own ticket lock and repeated checks. A successful read grants no write permission. Keep the exact draft on uncertainty. Require explicit retry under the same verified capture.

**Remaining limits.** These server checks cannot prove physical visibility, browser continuity or proxy routing. The [local release reader](release-evidence.md) alone cannot establish those facts. The pilot still needs independent route evidence and synchronization across deployment and database commit. Samples can miss changes that revert between reads. Clerk can retain an earlier request snapshot. Rehearse cutover, rollback, restored tabs, lost responses and real authenticated delivery before activation.

## Migration and recovery

The [additive migration](../../prisma/migrations/20261219316000_dearbuild_review_document/migration.sql) adds one nullable digest to the existing session row. The constraint permits only a 64-character lowercase hex digest on sessions. Existing tickets remain unbound. Never backfill them. Keep ticket updates unavailable to the runtime. Check database privileges, backup, lock timing and migration state before an authorized rollout.

For rollback, disable entry and drain requests. Keep the additive schema. Follow the [mandatory ticket purge](review-grant.md#binding-and-recovery) on rollback and before opening any restored copy. Truncate only `public."BuildReviewTicket"` on the authorized recovery target. Verify zero tickets and compare the preserved notes. A data-only rewind in the same running database can revive old rows despite the database identity checks.

## Local verification

The [permanent lifecycle tests](../../lib/build/review-document-binding.db.test.ts) use simulated Clerk and Next state, synthetic publication readers, the actual Issue, Check, End and Note handler in process and disposable PostgreSQL. Exchange receives the reference as a separate server argument. No HTTP transport for the reference exists yet.

- Overlapping launches rejected crossed credentials, claims, references and proofs. Two valid grants raced for one document. Only one session opened. Copying an opening digest failed.
- Ticket and membership waits rejected stale time, revocation and republication. A deferred failure restored both grants. Changes during delivery withheld the result after commit.
- An exact retry recovered one original note. End, expiry, revoked access, an ordinary session and a recreated database blocked verification. Ticket purge preserved the original note. No jobs, discussions or memory events appeared.
- The [migration drill](../../scripts/test-dearbuild-project-migration.cjs) checked forced rollback, constraints, empty, populated, repeated and restored fixtures. The pre-document client read and drained sessions. Its new ticket had a null digest. The pre-project and current clients also passed.

Use the [guarded private archive](combined-checks.md) in one fresh zsh process after checking `python3 scripts/local-heavy-work.py status`. The run used the staged Git tree and canonical dependencies for reading only. Copy the legacy schema extraction for the base revision above as `pre-document.prisma` with output `./pre-document-client`. Include this schema in the guarded generation loop and this output in every link check. Keep private Prisma copies and EXIT cleanup. Run the following in that archive after generation and the legacy client export.

```zsh
export DEARBUILD_TEST_PRE_DOCUMENT_CLIENT="$(pwd -P)/pre-document-client"
echo '{"extends":"./tsconfig.json","include":["lib/build/review-*.ts","lib/build/test-postgres.ts","lib/auth/dearbuild-review-http.ts","app/api/build/review/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-document-binding.db,review-grant.db,review-authority.db,review-host-gate.db,review-note,review-note-transaction.db,review-note-storage.db,access,operator-recheck.db,project-access.db}.test.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy,active-location-policy,host-brand,request-origin-policy,tenant-context,estio-public-site-policy}.test.ts \
  lib/studio/{route-context,access-policy}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node scripts/test-dearbuild-project-migration.cjs --prepared-clients
```

**169 tests passed with zero skips.** Strict targeted TypeScript, migration checks and Git whitespace checks passed. Node 26.6.0, Prisma 6.19.2 and PostgreSQL 17.10 used private local fixtures. No browser, live access, shared database, worker, full build, push, release integration or deployment was involved.
