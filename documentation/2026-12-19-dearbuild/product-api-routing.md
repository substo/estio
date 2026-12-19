# DearBuild 2.2d1c — Product API routing

The task branch `t3/route-product-api-middleware` fast-forwarded to `00ea9dd1c42e5ef97ec4e5c3d38a33d7aba55db6` before edits. On that revision, synthetic Estio POSTs returned a middleware 404 with `Not Found` for each Product route. Requests with a trailing slash returned the same result. This reproduces the routing limit in [Describe a missing feature](feature-from-page.md).

## Route coverage

The [host policy](../../lib/auth/host-routing-policy.ts) now admits the three exact Product paths with the existing optional trailing slash. The [middleware](../../middleware.ts) uses its first-party host check, forwarding guard and Clerk path before the POST handlers run. The existing `www.estio.co` redirect still sends requests to `estio.co`. The root, worker and external API entries keep their existing routing.

| Product POST | Handler result for a synthetic Estio platform administrator |
| --- | --- |
| [`/api/build/product-link`](product-link-api.md) | 400 for malformed JSON after the administrator and origin checks. |
| [`/api/build/product-memory`](memory-api.md) | 404 with `Product memory disabled` when `DEARBUILD_OWNER_MEMORY_ENABLED` is unset. |
| [`/api/build/product-identity`](identity-api.md) | 404 with `Product identity disabled` when `DEARBUILD_OWNER_IDENTITY_ENABLED` is unset. |

## Local verification

The [regression fixture](../../lib/auth/dearbuild-product-routing.test.ts) checks the API route files against the paths it exercises. It runs actual middleware and POST handlers with synthetic Next requests. Local stubs supply Clerk context, Next request headers and the account row. The real administrator gate denies signed-out, impersonated and standard accounts. The real handlers deny wrong origins and cross-site requests before reading the body.

The middleware returns 404 before Clerk or site lookup for Substo, tenant and lookalike hosts, even with an Estio forwarded host. It also rejects case and encoded variants, extra slashes, similar names and unexpected child paths. Static-looking suffixes stay inside the middleware matcher and return 404. The forwarding guard returns 508 for loops and 503 when busy.

With the baseline policy, each of the three Product pass-through checks failed at the middleware 404. In scratch, removing each route individually failed its own check. Adding an unlisted Product route file failed the route inventory check.

The run used Node 26.6.0 and the [isolated dependency setup](combined-checks.md). It generated the current Prisma Client 6.19.2 without an engine in scratch. The checkout uses the canonical dependency link. The local heavy-work check detected a separate typecheck, so verification waited for it to finish. A scratch preloader blocked network fetches in the existing host-routing suite.

```zsh
node --import tsx --test --test-concurrency=1 --test-reporter=tap lib/auth/{dearbuild-product-routing,host-routing-policy,host-brand,estio-public-site-policy}.test.ts
node node_modules/typescript/bin/tsc -p focused.json --pretty false
git diff --check
```

All 40 tests passed with zero skips. Strict TypeScript passed for `middleware.ts`, the four test files above and their imports, including the three POST handlers. The Git whitespace check passed.

The fixture checks the middleware matcher and calls the handlers in process after pass-through. Full Next.js request dispatch, live Clerk sessions, production proxies and database writes remain outside this evidence. The commit is local and unpublished.
