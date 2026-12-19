# DearBuild 1.5b2 — Worker start admission

Local candidate on `t3/scalable-project-admission-sync`, based on `88ea0f32791338512d2a6157965017e793e48e5a`. The [server module](../../lib/build/worker-admission.ts) has no production caller. [Recovery](worker-recovery.md) still refuses activation. No service, route, CLI, approval, lease or worker loop changed.

## Authority and lifetime

- Require the primary database, the [project migration](project-migration.md), the [write guard migration](../../prisma/migrations/20261219312000_dearbuild_worker_admission/migration.sql) and full ledger visibility. Missing authority, missing control, invalid metadata, conflicts, timeouts and database errors deny admission. Never retry an uncertain commit automatically.
- Pass the authenticated server’s [BuildProjectContext](project-access.md) after the database argument. Each entry point calls `projectIdOf` before database access. It rejects copies, JSON and caller-supplied project strings. Scope alone conveys no authority. Preserve the first-party Estio host, same-origin check, real administrator session and impersonation denial.
- Call `authorizeWorkerStart` only for an explicit owner decision. The transaction verifies the internal user and Clerk binding, Estio realm, platform administrator role and active project OWNER membership. The migration seeds no members. An administrator alone cannot issue a grant.
- Verify all stopped writers independently of the worker. Include launchd, processes, worktrees, leases and linked T3 runs and requests. Supply the trusted operator confirmation and its observation time separately. The module cannot perform those external checks. Expired leases still block admission.
- Bind the worker identity, exact reviewed 40-character Git revision and SHA-256 digest of canonical **nonsecret** configuration. Pin the repository and verify actual code and configuration independently on every start. Exclude credentials and their hashes. The caller must define and verify the configuration fields. A worker assertion cannot establish identity or approval.
- Call `admitWorkerStart` with the authenticated worker binding and the authorization ID. Recheck the owner's current authority and the entire current ledger. The transaction replaces the pending grant with one receipt. A competing start or replay cannot consume it again. The database clock enforces a common deadline 60 seconds after the stopped-writer check. Consumption never extends it.
- Use `revokeWorkerStart` with the exact authorization ID and a verified owner to invalidate a pending grant or receipt. The bounded slot holds only the latest state. An expired or revoked record can be replaced by a fresh owner decision.

Only `BuildControl.worker.workerAdmission` changes. PostgreSQL updates that JSON path in place. The other metadata, control revision, timestamps, queue flag and policy remain intact. The existing workspace can expose control metadata to administrators. IDs are correlation values and confer no authority. Store no tokens or private evidence there. Short-lived PostgreSQL row versions invalidate a stale control rewrite or an intervening user or membership update. Never carry grants across restores or use these versions as durable history.

## Concurrency

The migration adds one trigger function and five immediate row triggers. It preserves rows, defaults, keys, permissions on tables and `BuildProject_pilot_only`. It creates no memberships. PostgreSQL takes DDL locks during installation with a five-second lock timeout. Stop on failure and check migration state before recovery.

Every ordinary insert, update and delete on BuildControl, BuildJob, BuildTalk, BuildNode or BuildEdge takes `FOR KEY SHARE` on its BuildProject row. The `AFTER` trigger sees final keys. A move locks both project rows in ID order. Other ordinary writers can share those locks. A bulk write calls the trigger per changed row, but the project lock is the same. The trigger uses `SECURITY DEFINER` with a fixed search path, fully qualified table and no public execute grant. Old clients need no project table permissions.

Admission retains `pg_try_advisory_xact_lock(741903211)` for existing Build writers. It takes `FOR UPDATE NOWAIT` on the pilot project. A prior uncommitted writer holding the shared lock causes denial. A later write cannot finish its trigger until admission releases the row. A separate READ COMMITTED statement sees prior commits. Admission also locks the control and protects the owner and membership rows. It takes no inventory row locks or table-wide write locks. The transaction limit stays at 2.5 seconds, the statement timeout at one second and the lock timeout at 150 ms.

Before using the slot, the module verifies the project foreign keys and both sides of their enforcement. It checks all five triggers, event coverage, enabled state, function identity, settings and SHA-256 of the stored function body. A change to that body needs a new reviewed migration and matching verifier. Coordinate DDL separately. Privileged replication, trigger bypass, TRUNCATE and deliberate control metadata tampering are outside this ordinary-writer boundary.

Authorization and admission check [the full ledger](../../scripts/build-worker-readiness.sql) under the guard. There is no row cutoff. Require one paused control and no enabled profiles, daily grants, Autopilot or unresolved watches. Reject all nonterminal jobs, any token or lease deadline, malformed checkpoints and unfinished workflow or merge actions. Retained terminal approvals alone are history. Check all conversations, including archived messages. No client counts, workspace reads or polls participate.

## Before any wiring

**Check the current server receipt at each authorized use. Gate every loop separately.** Match the exact receipt, project, authenticated worker, verified revision and configuration. Check expiry, the receipt row version, revocation, current owner authority and fresh stopped-writer evidence. Revalidate relevant state atomically with the protected operation. Reconcile any uncertain outcome before another start.

The locks end at commit. A waiting writer can immediately add work. A later sync can discover a Start in T3. The receipt alone grants no permission to poll, report presence, sync or send talk, scan, report usage, watch, review, claim, renew, complete, merge or relay a release. Preserve every separate opt-in, approval and release guard. Keep automatic start disabled.

## Local evidence

The [fixture](../../lib/build/worker-admission.db.test.ts) creates a disposable PostgreSQL 17 cluster on a private Unix socket. It accepts no database URL. It applies the Build workspace, talk and project migrations with synthetic users before installing the guard. Only the final cross-project test removes the pilot constraint in that disposable cluster.

Use a private source copy with private Prisma packages and generated clients. Generate the current client from this branch. For the legacy client, use `prisma/schema.prisma` from `3b7c7ee7fc82eb4fe9981f46b9e0e580f4e19221`. Put that schema at the scratch root and set its generator output to `"./legacy-client"`. Set both database variables to a private socket placeholder for generation. Never generate through the checkout dependency link.

```sh
DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin NODE_ENV=test \
  DEARBUILD_TEST_LEGACY_CLIENT="$PWD/legacy-client" \
  node --import tsx --test --test-reporter=tap lib/build/worker-admission.db.test.ts
```

PostgreSQL 17.10 and Prisma 6.19.2 passed all 34 admission tests, including the parent, with no skips. Another 16 access, project access and diagnostic tests passed. Strict targeted TypeScript passed for admission, its test and all three Build API routes with their imports.

- Clear ledgers with 32, 33 and 2,432 nodes each held 203 terminal jobs and 52 archived conversations. Exactly one of two competing starts succeeded. Late blockers in the last node, job and archived conversation each denied the large start.
- Direct writers raced on both sides of admission. Writers shared one project, another project stayed writable and moves in both directions conflicted. A separate inventory row lock succeeded during admission.
- A forced migration failure rolled back. All ten Build tables and the synthetic user table matched before installation, after installation and after custom-dump restore. Restricted old and current clients wrote without project table access. A separate restricted role performed admission.
- Missing, disabled, incomplete and ineffective guards denied admission. Tests also covered stale grants, revocation, expired evidence, identity changes, rollback after receipt write and lost commit acknowledgement.

For application rollback keep the additive schema. Verify a separate restore before any data recovery. Never reuse grants across restores. No shared database, live privileges, real memberships, service changes, full build, full typecheck or deployment were tested. Live write overhead and lock contention remain unmeasured.
