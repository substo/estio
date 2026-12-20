# Owner guidance through Caddy and Next.js · 3.5f4e

**Both [guidance exports](guidance-entry.md) remain disabled.** This local change extends the [Estio template](../../Caddyfile) on reviewed base `a9238bd2a122d32d979fbddf48b1b4d8154b737f`. It changes no application code, grants, flags, deployment scripts or live configuration.

## Request boundary

The base sent no public port for either new POST. It also passed through caller port 443, including on a bare query. On both slots, the [stock Next listener](association-next-route.md) rejected an ordinary owner request with 403. Supplying 443 reached the disabled response.

The [existing rule](review-proxy-rules.md) now covers two additional POST targets.

- `/api/build/review-guidance`
- `/api/build/review-guidance-share`

Caddy first deletes every caller value of `X-Forwarded-Port` on these paths, including matches after path cleanup and trailing slash variants. This comparison ignores the query. It runs before Next can remove a bare delimiter or an RSC query.

Caddy then sets one 443 only for HTTPS with exact Host and SNI `estio.co`. The original request target and upstream URI must both equal the exact origin-form path. An explicit Host port, escape, case change, absolute target or query cannot qualify. Other methods, child paths, unrelated endpoints and other sites keep their previous policy. Caddy selects no JSON action. The application still checks the raw listener binding, origin, Clerk continuation, owner and operation independently.

## Local reproduction

Use the [pinned Caddy 2.10.2 Mac arm64 archive](filing-proxy.md#local-verification). Verify its SHA-256 before extraction. Set `CADDY_BIN` to the absolute path of the temporary executable. Keep ports 3001 and 3002 available. Stage the candidate first. The [runner](../../tests/dearbuild-review-runtime/run.py) archives the Git index. It checks the sole generator, private Prisma packages and output paths before validation and generation.

```zsh
node --test scripts/caddyfile-contract.test.mjs
python3 -B scripts/web-slot.test.py
PYTHONDONTWRITEBYTECODE=1 python3 -B scripts/deploy-server-guard.test.py
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run build nice -n 18 python3 tests/dearbuild-review-runtime/run.py --guidance
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run build nice -n 18 python3 tests/dearbuild-review-runtime/run.py
git diff --check
git diff --cached --check
```

The [guidance test](../../tests/dearbuild-review-runtime/guidance.test.ts) uses the candidate rule verbatim and derives the previous four-path rule as a control. Each slot runs separate Next processes for the disabled exports and the [explicit test dependencies](../../tests/dearbuild-review-runtime/guidance.fixture.ts). Only the latter receives the disposable socket for the sharing, review and proof logins. The test supplies synthetic Clerk sessions, signing keys and publication files. It changes only the fixed release root in the private reader copy. The same disposable PostgreSQL cluster holds one filed note and one pending submission.

The [upstream check](../../tests/dearbuild-review-runtime/proxy.fixture.ts) observes separate fields before Next. The [Review tests](serving-review-runtime.md) retain their original two-path and Review-only controls. Remove the temporary Caddy files after testing.

## Results on 3001 and 3002

- The full base and candidate templates passed formatting, adaptation and validation for both slots. Only the two matcher expressions changed in the adapted JSON. Reversing the slot substitution reproduced the other configuration.
- A temporary echo test used the full adapted routes, private certificates and loopback listeners. It disabled admin and certificate automation. HTTP redirected. Both www listeners kept the legacy 404 and the normal 308. Substo and a tenant received no added port. Unrelated suffixes retained their original caller port.
- HTTP/1.1 and HTTP/2 echo checks saw one 443 for exact guidance POSTs, even with conflicting ports. Host, scheme and peer came from Caddy. Bare queries, RSC queries and trailing slashes lost a spoofed 443. The Next tests used HTTP/1.1.
- With no client forwarding, an authorized owner received the exact private, no-store 404 `Guidance disabled` from each application export. The wrapper rejected body access or consumption. Anonymous sessions, impersonation, changed rewrites and redirects failed. Filing and Product memory still returned the saved records.
- With explicit test dependencies, the closed gate denied the pending read. After opening, the author read the pending proposal and previewed both sharing and a decision. A second owner received JSON `null`. Crossed operations and malformed JSON returned private 400. Invalid origins, duplicate fields, overrides, wrong SNI and noncanonical targets could not perform the operations. The client followed no redirects. The database retained one filing, one consent and zero decisions.

Staged code tree `ac4bac7ca5ca1ab1a185d904d17c568d2ddc7d40` passed five guidance tests and 16 Review tests. The five Caddy contracts, seven slot tests and eleven deployment guard tests also passed. No tests skipped. Focused strict TypeScript 5.9.3 and Git whitespace checks passed. Node 26.6.0 and Next 15.5.10 used PostgreSQL 17.10 on a private Unix socket. Prisma 6.19.2 retained the existing required-field `SetNull` warning.

## Limits

A separate private run varied only the Next listener name, simulated Clerk continuation and caller forwarding fields. On both paths and slots, ordinary continuation reached the disabled 404 with either listener name. The simulated identical rewrite returned 500 with `next start -H 127.0.0.1` and 404 with `-H localhost`. Conflicting forwarding fields made no difference. Next normalizes the loopback address to `localhost` in the middleware URL. Its rewrite resolver compares origins against the initial listener URL. The committed guidance test follows the [filing fixture](../../tests/dearbuild-association/runtime.test.ts) and uses `localhost` with IPv4 first. Check actual listener and Clerk rewrite behavior before activation.

Caddy can verify only the target it receives. It cannot prove the original browser request before an edge transformation. Keep redirects disabled in the client. Verify first-hop authority, listener isolation, actual cookies and login, independent release evidence and the deployment lease separately. The test publication uses synthetic metadata and a fingerprint of two emitted route files. No live service, shared database, provider, agent, full application build, activation or deployment participated.
