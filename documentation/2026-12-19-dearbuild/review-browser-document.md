# DearBuild Review · Exchange the original Library document in the browser

**Local candidate only. Keep Review disabled.** Branch `t3/dearbuild-browser-document-exchange` starts at `667902f54ae57307d6c5e4031b4da2d0ee2ccb77`. The [server adapter](review-document-http.md) from `fc5f14e1` is local commit `180e2b401a761e2f6a362d50cf0e0e2a0bcd7f80`. The [application route](../../app/api/build/review/route.ts) still supplies null. The application pages have no document delivery or note connection.

## Browser contract

Keep the existing launcher and [two host checks](review-handshake.md). Ordinary callers still use `receiveLibraryReview(host, ready, suspensionChanged?)`. Their proof, messages, requests and Check/End interface stay the same.

For notes, call the [receiver](../../lib/build/review-handshake.ts) once in the original Library tab.

```ts
await receiveLibraryReviewWithNotes(host, ready, suspensionChanged, takeReference());
```

- Keep the original three arguments in order. Pass `undefined` for an unused suspension callback. Pass the original 64-character lowercase hex string as argument four. Use a one-time reader that clears its own copy synchronously. A missing or malformed value ends this attempt before Issue. The optional argument lets older callers compile. They cannot open the editor without it.
- Library generates its own random 32-byte proof. It hashes the exact UTF-8 input `dearbuild.review.document.v1:<reference>:<proof>` with SHA-256 and encodes the digest as lowercase hex. It checks both hosts again. The verified port carries the commitment, challenge and tenant. The launcher sends the commitment as the Issue proof. Neither the reference nor the original proof goes to the launcher.
- Exchange alone carries `X-DearBuild-Review-Document`. The receiver releases its reference after starting the request, on abort and on return. It clears the digest input buffer. JavaScript cannot guarantee erasure of immutable strings or browser network buffers. The selector and original proof stay private for Exchange, Check, Note and End. Chrome manages the protected cookie.
- Require direct, empty, private, no-store 204 responses for Issue, Exchange, Check and End. Reject echoed document headers. Follow the [receipt rules](review-note-transport.md) for Note. A failed or uncertain Exchange requires a new launch. The server may already have spent both grants. Never retry as an ordinary session.
- The receiver calls `ready(review, access, bindSave)` only after a fresh Check. Subscribe to abort immediately. Preserve the [pause rules](review-revalidation.md) and the existing per-capture save binding. Each explicit save or retry requires a fresh Check. A Check alone cannot authorize a note.

## Migrate the picker fixture

1. In the [offline transport test](../../tests/dearbuild-picker/review-note-transport.browser.test.ts), use a separate original response for every Library popup. Supply no reference to DearBuild. The controlled-response tests generate independent random values. The database test uses an active synthetic Clerk session, the intercepted navigation and the real selected Location cookie. It supplies missing forwarding and Fetch Metadata in process.
2. Call `authority.openLibraryReviewDocument(page, readInitial)` during that simulated Library GET. Use the actual authorized page facts and matching synthetic rendered and serving publications. Call `.take()` once. The test puts the value in a lexical binding inside a private, no-store response. It removes the test script before the bundle runs. This simulates delivery only.
3. In the [React fixture](../../tests/dearbuild-picker/review-note-transport.test.fixture.tsx), pass `takeReference()` as argument four. Keep `ready`, the editor, capture identity, suspension callback and explicit retry unchanged. For controlled responses, return `Cache-Control: private, no-store` on all successful actions. Return a launch selector on Issue only.
4. Replace the former single note callback and ordinary Issue/Exchange route calls. Forward **every** intercepted Review action through the matcher and middleware to `handleReviewPost(req, { readServing, readLiveView })`. Keep the browser's cookie jar and original request bytes. Return the actual response headers, status and body. Use the exported POST separately to verify that an unconfigured save still fails before body consumption.
5. Supply `{ origin, routeTemplate, view, serving }` from `readServing(scope)`. Supply `{ origin, routeTemplate, view, captured }` from `readLiveView(request, sessionBinding, scope)`. Check the original consumed request and current scope. Keep the private correlation inside the test. Preserve the entire publication, including the UTC microseconds. Never read the note body twice.

