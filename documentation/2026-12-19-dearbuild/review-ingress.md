# Review ingress on stock Next

**Local proof only. Keep Review disabled.** Branch `t3/review-ingress-classification` started at `26b6307489d8008272f4773beabfbf9b3b30ad45`. No application entry point imports these helpers. Leave both Review settings unset.

The [page entry](review-page-entry.md) requires a Symbol on the middleware request. Stock Next does not provide it. A Node request observation can instead reach the server page across Edge middleware, without a Next patch. **The missing production fact is whether the first trusted hop received this exact direct HTTPS request before any normalization or override.** No checked-in component establishes that fact for Cloudflare → Caddy → either web port.

## What the repository provides

- [Deployment](../../deploy-local-build.sh) starts PM2 with `npm start` on port 3001 or 3002. [The command](../../package.json) runs `next start`. [Next configuration](../../next.config.js) does not select a generated standalone server. [Caddy](../../Caddyfile) proxies Estio and other hosts to the selected local port. It has no Review classifier or authenticated per-request handoff.
- [Instrumentation](../../instrumentation.ts) already installs a [Node HTTP observer](../../lib/ops/process-diagnostics.ts) for the web process. Its synchronous `http.server.request.start` callback sees the local method, request target and separate raw header fields before Next. These describe the last hop. A loopback peer, Host, forwarded fields, Fetch Metadata and a plausible Referer cannot attest to the original request.
- In the fixture, Edge saw `https://localhost:<port>/dearbuild` for `/dearbuild`, `/dearbuild?` and `/dearbuild?_rsc=test`. Library behaved the same way. The current public URL equality check also fails on that local authority. Next can supply its listener port when the upstream omits `X-Forwarded-Port`. Require the verified public port explicitly.

## Proposed application integration

Apply these changes together only after ingress verification. Keep the existing middleware matcher, routing, Clerk handling and page access checks.

1. Call [observeReviewIngress](../../lib/auth/review-ingress.ts) synchronously for every request in the existing web observer. Supply a verifier tied to that request. It must return exactly `GET https://estio.co/dearbuild` or `GET https://estio.co/studio/library` after independent verification. An absent, failing or disagreeing verifier denies classification. Never copy the test verifier into the app.
2. Compare the local method and raw origin-form target before URL parsing. Reject duplicate or unknown fields before coalescing. Require canonical forwarding, browser document navigation and the stricter Library launch metadata. The narrow field list deliberately excludes conditional requests, cache controls, actions, prefetch, Flight, internal overrides and aliases. Extra browser or proxy fields can close the pilot. Review actual field names before expanding the list.
3. Keep only the eligible path in Node `AsyncLocalStorage`. Reset the context on every request and clear the path on response close. A process-local Symbol shares the storage instance across Node bundles. No request Symbol, secret, identity or cache key crosses into Edge.
4. Use [reviewContinuation](../../lib/auth/review-continuation.ts) in place of `initialReviewDocument`. Pass its result through the existing [finishReviewDocument](../../lib/auth/review-document.ts). Edge checks the normalized route and navigation. It can nominate only a normal continuation or an identical rewrite. The internal `continued:<path>` value cannot open the old page gate. An incoming marker disqualifies the request.
5. In [reviewDocument](../../app/(main)/_review/document.tsx), replace the marker comparison with `isReviewIngress(page.path, await headers())`. Require the matching Node observation, continuation and navigation before [getReviewHostHint](../../lib/build/review-host-gate.ts). Keep both settings, empty search state, exact view, explicit Location cookie, Clerk session, administrator, pilot membership, Studio profile and database rechecks. Preserve the ordinary page on failure.

A candidate only permits an eligibility check. It cannot prove the browser's opener, gesture, fragment, prior redirects, restoration or uninterrupted identity. Keep [browser checks](review-revalidation.md), [handshake](review-handshake.md), server authorization on every operation and original publication evidence. A redirect response cannot qualify. Its subsequent GET can look like a direct visit. Keep the browser navigation checks independent.

## Minimal operator requirement

1. Establish where the first trusted hop can inspect the original TLS scheme, exact authority, method, raw target including a bare query delimiter and separate fields. Check this before redirects, rewrites, header merging or stripping. Exclude client forwarding, internal controls, aliases and subrequests from Review. Strip untrusted controls on all routes. If an earlier intermediary loses this information, keep the verifier absent.
2. Carry successful classifications to Caddy over an authenticated, request-bound path. One option is a dedicated authenticated upstream for verified requests only. Keep ordinary traffic separate. Reconstruct the verified Host, forwarded host, HTTPS and port 443. Preserve the exact target and navigation fields. Use a separate protected local destination for that upstream on each color, with no shared connection pool across classes. Restrict access to the trusted proxy at the OS boundary. Only then could the Node verifier identify that destination from the accepted socket and compare the preserved request. A public header, caller-selected address or unrestricted local connection is insufficient. This transport is a proposal. Its availability and isolation are unverified.
3. Verify both colors, bypass attempts, direct origin access, Clerk redirects, cache bypass, private no-store responses, service workers, restored tabs, logs and actual delivered assets. Confirm that ordinary users receive no hint or Review modules. Repeat signed-in server and browser acceptance before activation. Disable issuance and both settings on uncertainty. Preserve history and existing recovery safeguards.

## Reproduce offline

Run from the task checkout with the installed dependency link. Check that the local heavy-work gate is idle first. The [runtime test](../../tests/dearbuild-ingress/runtime.test.ts) creates two dynamic pages in a disposable directory. It uses one build CPU, disables webpack caching and telemetry, blocks non-loopback TCP connects in the fixture, starts stock Next on loopback and removes its output. It does not build Estio or generate Prisma clients.

```zsh
python3 scripts/local-heavy-work.py status
nice -n 18 node --import tsx --test --test-reporter=tap tests/dearbuild-ingress/*.test.ts
(
  set -e
  config=$(mktemp "$PWD/.review-ingress.XXXXXX")
  trap 'rm -f "$config"' EXIT
  echo '{"extends":"./tsconfig.json","include":["lib/auth/review-ingress.ts","lib/auth/review-continuation.ts","tests/dearbuild-ingress/*.ts","tests/dearbuild-ingress/*.tsx"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > "$config"
  nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p "$config" --pretty false
)
git diff --check
git diff --cached --check
```

**Nine tests passed with zero skips** on Node 26.6.0 and Next 15.5.10. Strict targeted TypeScript and Git whitespace checks passed. The [raw cases](../../tests/dearbuild-ingress/classification.test.ts) cover method, origin, duplicate fields and alternate spellings. The [instrumentation fixture](../../tests/dearbuild-ingress/instrumentation.fixture.ts) simulates first-hop evidence. It passes identical requests to Next with no verifier, a lost upstream query, disabled settings and a matching observation. Only the last case qualified.

The [Edge fixture](../../tests/dearbuild-ingress/middleware.fixture.ts) simulates Clerk request overrides and checks the old gate stays closed. The [page probe](../../tests/dearbuild-ingress/page.fixture.tsx) emits a test result only. Both pages qualified with matching evidence. Changed rewrites, aliases, queries, forged markers, conflicting forwarding, frame and client navigation, prefetch and Flight returned no eligible result. HTML and Flight checks found private no-store responses and no marker or request override leakage. A prefetch can return only the Flight shell. Keep-alive reuse, four pipelined requests on one socket and sixteen concurrent requests preserved isolation.

These results cover the installed runtime and synthetic documents. They exclude actual proxy configuration, real Clerk, private hints, customer data, application bundles, physical browsers, publication evidence and release activation.
