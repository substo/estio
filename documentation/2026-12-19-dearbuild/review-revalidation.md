# DearBuild Library Review during a tenant recheck

Local candidate only. Keep Review disabled. This updates the [host](review-host-signals.md) and [handshake](review-handshake.md) contracts after readiness. The [page gate](review-host-gate.md) and [server checks](review-endpoint.md) remain independent.

## Page integration

- Keep one [host hook](../../lib/build/review-host-signals.ts) mounted per eligible document. Use its non-null result and check `host.current()` before launch or receipt. Call the receiver only once. Keep the document owner mounted if the hook later returns null.
- Use `receiveLibraryReview(host, ready, suspensionChanged?)`. The two-argument form still works. The [handshake](../../lib/build/review-handshake.ts) still supplies `ready(review, signal)` once. The frozen review object exposes only `check()` and `end()`. Register abort cleanup first.
- The optional callback receives `true` synchronously when either host starts a required recheck. Keep the unsent draft in memory. Disable review actions and invalidate pending UI work. Keep explicit exit available. Use a synchronous flag or counter to reject old continuations across React renders.
- The callback receives `false` only after both hosts match the original account, session and Location again. A match grants no permission. Require a fresh successful Check and the serving release checks before mounting an overlay. Never reuse a previous success or automatically repeat a write.
- During suspension, `review.check()` returns false without sending a request. A Check started before suspension also returns false if its success arrives during or after the pause. A denial or request failure still ends the session. Use the abort signal for permanent cleanup. A terminal stop need not send a resume notification.
- Call `review.end()` once on deliberate exit. Exit clears local access immediately. During suspension it returns false and sends no End request. The server session can remain until expiry. A normal authorized exit still sends one End request.

## Timing and limits

The host publishes null during focus, visibility return and ordinary pageshow rechecks. Even a retained host returns null from `current()`. Its optional `revalidation.pending()` distinguishes this condition from a lost identity. The `revalidation.changes` target emits a synchronous `change` event at both transitions. A host without this extension retains the previous fail-closed behavior.

The receiver checks both pinned documents on each transition, each operation and the 250 ms poll. Each continuous suspension has a 15-second limit across both tabs. Overlapping reads and repeated events cannot extend it. Each tenant read retains its eight-second timeout. The previous sample still expires at 60 seconds from request start. The scheduled 40-second refresh can run while that sample stays current. A superseded response cannot restore readiness.

Only an established session can pause. A required recheck during handoff cancels that attempt. Never reuse an outstanding selector or initial Check. The original ten-minute session limit still starts before Exchange. Both clock checks remain active. Background throttling can delay timer callbacks.

A mismatch, sign-out, lost tab, navigation, unmount, timeout, expiry or observed revocation remains terminal. A server change can remain invisible between requests. A tenant read cannot prove that the HttpOnly selection exists. Keep authorization inside every server operation. Future note delivery must also discard stale results and require explicit retry after an uncertain write. This change adds no editor, save operation or draft storage.

## Offline evidence

**129 tests passed with zero skips.** The run covered 72 host cases, 32 handshake cases and 25 tenant, access and routing checks. Strict targeted TypeScript and Git whitespace checks passed. The run used Node 26.6.0, Chrome 159.0.8154.108, Prisma 6.19.2 and PostgreSQL 17.10.

The [React fixture](../../tests/dearbuild-picker/review-host-signals.test.fixture.tsx) uses both real client modules, Strict Mode and the Studio tenant provider. Clerk and HTTP responses are simulated. The [browser tests](../../tests/dearbuild-picker/review-host-signals.browser.test.ts) hold each tab's focus GET for 1.5 seconds and return the original match. Each run keeps the same ready session, refuses Check while pending, then permits a fresh Check and one End.

The tests cover overlapping rechecks, a superseded match, late mismatch, sign-out, expiry, unmount, exit, navigation and a closed opener. They also hold Check across suspension and recovery, deny an outstanding Check, and interrupt startup before delivery. The [existing handshake suite](../../tests/dearbuild-picker/review-handshake.browser.test.ts) includes a revocation case with intercepted Chrome requests, an in-process handler and disposable PostgreSQL on a private Unix socket.

Run the following inside the [guarded private archive](combined-checks.md) after both client generations. Use the existing dependency link only for reading.

```zsh
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
echo '{"extends":"./tsconfig.json","include":["tests/dearbuild-picker/review-host-signals*.ts*","tests/dearbuild-picker/review-handshake*.ts","lib/build/review-host-signals.ts","lib/build/review-handshake.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  tests/dearbuild-picker/review-{host-signals,handshake}.browser.test.ts lib/auth/{active-location-policy,tenant-context}.test.ts lib/studio/{route-context,access-policy}.test.ts
```

These checks use synthetic focus events and controlled clock changes. They exclude physical focus behavior, page integration, live sign-in, external requests, shared databases, editor behavior, workers, a full build and deployment.
