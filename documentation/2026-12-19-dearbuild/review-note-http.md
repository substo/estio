# DearBuild 3.4b2b — Library note POST

**Local candidate only. Keep Review disabled.** Branch `t3/review-note-http-action` started at `64b33b5e104f3de4680e719d71216ed80a7771ab`. The [Next route](../../app/api/build/review/route.ts) supplies no capture verifier. Even with both [Review settings](review-endpoint.md) enabled, a valid note request receives an empty 403 before the handler reads its body. The four session actions retain their original contract. The [handshake](review-handshake.md) still exposes only Check and End.

## Browser contract for the later editor

1. Submit only on an explicit action in the verified, top-level `https://estio.co/studio/library` tab. Keep both [hosts](review-host-signals.md) current and the original session active. Check the abort signal and context after each wait. Ignore late responses after exit or a context change.
2. Call [prepareLibraryReviewNote](../../lib/build/review-note.ts) once. Keep its event ID and exact `body` string together in memory. Send that string as the UTF-8 request body. Use the [note schema](review-note.md) with `eventId`, `comment`, optional `goal` and `selection`. The limit is 65,536 bytes. Omit wrappers, duplicate fields, credentials, identity claims and release data.
3. Inside the handshake, use `fetch("/api/build/review", …)` with `method: "POST"`, `mode: "same-origin"`, `credentials: "same-origin"`, `redirect: "error"`, `referrerPolicy: "same-origin"` and `cache: "no-store"`. Use the exact path without a query or trailing slash.
4. Send one of each header below. Leave cookies, Origin, Referer and Fetch Metadata to the browser. The browser must send the Estio origin, exact Library referrer and `same-origin`, `same-origin`, `empty` for Site, Mode and Dest.

| Header | Value |
| --- | --- |
| `Content-Type` | `application/json` |
| `X-DearBuild-Review-Action` | `note` |
| `X-Studio-Tenant` | Current authorized Location matching the explicit active Location cookie |
| `X-DearBuild-Review-Proof` | Original tab proof, 64 lowercase hex characters |
| `X-DearBuild-Review-Launch` | Original selector, 32 lowercase hex characters |

The [shared input check](../../lib/auth/dearbuild-review-http.ts) requires the selected `__Secure-DearBuild-Review-<selector>` session cookie. A grant cannot save. Keep the cookie HttpOnly and the proof and selector inside the handshake. Never place note or session data in URLs, shared storage, diagnostics or analytics.

Accept only a private, no-store 200 JSON receipt with exactly `{ "eventId": "…", "recordedAt": "…" }`. Match the prepared event ID. Require a UTC ISO timestamp with milliseconds. The server returns the original database insert time. The note response sets no cookie or launch header. An exact retry returns the same receipt. A receipt proves storage only. It grants no approval and starts no work.

The handler returns an empty 404 when disabled and an empty 403 on failure. Middleware may refuse the request earlier. Never follow redirects. A missing receipt can mean the note committed. Preserve the prepared bytes on uncertainty. Never retry automatically. Retry only by explicit request under the same verified capture and session. A changed note requires a new event. Stop Review on denial or lost authority.

## Required proof for 3.4b2c

The [server handler](../../lib/build/review-post.ts) passes the original request once to the [note transaction](review-note-transaction.md). It uses the same launch-bound proof and protected session as Check. A previous Check cannot authorize a save. Only server code can supply the verifier. Each sample receives the same request, a private session binding and the transaction's reviewer and target scope. The body has already been read. Never clone or read it again.

The binding uses HMAC-SHA256 with the session secret over a versioned label and the launch-bound tab proof. It permits correlation only. The first sample can precede ticket validation. Treat the binding as unverified and sensitive. Never persist or disclose it. Keep the callback local, read-only and free of side effects. Return null on uncertainty.

- Independently bind the authenticated original document, live saved-source Library view, tab, session and exact publication. Reject stale, restored, navigated or replaced documents. Browser headers, a build ID and the current server alone cannot establish what the reviewer saw.
- Verify the responding artifact, origin and active proxy route independently of [local release evidence](release-evidence.md). Return only the [capture contract](../../lib/build/review-note-capture.ts). Match revision, build ID, source fingerprint, slot and exact publication time including fractional seconds. Supply fresh observations after waits and before delivery.
- Resolve the race between the last observation and commit. Sampling can miss an intervening change. Rehearse cutover, rollback, repeated publication and lost responses through the real editor, proxy, authentication and Next dispatch before enabling saves.

## Local evidence

The [endpoint fixture](../../lib/build/review-endpoint.db.test.ts) used the actual matcher, middleware, Next POST export and server handler. It simulated Clerk and Next request state. Only the internal handler received a synthetic capture verifier. The existing offline Chrome case exercised the session cookies. Note tests used NextRequest in process.

- Disabling Review stopped the request in both layers. The enabled Next route denied a valid session without consuming the note. Wrong launches, ambiguous cookies, changed proofs, tenant mismatches, publication claims and malformed bodies failed.
- Capture loss during a deferred commit suppressed delivery. One note remained. A new request with the original bytes recovered the exact stored receipt. Whitespace, escaping and text changes failed. The stored digest matched the original UTF-8 bytes.
- Impersonation during a membership wait and republication one microsecond later during a ticket wait blocked inserts and retries. End and database expiry prevented further use. Jobs, approvals, conversations, decisions, nodes, edges and controls stayed unchanged.

Use the [guarded script](combined-checks.md) through the legacy client export in one fresh zsh process. Check `python3 scripts/local-heavy-work.py status` first. The run archived the staged Git tree and read dependencies from the canonical checkout. Both Prisma 6.19.2 generations used private copies with the path guards and EXIT cleanup. Run the following inside that archive after generation.

```zsh
echo '{"extends":"./tsconfig.json","include":["middleware.ts","lib/auth/dearbuild-*.ts","lib/auth/host-routing-policy*.ts","lib/build/review-*.ts","lib/build/test-postgres.ts","lib/build/operator-recheck.db.test.ts","lib/build/project-access.db.test.ts","app/api/build/review/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-endpoint.db,review-note-transaction.db,review-note-storage.db,review-note,review-host-gate.db,review-authority.db,review-grant.db,access,operator-recheck.db,project-access.db}.test.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy,active-location-policy,host-brand,request-origin-policy,tenant-context,estio-public-site-policy}.test.ts \
  lib/studio/{route-context,access-policy}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

**168 tests passed with zero skips.** Strict targeted TypeScript and Git whitespace checks passed. Node 26.6.0 used disposable PostgreSQL 17.10 on private Unix sockets. This excluded a production verifier, real sign-in, full Next dispatch, live proxies, shared data, workers, a full build, push and deployment.
