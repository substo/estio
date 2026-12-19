# DearBuild 1.5b — Worker start admission

Local implementation on `t3/build-worker-admission`, based on `cd5bb76ccaf8ec6be2d8bed31c8215d3292eea2f`. The [server module](../../lib/build/worker-admission.ts) has no production caller. [Recovery](worker-recovery.md) still refuses activation. No service, route, CLI, approval, lease or worker loop changed.

## Authority and lifetime

- Use the primary database with the [project migration](project-migration.md) and full ledger visibility. Missing authority, missing control, invalid metadata, conflicts, timeouts and database errors deny admission. Never retry an uncertain commit automatically.
- Supply a trusted server scope with an explicit `estio-pilot` project. Replace the local input types with the reviewed 2.1b1 context at integration. Never parse an HTTP body as that context. Preserve the first-party Estio host, same-origin check, real administrator session and impersonation denial.
- Call `authorizeWorkerStart` only for an explicit owner decision. The transaction verifies the internal user and Clerk binding, Estio realm, platform administrator role and active project OWNER membership. The migration seeds no members. An administrator alone cannot issue a grant.
- Verify all stopped writers independently of the worker. Include launchd, processes, worktrees, leases and linked T3 runs and requests. Supply the trusted operator confirmation and its observation time separately. The module cannot perform those external checks. Expired leases still block admission.
- Bind the worker identity, exact reviewed 40-character Git revision and SHA-256 digest of canonical **nonsecret** configuration. Pin the repository and verify actual code and configuration independently on every start. Exclude credentials and their hashes. The caller must define and verify the configuration fields. A worker assertion cannot establish identity or approval.
- Call `admitWorkerStart` with the authenticated worker binding and the authorization ID. Recheck the owner's current authority and the entire current ledger. The transaction replaces the pending grant with one receipt. A competing start or replay cannot consume it again. The database clock enforces a common deadline 60 seconds after the stopped-writer check. Consumption never extends it.
- Use `revokeWorkerStart` with the exact authorization ID and a verified owner to invalidate a pending grant or receipt. The bounded slot holds only the latest state. An expired or revoked record can be replaced by a fresh owner decision.

Only `BuildControl.worker.workerAdmission` changes. PostgreSQL updates that JSON path in place. The other metadata, control revision, timestamps, queue flag and policy remain intact. The existing workspace can expose control metadata to administrators. IDs are correlation values and confer no authority. Store no tokens or private evidence there. Short-lived PostgreSQL row versions invalidate a stale control rewrite or an intervening user or membership update. Never carry grants across restores or use these versions as durable history.

## Concurrency and current limit

The transaction takes the existing Build advisory lock with `pg_try_advisory_xact_lock(741903211)`. It locks the pilot project and control rows and protects the owner and membership rows. A separate READ COMMITTED statement sees changes committed before the locks. The transaction has a 2.5-second limit, a one-second statement timeout and a 150 ms lock timeout. Explicit row locks use `NOWAIT`. There is no table-wide write lock or external work inside the transaction.

Direct talk creation and edits can bypass the advisory lock. The project row lock conflicts with the immediate foreign key checks on inserts and moves into the pilot. Admission verifies the four relevant constraints and their child triggers. This assumes ordinary writers with enforcement enabled. Privileged replication, DDL and direct tampering with trusted server metadata are outside this boundary.

**Large ledgers fail closed.** Updating an existing row without changing its project key can bypass both locks. For example, a direct edit can reopen an archived conversation or queue a workflow on a completed job. The current schema has no project change counter or trigger that serializes every such write. A snapshot alone cannot prevent a concurrent commit.

The transaction therefore takes short shared row locks on at most 33 pilot rows per table in `BuildTalk`, `BuildJob` and `BuildNode`. Finding a 33rd row in any table rejects the operation, even for terminal history. This conservative budget prevents an unbounded lock on the inventory. It will block a normal large map. Do not truncate the ledger or raise the limit to permit startup. Before larger use, add a reviewed migration that makes every relevant insert, update, move and delete synchronize on one project guard. Test old and direct writers against it.

Within that bound, the readiness query has no row limit. It follows [the full ledger SQL](../../scripts/build-worker-readiness.sql) under the pilot scope. Require one paused control, no enabled profiles, daily grants, Autopilot or unresolved watches. Reject all nonterminal jobs, any token or lease deadline, malformed checkpoints and unfinished workflow or merge actions. Retained terminal approvals alone are history. Check all conversations, including archived messages. No client counts, workspace reads or polls participate.

## Before any wiring

**Check the current server receipt at each authorized use. Gate every loop separately.** Match the exact receipt, project, authenticated worker, verified revision and configuration. Check expiry, the receipt row version, revocation, current owner authority and fresh stopped-writer evidence. Revalidate relevant state atomically with the protected operation. Reconcile any uncertain outcome before another start.

The locks end at commit. A waiting writer can immediately add work. A later sync can discover a Start in T3. The receipt alone grants no permission to poll, report presence, sync or send talk, scan, report usage, watch, review, claim, renew, complete, merge or relay a release. Preserve every separate opt-in, approval and release guard. Keep automatic start disabled.

## Local evidence

The [fixture](../../lib/build/worker-admission.db.test.ts) creates a disposable PostgreSQL 17 cluster on a private Unix socket. It applies the Build workspace, talk and project migrations with synthetic users. It accepts no database URL. The foreign-project test removes the pilot constraint only in this disposable database.

```sh
DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin NODE_ENV=test \
  node --import tsx --test --test-reporter=tap lib/build/worker-admission.db.test.ts
```

PostgreSQL 17.10 and Prisma 6.19.2 passed 25 subtests plus the parent test, with no skips. Generated the client only in a private scratch copy. Focused strict TypeScript passed for the two new modules and their imports.

The fixture compares rejection snapshots across all ten Build tables and the synthetic user table. It checks every blocker category against the operator SQL. Separate transactions race starts and hold direct writes on both sides of the admission check. An injected error after the receipt write rolls back the transaction. Tests also cover replay, stale JSON, changed identities, owner revocation and restoration, expiration, malformed policy, missing foreign keys, lock overflow and foreign rows.

No shared data, live credentials, worker execution, production privileges, service activation, full typecheck, build or deployment were tested.
