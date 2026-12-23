# Owner filing through stock Next.js

Local check against reviewed base `074eecc3259be2ea94e340591da01e43c8dbe686`. This updates the [owner API handoff](association-owner-api.md) for the filing POST only. Keep the public destination `https://estio.co/api/build/review-note-association`. No shared settings, proxy configuration, Review launch or capture behavior changed.

## What reached the route

Stock Next.js 15.5.10 ran in production mode on a temporary loopback port. The request used Host and forwarded host `estio.co`, forwarded HTTPS, explicit port 443, Estio Origin and same-origin Fetch Metadata. Both key states returned an empty 403 before Clerk on the reviewed base. Edge saw `https://localhost:<listener-port>/api/build/review-note-association`.

A separate scratch probe omitted only the Edge URL comparison to observe the original handler. The handler saw the same local URL and returned its private JSON 403. Edge lost a bare query delimiter and `?_rsc=x`. The handler retained `?_rsc=x` but lost a bare delimiter and a raw fragment. A pathname comparison alone cannot enforce the contract.

## Request binding

The [web observer](../../lib/ops/process-diagnostics.ts) invokes the [filing check](../../lib/auth/association-ingress.ts) before Next parses the request. It clears the previous observation on every request. It requires a loopback peer, exact origin-form POST target, single allowed header fields and explicit public authority. It stores only the listener port in Node request context and clears it on response close. No header supplies this binding.

[Middleware](../../middleware.ts) accepts the [listener candidate](../../lib/auth/association-request.ts) only with the public Host, Origin, same-origin site and matching HTTPS forwarding. Clerk must continue or rewrite to the identical URL. The [route](../../app/api/build/review-note-association/route.ts) and [owner check](../../lib/build/review-note-history.ts) independently require the exact listener URL for the observed port. Outside an observed request, only the original exact public URL can pass. The service receives the original unread request. All session, ambient header, administrator, project, membership, author, evidence and transaction checks still apply.

## Integration limits

At `4420695e`, the repository [Caddyfile](../../Caddyfile) supplied no explicit `X-Forwarded-Port`. The [subsequent filing rule](filing-proxy.md) covers the exact filing POST. When the fixture omitted it, Next supplied its listener port. Filing stays closed in that case. Verify that a trusted hop replaces client forwarding with the verified public host, scheme and port 443. Check both web ports, loopback isolation, raw header names, Clerk continuation, cookies and private responses before enabling filing. Unknown or repeated fields can close the route.

The observer establishes the exact request received by Node. It cannot establish the original TLS request before Cloudflare or Caddy, recover stripped fields or distinguish a fresh POST after a redirect. Keep `redirect: "error"` on the client. If the original target must be proven across hops, keep filing disabled until a trusted first hop validates it and supplies authenticated request-bound evidence. See [ingress limits](../2026-12-19-dearbuild/review-ingress.md). No live proxy, browser, Clerk, provider, shared database, full application build or deployment was tested.

## Pin corrections and routing feedback

On 23 December the [Next test](../../tests/dearbuild-association/runtime.test.ts) reproduced two 403 responses on the application code from `57dc2ffd0`. The owner could reach the handlers in a direct test. The actual Node observer rejected both operations before the handlers could check the owner.

The [observer](../../lib/auth/association-ingress.ts) binds each request to the listener port, exact path and selected operation. The association POST uses the following values for `x-dearbuild-routing`.

| Value | Owner action |
| --- | --- |
| Absent | Review, file or remove an assignment, or check its history |
| `pin-v1` | [Check or correct a placement](../2026-12-22-dearbuild/pin-correction.md) |
| `audit-v1` | [Read or save routing feedback](../2026-12-22-dearbuild/routing-feedback.md) |
| `v1` | Request the separately configured routing service |

The observer rejects unknown and duplicate values. The operation must still match after middleware runs. The two guidance routes reject all these markers. Each service still checks its own switch, the owner and the request body. Recording feedback gives no permission to send work.

