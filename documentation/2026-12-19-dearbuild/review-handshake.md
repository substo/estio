# DearBuild 3.2c2a — Library tab handshake

**Local candidate only. Keep Review disabled.** Branch `t3/dearbuild-review-handshake` started at `96d60980`. Only the [offline host](../../tests/dearbuild-picker/review-handshake.test.fixture.ts) imports the [client](../../lib/build/review-handshake.ts). No page, picker, feedback, authority, middleware, worker or configuration change is included.

## Host contract for 3.2c2b

1. Gate both hosts separately. Preserve the [server checks](review-authority.md) and [disabled defaults](review-endpoint.md). DearBuild must still open without a Location. Never change the selected Location for Review.
2. Supply a separate `ReviewHost` in each document. Its synchronous `current()` must read trusted live account, session and active Location identifiers. Return null while loading, stale, impersonating, signed out or uncertain. Use comparable, non-secret identifiers in both tabs. Never pass a token. Abort the host signal on every change, including a change back, and on unmount. An initial server snapshot alone is insufficient.
3. On the exact Estio DearBuild page, load the launcher before enabling the Review button. Call `launchLibraryReview(nativeClick, host)` in its trusted click handler. An import or other wait in that handler can lose user activation. A true result means the launcher sent the selector. Only Library can report readiness.
4. For Library, use a server-side gate on the initial full document request. Require the exact production host, Library path, same-origin navigation from DearBuild and independent signed-in pilot and Studio access. Only eligible candidates should receive a small bootstrap. Keep that decision private and uncached. Do not select candidates from an ambient Review cookie. Confirm the top-level opener and live host before dynamically importing this client. Call `receiveLibraryReview(host, ready)` once per document. A Referer is a loading hint and confers no authority.
5. Keep the picker in a separate, deferred chunk. Only the synchronous `ready(review, signal)` callback may initiate loading. Register abort cleanup first. After any wait, check the signal again and require a successful `review.check()` immediately before mounting. Ignore stale completions. Call `review.end()` once on deliberate exit while authorized. Clear the UI on abort even if End fails. Never retry a write. A future feedback operation needs its own transactional authorization.

Verify the actual Next response, preloads, client navigation, cache behavior and network requests before rollout. Ordinary visits must receive no Review client or picker. The conditional bootstrap, host subscriptions, UI, bundle measurements and live sign-in still need implementation or acceptance.

## Handoff and limits

- The launcher opens exactly `https://estio.co/studio/library` in a new unnamed browsing context. Both ends check the exact URLs, top-level windows, opener, pinned documents and live identities. Library also checks the initial navigation entry, redirect count, history length and referrer.
- A temporary function on the Library document lets both sides verify current host state synchronously across waits. The initial window messages use exact target origins, browser sources, a random hello and a fresh challenge. No window message contains the proof, tenant or selector. Library sends its independent 32-byte Web Crypto proof and tenant only through the dedicated port. The launcher serializes Issue with an exclusive Web Lock shared by cooperating tabs. It sends the selector through the same port and drops the handoff. Library closes the port and retains its own proof in memory.
- Each side has a 15-second startup deadline. Library requires successful Exchange and Check before calling ready. The frozen interface exposes only Check and End. The local ten-minute limit starts before Exchange. Checks do not renew it. Both documents must stay open and unchanged. Navigation, history changes, loss of a host or denial stop the session. A local timer also checks for a closed peer. Background throttling can delay detection. Every sensitive continuation rechecks the context.
- This pilot requires Web Locks, Navigation API support, a preserved same-origin opener and the exact referrer. Missing prerequisites fail closed. Browser navigation timing cannot attest every proxy rewrite or hidden redirect. Verify the real redirect policy, opener isolation and forwarding before activation.
- Compromised same-origin scripts remain outside this protection. The browser cannot detect server changes until the host or server reports them. A lost response or a closed tab can leave a grant or session to expire. Follow [grant recovery](review-grant.md#binding-and-recovery). Never record request bodies, cookies, proofs, selectors or identity headers in telemetry.

## Focused evidence

At `274185f6`, **63 tests passed with zero skips**. Strict targeted TypeScript and Git whitespace checks passed. Node 26.6.0 used Chrome 159.0.8154.108 and disposable PostgreSQL 17.10 on private Unix sockets. The [guarded recipe](combined-checks.md) generated both Prisma 6.19.2 clients in private package copies inside a temporary Git archive. The script removed the archive on exit. A temporary preloader rejected Node network fetches.

The [32 browser cases](../../tests/dearbuild-picker/review-handshake.browser.test.ts) used separate Chrome tabs and intercepted all traffic. They checked real request methods, URLs, bodies, headers, referrers, proof separation and the shared cookie jar. A test wrapper checked fetch options. The cases include concurrent issuers, a decoy tab, frames, a copied address, synthetic clicks, blocked opening, wrong contexts, timeout, navigation, reload, late responses, denial, expiry and exit. The timeout case shortened the timer. The expiry case advanced the wall clock.

Most browser cases use controlled responses. One forwards the intercepted requests to the real POST and grant service. It verifies two sessions, independent End and membership revocation. Chrome supplied Origin, Referer and cookies. The adapter supplied Host and Fetch Metadata where interception omitted them. Clerk, Next request state and both host callbacks used synthetic data. The separate endpoint suite exercised middleware. No full Next dispatch, live credentials, proxy, shared database, full build, release or deployment was tested.

Run inside the guarded archive after generation, with the offline preloader in place.

```zsh
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-picker/review-handshake.browser.test.ts lib/build/{review-endpoint.db,review-authority.db,review-grant.db}.test.ts
echo '{"extends":"./tsconfig.json","include":["tests/dearbuild-picker/review-handshake*.ts","lib/build/review-*.ts","lib/build/test-postgres.ts","lib/auth/dearbuild-review-http.ts","app/api/build/review/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```
