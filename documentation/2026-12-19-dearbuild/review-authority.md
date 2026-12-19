# DearBuild 3.2a — Estio Library Review authority

**Local candidate only.** The [server service](../../lib/build/review-authority.ts) has no production caller. It issues no token and adds no endpoint, switch, client, cookie, membership or database migration. The existing [DearBuild workspace](project-access.md) still works without a Location or project membership. Keep the pilot closed.

## Request contract

The following choices make the first [Phase 3](../dearbuild-implementation-plan.md#phase-3--comment-on-the-running-app) boundary testable before transport integration.

- Require the server setting `DEARBUILD_REVIEW_ENVIRONMENT` to equal `production` exactly. No setting exists in this change outside the disposable fixture. The service never infers it from the caller, host, registration or `NODE_ENV`.
- Use `POST /api/build/review` as the **proposed** request shape. No handler exists. Reject queries, fragments, project selectors, conflicting identity headers, bearers and other methods. Require the exact JSON object `{"routeTemplate":"/studio/library"}`. The [existing reader](../../lib/build/owner-request.ts) checks UTF-8, duplicate fields and a 64 KiB limit. Never accept a destination URL or record ID.
- Require the Estio host policy, exact Host `estio.co`, serialized Origin `https://estio.co` and the existing DearBuild same-origin check. If supplied, Fetch Metadata must say `same-origin`. Reject inconsistent or multiple forwarding values. A Next loopback URL requires port 3001 or 3002 and both matching forwarded host and HTTPS protocol. Forwarding cannot replace Host. Verify proxy header rewriting before integration.
- Require an authenticated Clerk session and the original non-impersonating Estio `PLATFORM_ADMIN`. The [operator gate](../../lib/build/project-access.ts) selects `estio-pilot`. Require an explicit unrevoked `BuildProjectMember` for that account with role OWNER or REVIEWER. Both roles confer the same Review scope here. Neither grants operator or execution rights. Join the exact production origin to the Estio `BuildEdition` within that project. Substo remains separate.
- Require one existing active Location cookie, matching `X-Studio-Tenant`, [active tenant resolution](../../lib/auth/tenant-context.ts) and [Library access](../../lib/studio/access.ts) for the same actor and Estio Location. A missing or stale selection fails even if the shell could pick a default. Never select, switch or provision a Location. Preserve Estio's authorized platform access. For a team member, retain the original role and connection through commit. Losing either cannot silently substitute platform access.

## Protected operation

1. Call `getReviewAuthority(request)` with the original framework request. It consumes the body. The frozen result has no readable fields. A private weak map binds the request, session, actor, pilot, environment, edition, origin, Location, access path and Library target. Copies, JSON and ordinary operator contexts fail.
2. Call `withReviewAuthority(request, context, operation)` once in that request. Keep all effects inside the supplied Prisma transaction. The callback has no public result. Never send a response, log private values, perform network work or use another database connection inside it.
3. Wait for successful commit. Every failure, including infrastructure and callback errors, becomes the same `BuildForbidden` without a private cause. The service makes no HTTP response. A future adapter must return generic private, no-store errors.

The service compares PostgreSQL row versions across body parsing, before work and after all operation waits. It uses [checkOperator](operator-recheck.md) and read committed isolation. The final shared locks cover the original account, membership, origin, edition, Location and applicable team rows. An earlier change fails the transaction, including replacement under an identical key. A later update waits for commit. Unrelated edits to these rows can also require a fresh request. Never persist `xmin` as a durable identity.

The final call to `studio.platform_require_active_profile` shares the deletion writer's advisory lock and checks for a tombstone after waiting. This guarantee depends on writers using the existing profile deletion protocol. It cannot cover privileged writes that bypass that lock. An unavailable Studio check fails closed.

## Integration limits for 3.2b

- Repeated Clerk and Next checks see request state. They cannot detect a Clerk-only sign-out, session revocation or a browser cookie change invisible to this request. A request can declare the Library target without proving which page is visible. Verify the destination independently on entry. Recheck fresh session, Location and membership on issuance, exchange and each submission.
- Design short-lived, single-use grant storage and atomic consumption separately. Bind the original private identities and exact target inside this server boundary. Add explicit expiry, sign-out and revocation handling. Keep IDs, session material and tokens out of URLs, logs and client projections. Never share login cookies across apps.
- Confirm middleware coverage, trusted forwarding, runtime database privileges, Studio readiness and release identity before wiring a route. Verify actual signed-in requests and normal sessions without Review code. Keep the [picker](picker-comparison.md) disconnected. No customer content, screenshots, worker, execution, account or access changes belong in this step.

## Local verification

Used the [isolated recipe](combined-checks.md) with a private current Prisma 6.19.2 client, Node 26.6.0 and disposable PostgreSQL 17.10 on Unix sockets. The [fixture](../../lib/build/review-authority.test.fixture.ts) simulates Clerk and Next request state. It runs real tenant and Studio checks against synthetic tables and loads the original active-profile function from the Studio migration. It creates no Library content tables.

```zsh
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-authority.db,access,operator-recheck.db,project-access.db}.test.ts \
  lib/auth/{active-location-policy,host-brand,request-origin-policy,tenant-context}.test.ts \
  lib/studio/{route-context,access-policy}.test.ts
```

All 65 tests passed with zero skips. The [Review tests](../../lib/build/review-authority.db.test.ts) cover request binding, slow input, separate authority checks, forgery, non-disclosure and rollback. They observe blocked statements in PostgreSQL and probe locks during deferred commit. Strict targeted TypeScript passed for `lib/build/review-*.ts` and imports with no emit or incremental output. Git whitespace validation passed.

No shared database, live request, real credential, production privilege check, browser run, full build or deployment formed part of this verification.
