# DearBuild 3.2b — Single-use Library review grants

**Local server candidate only.** Base `62849297296177548a9e0161785b95a0407ac490`, branch `t3/single-use-review-grant`. The [service](../../lib/build/review-authority.ts) has no application caller. Review stays closed. There is no endpoint, middleware change, browser transport, activation, real membership, feedback write or worker change.

## Contract for 3.2c

Use one original framework request for exactly one call. Each call consumes the body and independently acquires the [3.2a request authority](review-authority.md). Do not acquire or cache a context in the adapter. Keep the existing Estio administrator, Studio profile, active Location and explicit pilot membership requirements. Never select a Location for the owner.

- The proposed request remains a same-origin `POST /api/build/review` with exactly `{"routeTemplate":"/studio/library"}`. Keep the existing Host, Origin, cookie and matching `X-Studio-Tenant` checks. Keep query strings, fragments, Authorization, project selectors and identity overrides out. No handler exists. The adapter must select one of the four actions explicitly and reject ambiguous or missing inputs.
- Generate an independent 32-byte cryptographically random proof in the intended tab for each launch. Encode it as 64 lowercase hex characters. Keep it in volatile memory. Pass that same proof separately to every method. Its sole purpose is to separate tabs that share the same login. The service cannot prove which window supplied it. A copied proof plus a copied credential in the same authenticated context defeats tab separation.
- Only a trusted server adapter may call `.take()` once on a successful delivery. It returns 32 random bytes encoded as 64 lowercase hex characters. The delivery serializes as `{}`. Keep this secret out of JSON, HTML, page props, client state, browser storage, addresses, referrers, logs, traces and exceptions. Never log the proof or request. Design and verify a confidential, tab-specific transport before wiring a handler. A shared ambient cookie alone cannot distinguish tabs.

| Server call | Committed result |
| --- | --- |
| `issueReviewGrant(request, tabProof)` | A one-time delivery of a grant. Allow issuance only from an explicit owner action after the destination handshake. The grant lasts 30 seconds. |
| `exchangeReviewGrant(request, tabProof, grant)` | Consume that grant and deliver a new independent Review session secret. Only one transaction can win. The session lasts 10 minutes from exchange, without renewal. |
| `checkReviewSession(request, tabProof, session)` | Resolve with no value for an active session. Use this check before loading Review. It supplies no reusable authority for a later operation. |
| `endReviewSession(request, tabProof, session)` | Delete only this session. Resolve with no value. A repeat, a revoked context or the wrong tab fails closed. |

All failures use the same `BuildForbidden` without a private cause. Return a generic private, no-store denial. Clear local state even if End fails. An interrupted or uncertain exchange requires a fresh launch. Never retry a write automatically. A pre-commit failure rolls back both changes. A lost response after commit leaves the grant spent and an undelivered session to expire.

No method returns an actor, project, transaction, workspace data, approval or execution permission. Future submissions must check the ticket and write inside **one** guarded transaction. A successful check followed by a separate write would race End.

## Binding and recovery

The [migration](../../prisma/migrations/20261219314000_dearbuild_review_grant/migration.sql) and [Prisma model](../../prisma/schema.prisma) add one ticket table and a random membership version. A trigger replaces the version on each member insert or update. Revoking and granting the same role again cannot restore the old binding. The ticket records only the project key, kind, issuance time and verifier.

The verifier uses HMAC-SHA-256 keyed by the random credential. Its versioned input binds the kind, tab proof, Clerk session and user, internal account, pilot, membership role and version, Location and creation time, access path, role, scope, applicable team row and creation time, registered origin, environment, edition and exact Library target. It also binds the PostgreSQL start time, database name and table OID. No durable verifier includes `xmin`. The existing in-request comparisons and final authority locks still apply. Platform-only access takes a Location update lock and checks for either team row after waiting. This requires both team foreign keys. A partial team link fails closed.