## Next page connection

Follow the [initial page gate](review-page-entry.md), [stock Next ingress proposal](review-ingress.md), [document service](review-document-binding.md) and [HTTP evidence contract](review-document-http.md). Verify the raw request at the first trusted hop and the original rendering artifact first. Stock Next alone cannot supply this evidence. Deliver one reference privately to the eligible, uncached Library receiver. Do not copy the synthetic script into the application. Exclude ordinary visits, redirects, prefetch, client transitions, restoration and reused responses. Keep secrets out of page props, persistent storage, URLs, telemetry and logs.

Provide independent, request-local serving and live-view readers before changing the route. Select document mode on the server for both Issue and Exchange. Reject uncertainty instead of switching protocols. Verify the same saved-source view, publication, tab and session on each sample. Recheck both hosts, abort, suspension, session and publication after asynchronous picker loading. Bind the original capture once. Withdraw a stale capture permanently. Preserve a matching paused draft. Resume without sending. End on deliberate exit and discard local state on abort.

## Offline evidence

**260 tests passed with zero failures and zero skips.** The run included 23 transport cases. Strict targeted TypeScript and Git whitespace checks passed. The script removed the isolated archive on exit. It used Node 26.6.0, Chrome 159.0.8154.108, TypeScript 5.9.3, Prisma 6.19.2 and PostgreSQL 17.10.

The [Chrome test](../../tests/dearbuild-picker/review-note-transport.browser.test.ts) uses both live host hooks, a trusted launch click, separate documents and a fixed Library header capture. It intercepts all requests and blocks service workers. The server fixture uses disposable PostgreSQL on private Unix sockets. Clerk, Next request state, focus, document delivery and publication evidence are simulated.

- Missing or invalid input, digest failure and opener loss during hashing sent no Issue. A non-private startup response or cancellation during Exchange never opened the editor.
- The fixture independently recomputed the Issue commitment and checked each action's headers and proof. Stripping the Exchange reference, substituting a different unspent reference and moving publication forward one microsecond all failed. No session appeared. Dropping a successful Exchange left one bound session and no automatic retry.
- A lost note receipt left one saved comment. During overlapping Location reads, two explicit attempts sent nothing. After both hosts matched, Enter on **Try again** sent identical bytes and recovered the original event and timestamp. Cross-tab replay, matching new live and serving publications, and revocation after Check failed. One note remained. No job or discussion appeared.

Use the [guarded script](combined-checks.md) through the legacy client export in one fresh zsh process. Check `python3 scripts/local-heavy-work.py status` first. Keep both private Prisma copies, generation guards and EXIT cleanup. The staged code and test tree was `00f97090103e78ac4e5b76d526557158dd185a3c` before this report. Use the committed tree for reproduction. Run the following inside that archive.

```zsh
echo '{"extends":"./tsconfig.json","include":["middleware.ts","tests/dearbuild-picker/review-*.ts*","lib/build/review-*.ts","lib/build/test-postgres.ts","lib/auth/dearbuild-review-http.ts","app/api/build/review/route.ts","components/dearbuild/library-review-editor.tsx"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-picker/review-{note-transport,handshake,host-signals,editor,page-entry}.browser.test.ts \
  lib/build/{review-document-binding.db,review-note,review-endpoint.db,review-note-transaction.db,review-note-storage.db,review-grant.db,review-authority.db,review-host-gate.db,review-page-entry.db}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

**Remaining limits.** Verify authenticated Next dispatch, private delivery and disposal, proxy normalization, duplicate headers, log redaction, real release changes and physical focus transitions before activation. The picker connection and real evidence readers remain separate work. No live requests, shared database, credentials, worker, full build, push, release integration or deployment occurred.