To repeat the check from the committed checkout, run the command below. It builds only the two test routes, uses simulated Clerk and creates a disposable PostgreSQL database.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py lib/auth/association-ingress.test.ts tests/dearbuild-association/runtime.test.ts
```

The public proxy, live Clerk session and production permissions require separate verification. No switch, grant or migration changed.

The local candidate passed 136 checks across 23 files with zero skips. The production-mode Next fixture read both histories and saved one correction and one assessment. Repeating each request returned the original receipt. No job or routing attempt appeared. The original observation stayed intact. The same fixture rejected a changed or removed operation after simulated Clerk processing, an unknown or duplicate marker, missing port and access loss. It also checked the default-off responses.

The [browser fixture](../../tests/dearbuild-ingress/delivery/capture-reopen.fixture.ts) now expects the exact filing review request with the [comparison field](../2026-12-22-dearbuild/library-feature-work.md#check-a-filing-after-a-library-change). Earlier browser tests for capture expected the old body and stopped before the filing editor opened. The updated test confirmed that an owner can still open the saved placement and return to a draft.

A temporary copy of source tree `88ba024b96d7e3fcafd971597261ec234e9e4acc` also included the three files changed by [the Home shortcut](../2026-12-21-dearbuild/relay-rollout.md#full-access-verification) at `a2b2652f4`. Strict TypeScript passed on 168 inputs and imports. All 107 tests across 17 files passed with zero skips. They covered Home at 390 and 1440 pixels, release history, task approval, simulated relay recovery and the corrected Library pin. The two suites overlap. The branches remain separate.

## Local verification

Run `python3 scripts/local-heavy-work.py status` first. Use the gated private archive and three guarded Prisma generations from [owner API verification](association-owner-api.md#local-verification). Include `tests/dearbuild-association` in the archive. Include `tests/dearbuild-association/*.ts` and `lib/ops/process-diagnostics.ts` in its strict TypeScript configuration. Run the following in the same disposable archive before the existing regression commands.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-reporter=tap tests/dearbuild-association/runtime.test.ts
```

The [fixture](../../tests/dearbuild-association/runtime.test.ts) builds one route with the real middleware and owner service. Its instrumentation loads only the existing process diagnostics. It substitutes [simulated Clerk](../../tests/dearbuild-association/clerk.fixture.ts) and adds an alias rewrite. Next uses one build CPU, disabled telemetry and webpack cache, a private temporary directory and a guard against non-loopback TCP connections. The synthetic administrator, note, feature and membership exist only in disposable PostgreSQL on a private Unix socket.

The test checks the missing observer, disabled filing, enabled review, confirmation, identical retry and history. It submits a valid pending command through host, forwarding, method, override, redirect, rewrite, query, malformed target and access failures. Concurrent identical rewrites and bare-query denials share the running server. Rejected requests create zero associations. Another owner receives JSON `null`. The original owner receives revision one, retains one history entry after retry and loses access on revocation. The original observation stays unchanged.

Staged code tree `599cc22ba420e001d2e72af5d7b8895dd63a3dac` passed four runtime tests and 239 owner API and routing regressions with zero skips. Strict targeted TypeScript 5.9.3 and Git whitespace checks passed. Node 26.6.0 used disposable PostgreSQL 17.10. Prisma 6.19.2 validated and generated all three private clients. Each schema retained its existing unrelated `SetNull` warning. The pre-association reader matched the original notes. Only this evidence file changed after the run.

## Combined verification

Local candidate `960296ce` includes the request binding from `59232220`. The [inbox test](../../lib/build/routing-inbox.db.test.ts) now uses the canonical filing URL at `4420695e`. Its previous synthetic path could no longer pass the owner check. This fixture change leaves the production check intact.

All four production-mode route tests and **311 regression tests passed with zero skips** at `4420695e`. Focused strict TypeScript and Git whitespace checks passed. The pre-association reader matched the original notes.

Follow the local verification steps above. Include the [pre-inbox schema](routing-inbox.md#local-rehearsal) from `070dc1f5` as the fourth private client. Add the inbox, association, work evidence and preview tests under `lib/build/routing-*`. Include the [four offline browser suites](compare-owner-journey.md#reproduce). The temporary browser helper used `--disable-gpu`. All four schemas retained the existing unrelated `SetNull` warning. The checks used disposable PostgreSQL and simulated Clerk. The isolated route build excluded the rest of the application.

### Saved comments through the same listener

The [routing status reader](routing-owner-status.md) entered the local candidate at `eed4d56f` from `590f7573`. A temporary copy of the stock Next.js fixture included the real [Product memory route](../../app/api/build/product-memory/route.ts). Copy that route into the fixture beside the filing handler. After saving the first idea, use the same server to request the four actions below. Supply the saved event ID for each action except the recent list.

| Product memory action | Port omitted by proxy | Public port 443 | Signed out with port 443 |
| --- | --- | --- | --- |
| `recent-review-notes` | 403 | 200 | 403 |
| `read-review-note` | 403 | 200 | 403 |
| `suggest-review-note-features` | 403 | 200 | 403 |
| `read-review-note-routing` | 403 | 200 | 403 |

All four extended runtime tests passed. Each successful response used `private, no-store`. The list returned the saved event. Its status showed the current idea at revision 1, an exact feature match and unknown delivery. The test did not simulate an outbound send.

A proxy change limited to filing cannot support the complete owner flow. Verify trusted port replacement for the exact Estio Product memory POST as well. Check the [Review POST](../../lib/auth/dearbuild-review-http.ts) separately before enabling capture. Keep all existing owner, origin and tenant checks. These are local listener results. They do not establish which headers the production proxy sends.

The same archive passed **88 tests with zero skips** across the routing suites, filing API, Product memory API and owner history API. Focused strict TypeScript and Git whitespace checks passed. These checks overlap earlier suites. The two clean task checkouts remain registered for integration because their commits are unpublished.