A check holds a shared ticket lock. Exchange and End delete the exact verifier. The service checks PostgreSQL wall time after the authority waits and again after commit before returning. Validity excludes the upper boundary. Issuance removes up to 32 unlocked pilot tickets at least ten minutes old. Expiry works without cleanup. Idle installations can retain unusable verifiers until the next issuance or an operator purge.

1. Before an authorized release, verify the migration ledger, backup and prior client. Check the five-second lock timeout and allow for a membership table rewrite. Verify the rotation trigger, team foreign keys, profile lock protocol, grants, existing membership values and zero tickets. Limit runtime privileges. Deny ticket timestamp edits. Check actual PostgreSQL row-lock privileges separately.
2. On rollback or suspected compromise, disable entry and drain in-flight requests first. Keep the additive schema. Discard all tickets under authorized database maintenance. Never remove historical project, approval or feedback data.
3. Before opening **any** restored copy, run `TRUNCATE public."BuildReviewTicket"` on the isolated recovery target and verify zero rows. Reconcile memberships and other writes before resuming. Verify the trigger is enabled. The database binding rejects tickets after restart or table recreation. A data-only rewind in the same running database can keep those identifiers. Always purge, including after a partial restore.

## Outstanding browser and proxy checks

- Verify actual Clerk sign-out, revocation freshness, account changes, impersonation denial and cookie changes. A request only sees its own auth state. Changes that revert between requests can be invisible. End locally on navigation, access loss, sign-out or a changed Location. Discard late responses after End.
- Validate the exact window, origin and Library destination at both ends of a first-party handshake. A declared route does not establish the visible page. Test copied links, unrelated tabs, concurrent launches, refresh, history restoration and interrupted delivery. Verify normal sessions and disabled deployments load no Review code.
- Verify middleware coverage, default denial, production release identity, HTTPS, Host and forwarding through Cloudflare, Caddy and both Next ports. Check duplicate and spoofed headers, proxy logs, body capture, caching, redirects, referrers, traces and failure paths. Keep Substo separate. No signed-in browser or proxy acceptance has run.

## Local evidence

Used the [guarded generation block](combined-checks.md) in one temporary zsh script with private package copies and EXIT cleanup. Used Node 26.6.0, Prisma 6.19.2, PostgreSQL 17.10 on private Unix sockets and the legacy client from `3b7c7ee7`. After both guarded generations, the following commands ran inside the archive.

```zsh
export DEARBUILD_TEST_LEGACY_CLIENT="$(pwd -P)/legacy-client"
echo '{"extends":"./tsconfig.json","include":["lib/build/review-*.ts","lib/build/test-postgres.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json
nice -n 18 node scripts/test-dearbuild-project-migration.cjs --prepared-clients
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-authority.db,review-grant.db,access,operator-recheck.db,project-access.db,product-memory.db}.test.ts \
  lib/auth/{active-location-policy,host-brand,request-origin-policy,tenant-context}.test.ts \
  lib/studio/{route-context,access-policy}.test.ts
```

- **85 tests passed, zero skips.** The [grant tests](../../lib/build/review-grant.db.test.ts) use simulated Clerk and Next state with real transactions. They cover replay, simultaneous exchanges and ends, blocked checks, tab separation, expiry after waits, cleanup, revocation, replacements, scope changes, pre-commit abort, deferred failure and lost delivery. Tests rejected workspace, operator and worker use.
- The [migration drill](../../scripts/test-dearbuild-project-migration.cjs) used the prepared clients without generating again. The empty fixture kept zero operational rows. Populated, repeat and restored fixtures kept one control, two nodes, one edge, two jobs and one talk. A revoked synthetic member retained all prior fields. Forced migration failure rolled back. Prisma reported no Build model difference. Old and current clients retained their original operations before and after restore. The restricted legacy role could not read tickets.
- A separate custom dump restored one spent grant and one ended session from a snapshot taken before consumption. Both failed in the recreated table. The purge left zero tickets. A fresh session succeeded and a membership edit invalidated it.
- Targeted strict TypeScript and Git whitespace checks passed. This covers the Build migration slice with synthetic accounts. It excludes the full migration history, real privileges, shared databases, live requests, workers, a full build and deployment.
