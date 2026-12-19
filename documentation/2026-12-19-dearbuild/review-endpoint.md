# DearBuild 3.2c1 — Library Review POST

**Local server candidate. Keep Review disabled.** Branch `t3/dearbuild-review-endpoint` started at `50b208ad745d1a6872790dacc45df876ccd5cfc1`. No client, picker, membership, migration, worker or deployment change accompanies this endpoint.

The [middleware](../../middleware.ts) and [handler](../../app/api/build/review/route.ts) both require `DEARBUILD_REVIEW_ENABLED=1` and `DEARBUILD_REVIEW_ENVIRONMENT=production` exactly. Neither setting has a default that enables Review. The [HTTP checks](../../lib/auth/dearbuild-review-http.ts) can only refuse a request. Each action calls the unchanged [grant service](review-grant.md) once with the original request.

The [authority checks](review-authority.md) require the original, non-impersonating Estio platform administrator and Clerk session. They also require explicit pilot membership, registered origin and edition, and current Studio access at the selected Location. Both pilot roles, OWNER and REVIEWER, retain their existing Review rights. DearBuild still opens without a Location. Review cannot select or create one.

## Browser contract for 3.2c2

1. Start only from an explicit Review action on `https://estio.co/dearbuild`. Open a new first-party tab at exactly `https://estio.co/studio/library`. Never use a query, fragment, window name, shared storage or broadcast to carry launch data.
2. **Implement and test the destination handshake before enabling issuance.** Check both exact origins, window references, live paths, signed-in context and current Location. Use a fresh challenge and a dedicated, one-use message channel with a short timeout. Reject unsolicited, stale, redirected, framed or navigated peers. Use an exact target origin. Verify the destination again before exchange and loading Review. An HTTP Referer can be supplied by same-origin code. It proves neither a click nor the visible page.
3. Generate 32 random bytes with Web Crypto in the intended Library tab. Encode them as 64 lowercase hex characters. Send the proof and current tenant to the verified launcher only for issuance. Keep both in memory. Return the server's launch selector only to that same waiting tab. Discard launcher state and close the channel. The receiver must retain its own proof. Never reconstruct it from a cookie or selector.
4. Send one same-origin fetch per action. Use `POST /api/build/review`, `mode: "same-origin"`, `credentials: "same-origin"`, `redirect: "error"`, `referrerPolicy: "same-origin"` and `cache: "no-store"`. Use `Content-Type: application/json` and exactly `{"routeTemplate":"/studio/library"}`. The existing UTF-8 reader rejects duplicates, extra fields and bodies over 64 KiB.
5. Supply one `X-Studio-Tenant` matching the active Location cookie, one `X-DearBuild-Review-Proof` and one `X-DearBuild-Review-Action`. Supply `X-DearBuild-Review-Launch` only after issuance. Never supply a bearer, ticket header, identity override, URL or project selector. Require browser Fetch Metadata values `same-origin`, `same-origin`, `empty` for Site, Mode and Dest.

| Action | Exact same-origin Referer path | Launch header on request | Empty 204 result |
| --- | --- | --- | --- |
| `issue` | `/dearbuild` | Omit | Read the new 32-character lowercase hex selector from `X-DearBuild-Review-Launch`. The browser receives a 30-second grant cookie. |
| `exchange` | `/studio/library` | Original selector | Consume the grant once. Replace that cookie with an independent 600-second session cookie. |
| `check` | `/studio/library` | Original selector | Verify the session before loading Review. No renewal or write authority follows. |
| `end` | `/studio/library` | Original selector | Delete only this session. Expire only this launch cookie. |

Treat every other result, missing selector or transport error as denial. The handler returns an empty 404 when closed and an empty 403 on failure. Middleware can reject earlier. Responses use private, no-store caching. No denial sets or clears a Review cookie. This prevents a losing exchange or wrong tab from deleting the winner.

## Boundaries and recovery

- The server generates an independent random 128-bit selector. It binds the selector and proof together with a versioned SHA-256 digest for the service's tab input. The selector alone grants no access. A party with both values in the same authenticated browser can act as that tab. This protocol cannot protect against compromised same-origin scripts.
- Only `Set-Cookie` and `Cookie` transport the grant and session secrets. Each launch uses one host-only `__Secure-DearBuild-Review-<selector>` cookie with `Secure`, `HttpOnly`, `SameSite=Strict` and `Path=/api/build/review`. Cookie paths include descendants. Middleware blocks those paths. Keep the entire subtree reserved. Database time controls expiry even if a response arrives late.
- Reject ambiguous active Location, Clerk session and Review cookies before a framework map can collapse duplicates. Require ASCII cookie headers of at most 8,192 bytes. Reserve space for the new cookie. Accept at most eight visible launches. Serialize issuance across cooperating tabs. Concurrent requests can see the same old cookie jar. The server applies this limit to each request. An overfull jar fails closed until cookies expire.
- On exit, send End once while authorized. Clear local state even on failure. Stop on logout, navigation, history restoration, account or Location change, expiry or denial. Invalidate pending callbacks so late results cannot reopen Review. Never retry a write automatically. Start a fresh launch after any uncertain exchange. A committed grant remains spent. Orphan sessions expire. A request cannot see a Clerk revocation that has not reached it.
- Disable both entry points and drain requests before rollback. Disabling the switch does not revoke existing rows. Follow the [ticket purge and restore procedure](review-grant.md#binding-and-recovery) before reopening. Preserve membership and product history. Future feedback writes must authorize and write in the same guarded transaction.
- Before activation, verify Clerk cookies and logout, HTTPS forwarding on both Next ports, middleware header handling, redirects, release identity and normal sessions without Review code. Check proxy and framework normalization of duplicates, dot segments, empty queries and trailing slashes. The existing Next redirect can run before middleware. Never follow redirects. Exclude request bodies, cookies, proofs, selectors and tenant headers from logs, errors, traces and analytics at every hop.

## Local verification

Used the [guarded script](combined-checks.md) with both private Prisma 6.19.2 clients and EXIT cleanup. The [endpoint fixture](../../lib/build/review-endpoint.db.test.ts) calls the real matcher, middleware and POST with simulated Clerk and Next request state. It uses disposable PostgreSQL 17.10 on private Unix sockets. Chrome 159.0.8154.108 intercepted all requests offline. The fixture supplied Host and Fetch Metadata at interception. Chrome supplied Origin, Referer and actual cookies for two tabs. The test inspected outgoing requests and verified HttpOnly visibility at the cookie path.

The focused suite covers disabled gates, wrong hosts and paths, duplicate inputs, two launches, replay, concurrent exchanges, interrupted delivery, failed commits, session and scope changes, profile deletion, membership revocation, expiry and error privacy. It excludes live Clerk, full Next dispatch, the destination handshake, production proxies, shared data and a full build.

**119 tests passed with zero skips.** Node 26.6.0 ran these commands inside the isolated archive after guarded generation. A temporary preloader blocked network fetches. Strict TypeScript passed for the middleware, Review route, Review modules, DearBuild and host routing tests and their imports. Git whitespace validation passed.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-endpoint.db,review-authority.db,review-grant.db,access,operator-recheck.db,project-access.db}.test.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy,active-location-policy,host-brand,request-origin-policy,tenant-context,estio-public-site-policy}.test.ts \
  lib/studio/{route-context,access-policy}.test.ts
echo '{"extends":"./tsconfig.json","include":["middleware.ts","lib/auth/dearbuild-*.ts","lib/auth/host-routing-policy*.ts","lib/build/review-*.ts","lib/build/test-postgres.ts","app/api/build/review/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```
