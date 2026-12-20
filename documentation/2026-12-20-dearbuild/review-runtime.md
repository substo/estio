# Reserved Library Review on both Next listeners

**Offline only. Keep Review disabled and the [production route](../../app/api/build/review/route.ts) on null evidence.** The [test](../../tests/dearbuild-review-runtime/runtime.test.ts) builds two routes and the original middleware with stock Next. It changes no application code or server configuration.

## Reproduce

Use the task checkout on the Mac. Use the existing canonical dependencies, PostgreSQL 17 tools and Homebrew OpenSSL. Set `CADDY_BIN` to an absolute, verified local executable. See the [Caddy 2.10.2 archive digest](filing-proxy.md#local-verification). The runner downloads nothing. Leave ports 3001 and 3002 free. A failed bind stops that case. The test stops only its own children.

```zsh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 python3 tests/dearbuild-review-runtime/run.py
git diff --check
git diff --cached --check
```

The [runner](../../tests/dearbuild-review-runtime/run.py) archives the Git index. Stage test edits before running it. It follows [combined checks](../2026-12-19-dearbuild/combined-checks.md) with one current client. It checks the sole generator and private paths before validation and generation. Only Prisma packages are copied. Other dependencies are read through links. Focused strict TypeScript precedes the small build. PostgreSQL listens only on a private Unix socket.

The default run requires Caddy. It copies the Estio POST matcher and port rule into private loopback configurations. It uses HTTP/1.1 over TLS, Estio Host and SNI, and a fresh one-day certificate. Admin, automatic HTTPS, relay routes and tenant lookups stay off. Normal TLS requests omit forwarding headers. One negative control supplies a caller port to the closed route. Another supplies conflicting ports to the corrected matcher.

For a separate direct listener check, append `--listener-only` to the gated Python command. This client simulates upstream host, scheme and port on loopback HTTP. It also checks the generated configuration text. It cannot verify Caddy behavior. Neither mode edits headers at the handler.

## Evidence and limits

The direct run exercised both listeners on the reviewed base `52b7be6e`. The initial task lacked a local Caddy executable. The [combined HTTPS run](#combined-https-run) below completes that check. The [previous proxy checks](saved-comments-proxy.md) found no added port for Review. The [current template](../../Caddyfile) lists only filing and Product memory.

| Direct listener input | Observed result on each slot |
| --- | --- |
| Review disabled, public port present | Middleware returned empty 404 before route dispatch. |
| Review enabled, public port present, production POST | Begin, Cancel and Collect returned empty 403. No reservation appeared. |
| Public port absent | Next supplied the slot number. [reviewPostInput](../../lib/auth/dearbuild-review-http.ts) rejected Begin in middleware with 404. |
| Caller supplied 443 on the closed route | The request reached the production POST and returned 403. The port alone proves no provenance. |
| Port 443 only on Review | Begin returned 204. [reviewNavigation](../../lib/auth/review-navigation.ts) rejected the Library form before the admission reader. The reservation remained available for Cancel. |
| Port 443 on both exact POSTs | Begin and Cancel returned 204. A fresh launch completed render, Collect, Issue, Exchange, Check, Note, exact retry and End. |

The [fixture](../../tests/dearbuild-review-runtime/runtime.fixture.ts) uses synthetic Clerk and real Next request context. The production Studio check needs a merge receipt bound to the fixture database and migration. The test checks its synthetic seed before writing that private receipt. It loads the real erasure readiness function and empty tables from migrations. A missing receipt and an installation without recovery evidence each blocked Begin.

The Library route supplies a synthetic saved-sources view. It reads the exact form and calls the real [reservation service](launch-reservation.md) with resolved Studio access. Only the public render ID leaves the route. The [observer](../../tests/dearbuild-review-runtime/ingress.fixture.ts) sees the upstream request before Next. The [readers](../../tests/dearbuild-review-runtime/evidence.fixture.ts) use a separate locked admission row, rendering record and capture. The test prepares the capture from the exchange and draft before Note. The real [handler](reserved-note-http.md) receives the unread request.

### Local run

The staged code tree `d6a46c75d8ecce6b21b8756261ac9e8963738137` passed **12 tests with zero skips** in listener mode. Only this guide changed afterward. The run used Node 26.6.0, Next 15.5.10, Prisma 6.19.2 and PostgreSQL 17.10. Prisma retained the existing required-field `SetNull` warning. Focused strict TypeScript and Git whitespace checks passed. All five existing Caddyfile contracts passed separately. OpenSSL generated a local certificate with the expected host.

Both slots rejected an incorrect form, a one-microsecond publication change, replay, stale capture, wrong session binding and changed Note bytes. The retry returned the original database timestamp. Each slot stored one note. End cleared the session and blocked another retry. No job, conversation, memory event, filing, consent or routing record appeared.

## Next implementation

The verified proxy experiment extends the existing canonical port rule to the two exact POST targets. The intermediate variant adds Review alone. Do not treat either variant as public ingress proof. A future adapter must reject duplicate fields, aliases and transformed targets before normalization. It must bind the original request to the actual initial saved-source render.

Require independent tab and capture verification, real Clerk checks and a [deployment lock](review-delivery-path.md) through commit. The test excludes browser gestures, popup delivery, live identity, public edge behavior, cutover, recovery and production log controls. Never use the fixture key, receipt or evidence files outside this isolated run.

## Combined HTTPS run

The local candidate at `0091320e` includes the fixture from `a6d97d74`. The first HTTPS run passed the configuration check and failed the 11 remaining checks. An isolated echo listener reproduced the problem. The Node client sent the Estio server name. With only HTTP/1.1 enabled, Caddy 2.10.2 reported an empty TLS server name to the matcher. The matcher withheld the public port. Offering HTTP/1.1 and HTTP/2 restored the expected name and port. The client continued to use HTTP/1.1. Only the fixture configuration changed.

Staged tree `ee25946929c2eab31483adf6fbb2db5bf44b029b` passed **12 TLS checks with zero skips** and focused strict TypeScript. The test used the [verified archive](filing-proxy.md#local-verification) in a private folder. Both web slots rejected requests when Review was disabled or independent evidence was absent. All five existing Caddy contracts also passed.

With the current matcher, neither exact POST receives the verified public port. Adding only the Review endpoint let Begin succeed. The Library render still failed. In the two-path test, both slots completed the launch, saved one note, recovered its receipt and ended the session. The client sent conflicting port values in a separate check. Caddy replaced them with a single verified value on the test route.

The two-path matcher exists only in this test. The application still supplies no live evidence. The test uses simulated sign-in, a synthetic Library render and simulated capture. It does not verify HTTP/2 requests, Cloudflare, actual Studio pages, live credentials or production routing.
