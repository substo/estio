# Owner filing through Caddy

Local evidence for base `4420695e8987b1dab455da67f108b37259d7be2a`. This addresses the [missing public port](association-next-route.md#integration-limits). Filing remains disabled unless the separate [owner API requirements](association-owner-api.md#authority-and-limits) are met. No deployment or activation took place.

## Scope

The [Estio rule](../../Caddyfile) matches only POSTs whose upstream URI equals `/api/build/review-note-association`. The comparison includes escaping, case and the query delimiter. Caddy removes all incoming `X-Forwarded-Port` values on that match. It sets one value, `443`, only when all these checks pass.

- The connection uses TLS. The exact Host and TLS server name are both `estio.co`. An explicit Host port fails.
- The [original request target](https://github.com/caddyserver/caddy/blob/v2.10.2/modules/caddyhttp/replacer.go#L227-L233) equals the upstream URI. An absolute-form target can become the same path during proxying. It must lose any caller port without receiving a replacement.

The existing proxy preserves Host and the body. Its [default forwarding rules](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults) derive host, scheme and peer address independently of caller values. No new trusted proxies, rewrite, upstream or TLS policy were added. Other routes keep their previous forwarding behavior. The [Node observer](../../lib/auth/association-ingress.ts), [middleware](../../middleware.ts), [handler](../../app/api/build/review-note-association/route.ts) and owner checks remain unchanged.

## Local verification

Used the [official Caddy v2.10.2 release](https://github.com/caddyserver/caddy/releases/tag/v2.10.2) in private scratch. Verified `caddy_2.10.2_mac_arm64.tar.gz` against GitHub's published SHA-256 digest `cc9ad20742ea7bfee5dd1d435d42ab7fcf8592294f9ec43bf08fd21cbe448bc4` before extraction.

1. Rendered both the base and candidate with the [deployment substitution](../../deploy-local-build.sh) for 3001 and 3002. Ran Caddy formatting, adaptation and validation on all four copies. The adapted JSON matched after excluding the added Estio rule and generated route group numbers. The device and relay handlers still share a group. The application proxies and on-demand domain check use the selected port. Each reverse substitution reproduced the other formatted candidate byte for byte. The saved-file rollback and release guards did not change.
2. Ran disposable Caddy processes from the adapted routes. Bound HTTP and HTTPS to IPv4 loopback on high ports. Disabled admin, automatic HTTPS and certificate automation. Used a one-day local certificate with simulated Host and SNI values. Replaced upstream `localhost` with `127.0.0.1` for deterministic loopback. No public DNS, public requests or system service were needed.
3. Listened on 3001 and 3002 in turn with an instrumented Node 26.6.0 upstream and the real observer. On the base, an ordinary request lacked the port and failed binding. A caller could supply the missing value. On the candidate, HTTP/1.1 and HTTP/2 both passed binding without relying on caller forwarding. Duplicate or conflicting forwarded host, scheme, port and peer values produced one correct value each. The method, exact target, Host and UTF-8 body reached Node intact.
4. Observed one `Via` field (`1.1 Caddy` or `2.0 Caddy`) and `Accept-Encoding: gzip`. Both passed. A prior Via produced a duplicate and failed binding. Extra `X-Forwarded-Prefix`, `X-Forwarded-Server`, `Forwarded`, authorization, URL or method overrides and duplicate Origin also failed. Single synthetic Cloudflare fields from the allowlist passed.
5. Checked bare and populated queries, malformed escapes, encoded paths, case, duplicated separators, suffixes, dot segments, fragments, absolute targets, wrong methods, Host ports, SNI mismatch, tenant and Substo hosts. None bound as a filing request. HTTP redirected. Both www listeners returned 308 with the query intact and 404 for legacy sites. Device and relay probes reached their own loopback listeners with the existing prefix removal.
6. Used the [local heavy-work gate](../release-workflow.md#local-build-and-deploy-gate) and a private archive of the [one-route Next fixture](../../tests/dearbuild-association/runtime.test.ts). Generated only the current private Prisma 6.19.2 client after checking the scratch paths. The schema retained its existing required-field `SetNull` warning. Next 15.5.10 used simulated Clerk and disposable PostgreSQL 17.10 on a private Unix socket. A scratch test extension selected each port, kept direct rejection checks and sent review, confirmation, retry, history and additional negative cases through TLS Caddy. The proxy client omitted forwarding by default. Both runs passed four tests with zero skips. Disabled filing returned the private 404. Rejected commands created zero associations. Confirmation and retry produced one revision and one history entry. Revocation denied access.

The proxy and instrumented clients were temporary. The committed [contract tests](../../scripts/caddyfile-contract.test.mjs) check source scope, ordering and both slot substitutions. The two focused tests and all 18 deployment guard tests passed. The full Caddy contract file has one separate baseline failure, `Estio hosts remain unchanged`. It expects a bare www redirect and omits the existing legacy site rejection. The same assertion failed before this change.

Run the focused checks from the repository root. Set `CADDY_BIN` to the absolute path of a verified Caddy executable for the rendering check.

```bash
node --test --test-name-pattern='filing POST|deploy port rendering' scripts/caddyfile-contract.test.mjs
python3 -B scripts/web-slot.test.py
PYTHONDONTWRITEBYTECODE=1 python3 -B scripts/deploy-server-guard.test.py
(
  set -eu
  scratch=$(mktemp -d /tmp/filing-render.XXXXXXXX)
  trap 'rm -rf "$scratch"' EXIT
  export HOME="$scratch" TMPDIR="$scratch"
  for port in 3001 3002; do
    file="$scratch/Caddyfile.$port"
    sed -E "s#localhost:(3001|3002)#localhost:$port#g" Caddyfile > "$file"
    "$CADDY_BIN" fmt --overwrite "$file"
    "$CADDY_BIN" adapt --config "$file" --adapter caddyfile --pretty > "$file.json"
    "$CADDY_BIN" validate --config "$file" --adapter caddyfile
  done
)
```

## Before activation

Verify the installed Caddy version, exact origin SNI and Host, HTTPS on 443, and access restrictions on both web listeners. Check actual Cloudflare and browser fields, cookies, Clerk continuation, owner authorization and private no-store responses. Keep client redirects disabled. Keep filing closed if the request loses necessary evidence.

This rule establishes only what Caddy received. It cannot prove the original browser request before an edge transformation, a stripped field or a redirect. See the [first-hop limits](../2026-12-19-dearbuild/review-ingress.md#minimal-operator-requirement). Live infrastructure, credentials, the full application build, real login, production cutover and rollback were outside this check.
