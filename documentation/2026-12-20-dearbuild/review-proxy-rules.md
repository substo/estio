# Review and Library POSTs through Caddy

Local candidate on `a1940916`. **Keep Review disabled.** The [application route](../../app/api/build/review/route.ts) still supplies null evidence. The [Library page](../../app/%28main%29/studio/%28tenant%29/library/page.tsx) has no reserved form adapter. Only the private fixture supplies a reservation reader, a render and a capture.

## What changes

The [Estio rule](../../Caddyfile) replaces caller values of `X-Forwarded-Port` with one `443` only for four exact POST targets. The connection must use TLS. Both Host and SNI must equal `estio.co`. The original request target must equal the upstream URI.

- `/api/build/review-note-association` and `/api/build/product-memory` keep their [existing scope](saved-comments-proxy.md).
- `/api/build/review` and `/studio/library` join the list. No query delimiter, escape, case change, suffix or absolute target qualifies.

The two comparisons serve different purposes. An exact-list-only experiment let a caller's 443 through on `?` and `?_rsc=test`. [Next can remove those queries](../2026-12-19-dearbuild/review-ingress.md#what-the-repository-provides). The outer matcher also strips caller ports on POSTs matching the two new paths after Caddy path cleanup, with or without a trailing slash. Only the inner exact URI comparison can add a port. No request is rewritten or redirected by this rule. Other methods, child paths and other sites keep their previous forwarding policy. A forwarded port by itself cannot prove authority.

The exact Library POST includes ordinary Server Actions. Next 15.5.10 checks Origin against the forwarded host or Host. Its action classifier uses the method, Next-Action and content type. The [forwarding guard](../../lib/ops/action-forwarding.ts), [Studio access check](../../app/%28main%29/studio/%28tenant%29/library/actions.ts), middleware and [Review navigation checks](../../lib/auth/review-navigation.ts) remain in place. The proxy does not select an action, grant permission or mark a document. Library GETs, Flight reads and filtered navigation receive no new port.

## Local checks

Used the [recorded Caddy 2.10.2 archive and SHA-256](filing-proxy.md#local-verification). Verified the digest before extracting only the executable into private scratch. No installation. Set `CADDY_BIN` to that absolute executable path. Stage all test and Caddyfile changes first. The [runner](../../tests/dearbuild-review-runtime/run.py) archives the Git index.

```zsh
node --test scripts/caddyfile-contract.test.mjs
python3 -B scripts/web-slot.test.py
PYTHONDONTWRITEBYTECODE=1 python3 -B scripts/deploy-server-guard.test.py
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 python3 tests/dearbuild-review-runtime/run.py --listener-only
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 python3 tests/dearbuild-review-runtime/run.py
git diff --check
git diff --cached --check
```

The [fixture](../../tests/dearbuild-review-runtime/runtime.fixture.ts) takes the candidate matcher and port rule verbatim. It derives two controls. The original rule matches the reviewed base. The intermediate rule adds only the Review API. Both disposable TLS listeners offer `protocols h1 h2` for the [SNI check](review-runtime.md#combined-https-run). The Next client uses HTTP/1.1. The direct run simulates forwarding separately.

The [proxy test](../../tests/dearbuild-review-runtime/proxy.fixture.ts) checks distinct upstream fields before Next processing. It checks caller ports, explicit Host ports, uppercase Host, wrong SNI, absolute targets, variants and methods. It also checks ordinary RSC, multipart and Next-Action requests with Next's action classifier. These checks do not execute a signed-in Studio action.

## Results on blue and green

The staged code tree `72f1bd8dcad1615b9ed948afeca80ea6c2b24b90` passed 14 TLS tests, 12 direct listener tests and focused strict TypeScript. No tests skipped. Node 26.6.0 and Next 15.5.10 used disposable PostgreSQL 17.10 on a private Unix socket. The runner copied both `prisma` and `@prisma` privately before validation and generation. Prisma 6.19.2 retained the existing required-field `SetNull` warning.

| Input | Result on each slot |
| --- | --- |
| Original rule, no caller port | Next filled in the slot port. Middleware denied Begin with 404. |
| Original rule, caller 443 | Begin reached the closed application POST and returned 403. |
| Review-only control, injected service | Begin returned 204. Library admission failed with 403. Cancel still worked. |
| Candidate, Review off | Middleware returned 404 before dispatch. |
| Candidate, null evidence | Begin, Cancel and Collect returned 403. No reservation appeared. |
| Candidate, extra query or bare delimiter with caller 443 | The upstream had no caller port. Next supplied the slot. Middleware denied Begin. |
| Candidate, injected service | Both POSTs passed without caller forwarding. Each slot stored one note. Exact retry returned the same receipt. End stopped another retry. |

Duplicate Origin, duplicate action, a forwarding alias and a Next-Action render failed. A stale publication, stale capture, different session and changed bytes also failed. No job, conversation, memory event, filing, consent or routing record appeared.

All five Caddy contracts, seven slot tests and eleven deployment guard tests passed. A separate guarded private archive passed 54 tests across action forwarding, stream drain, raw ingress, Product routing, host routing, brand and request origin. The original filing and port-rendering name filter still selects two passing contracts.

## Slot rendering and rollback

Rendered the base and candidate for 3001 and 3002 with the [deployment substitution](../../deploy-local-build.sh). Formatting, adaptation and validation passed for all four files. The adapted JSON changed only the two Estio matcher expressions. The app proxies and domain check selected the requested port. Reverse substitution reproduced the other formatted file byte for byte. Restoring a saved base file after a simulated switch also reproduced the original bytes. Deployment scripts and guards did not change.

An additional temporary check used the full adapted routes on IPv4 loopback, with local certificates, admin and automation disabled, and private echo listeners. Each configuration passed 238 requests per slot, including HTTP/1.1 and HTTP/2 on all four exact POSTs. On the candidate, absent, duplicate and conflicting forwarding fields produced one verified port and the expected host, scheme and peer. Method, target and UTF-8 body stayed intact. The original two-path rule passed caller ports through on the new targets. The check also covered malformed escapes, Substo and tenant hosts, HTTP redirects, both www listeners, legacy rejection, device and viewing relay prefix removal, and unrelated Studio and Build routes.

## Limits

These tests establish only what local Caddy and Next received. They cannot establish the browser's original request before edge normalization. The [first-hop evidence](../2026-12-19-dearbuild/review-ingress.md#minimal-operator-requirement), live Clerk and Studio access, actual saved-source render, independent capture and [deployment lock](review-delivery-path.md) remain unverified. No live infrastructure, shared database, provider, full application build, activation, deployment or live rollback was used.

## Combined verification · 20 December 2026

Local candidate `f84bccb7` includes the forwarding change from `c559679b`, the [reserved picker](reserved-picker-journey.md) and the [database guard](guidance-storage-guard.md). Source tree `6d1e90a218f3b2ace906c796b25e5ad90dded012` passed **14 TLS tests, five Caddy contracts, seven slot tests and eleven deployment guard tests**. Focused strict TypeScript and Git whitespace checks passed. The private Prisma client retained the existing `SetNull` warning.

Use the commands above with the TLS runner under the local build gate. The fixture built only its disposable Next.js routes. Both slots checked the actual candidate matcher, normalized variants, ordinary Studio request classification and the disabled and missing-evidence cases. Both completed the injected save, exact retry and End. The tests used a Node HTTPS client. The combined browser test through Caddy remains separate. These checks do not establish live Studio sign-in or production routing.
