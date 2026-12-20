# Saved comments through Caddy and Next.js

Local candidate based on `26c3347572ea03da3cfccff352e223f81dfe509d`. The [listener check](association-next-route.md#saved-comments-through-the-same-listener) found that Saved comments needs public port 443 on the Product memory POST. The existing [filing rule](filing-proxy.md) covered only filing.

## Forwarding boundary

The [Estio matcher](../../Caddyfile) now accepts two exact POST request URIs.

- `/api/build/review-note-association`
- `/api/build/product-memory`

Caddy deletes all caller values of `X-Forwarded-Port` on these matches. It sets one value of `443` only for HTTPS with exact Host and SNI `estio.co` and an unchanged origin-form target. The proxy still derives the forwarded host, scheme and peer address. Queries, including a bare question mark, are outside the matcher.

The rule covers **all actions** on the Product memory POST. Caddy does not inspect JSON or grant access. The [handler](../../app/api/build/product-memory/route.ts) still pins the Clerk session. The [Saved comments reader](../../lib/build/review-note-history.ts) still checks owner access and authorship. Filing retains its separate raw request binding and key. No change to Review capture, middleware, services, switches or deployment scripts.

## Baseline and slot checks

On the clean base, `node --test scripts/caddyfile-contract.test.mjs` passed four tests and failed only `Estio hosts remain unchanged`. The assertion expected a single redirect. Both www blocks already had an ordered route with a case-insensitive legacy 404 before the 308. The [contract](../../scripts/caddyfile-contract.test.mjs) now checks those exact blocks. Neither www block changed.

Used the official Caddy 2.10.2 Mac arm64 archive after checking the [recorded SHA-256](filing-proxy.md#local-verification). Formatted, adapted and validated base and candidate for both 3001 and 3002. The adapted JSON differed only in the matcher name and URI expression. Substituting 3002 into each formatted 3001 file reproduced its 3002 copy.

Disposable Caddy used the adapted routes on high IPv4 loopback ports. A local one-day certificate replaced certificate automation. Admin and automatic HTTPS were off. The app upstream used `127.0.0.1` on the selected slot. An HTTP/1.1 echo server checked both slots before the Next runs.

- On the base, Product memory received no port by default and retained a caller-supplied 443. Filing received 443.
- On the candidate, both POSTs received a single 443 with absent, repeated or conflicting caller ports. Spoofed forwarding values became the expected Estio host, HTTPS and loopback peer. Method, URI, Host and UTF-8 body stayed intact.
- Absolute targets, explicit Host ports, uppercase Host and mismatched SNI lost caller port 443 without replacement. HTTP redirected. Tenant and Substo hosts received no added port.
- GET, PUT, queries, alternate case, escapes, path variants, Review and unrelated endpoints received no added port. Malformed escapes returned 400.
- Base and candidate returned 404 without a redirect for `/sites`, `/sites/`, `/sites?x` and `/SiTeS/page?q=1` on both www listeners. Other paths, including `/sites-extra`, returned 308 to the Estio apex with the URI and query intact.

## Joint verification

The permanent [stock Next fixture](../../tests/dearbuild-association/runtime.test.ts) builds only the two handlers, middleware and diagnostics with simulated Clerk. The same listener and PostgreSQL record serve filing, retry, history and all four reads. The test verifies one original observation and one association after retry.

| Product memory action | Author with 443 | Missing port | Anonymous or impersonating | Other owner |
| --- | --- | --- | --- | --- |
| `recent-review-notes` | 200, saved event | 403 | 403 | 200, empty list |
| `read-review-note` | 200, same event, time and text | 403 | 403 | 200, null |
| `suggest-review-note-features` | 200, same comparison as filing | 403 | 403 | 200, null |
| `read-review-note-routing` | 200, idea at revision 1, matched feature, unknown delivery | 403 | 403 | 200, null |

The fixture checks `private, no-store` on these responses. Stock Next supplies its listener port when forwarding omits the public port. Removing the filing key still allows the original owner to read the note. Revocation denies the routing read and filing. No delivery occurred.

### Reproduction

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>` for the isolated run. Follow [combined checks](../2026-12-19-dearbuild/combined-checks.md) and [the four-client setup](association-next-route.md#combined-verification). Include `tests/dearbuild-association` and the Caddyfile in the archive. Use a private home, dummy URLs and private copies of Prisma packages. Check every schema, generator and output path before validation and generation. Never generate through a link.

Use the [focused strict configuration](association-owner-api.md#local-verification) with `lib/build/routing-*.ts`, `tests/dearbuild-association/*.ts` and `lib/ops/process-diagnostics.ts` added. Run these commands in the archive with `set -e -o pipefail` after preparing the offline fetch guard.

```zsh
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-reporter=tap tests/dearbuild-association/runtime.test.ts
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-*.test,review-note-association-api.test,review-note-association-api.db.test,review-history-api.db.test,product-memory-api.db.test}.ts
node --test scripts/caddyfile-contract.test.mjs
python3 -B scripts/web-slot.test.py
PYTHONDONTWRITEBYTECODE=1 python3 -B scripts/deploy-server-guard.test.py
```

For the extra proxy run, use the [disposable Caddy setup](filing-proxy.md#local-verification) with each slot in turn. Use a temporary copy of the test. Set Next's listener to the selected slot. Send both exact POSTs to Caddy over loopback TLS with Estio Host and SNI. Trust only the local test certificate. Omit all forwarding headers from this client. Keep direct requests for missing or invalid forwarding, alternate hosts and malformed targets. Repeat the four reads with a wrong Origin and cross-site Fetch Metadata separately. Expect 403 for each.

### Results and limits

Staged code tree `f4e71d05263cb76ad9504ed4df7b2cd76a3f2751` passed focused strict TypeScript 5.9.3 and Git whitespace checks. Afterward, only this record and the Caddy test title changed. All five Caddy tests passed again, including both tests selected by the original filing filter. All seven web slot and eleven deployment guard tests passed. The routing and owner API run passed 93 tests, including five additional filing contracts. No tests skipped.

Node 26.6.0 and Next 15.5.10 used disposable PostgreSQL 17.10 on private Unix sockets. Prisma 6.19.2 validated and generated all four clients in the guarded archive. Each schema retained its existing required-field `SetNull` warning.

All five fixture tests passed directly and again with TLS Caddy on each slot. Both slots returned the same four private reads through Caddy without client forwarding. Each rejected the extra Origin and Fetch Metadata cases. The separate echo check also verified HTTP/2 forwarding for both exact POSTs with absent and conflicting headers. The Next runs used HTTP/1.1.

The Caddy harness and certificate were temporary. These results establish what the local proxy and listeners received. They cannot establish the browser target before edge normalization. The checks exclude live infrastructure, real Clerk sessions, shared data, external delivery, full application builds and deployment.

## Candidate verification

Local candidate `2e7d698d` includes the forwarding change from `c0a1b347`, the [owner controls](association-owner-view.md#local-integration-with-delivery-status) and the [simulated handoff](routing-conditional-handoff.md). The combined checkout passed all five Caddy contracts, seven slot tests and eleven deployment guard tests. The proxy fixture, middleware, both handlers and their server dependencies match the tested task revision. The task checkout remains clean, registered and unpublished for integration. It had no application build output.
