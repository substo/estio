# DearBuild 2.1b4d — Watch poll receipts

Local branch `t3/dearbuild-watch-poll-receipts` starts at `271a3302b262c50f5a45b710c3c65f376556fbe8`. Keep the registered checkout for integration.

## Protocol and recovery

The [worker](../../scripts/build-worker.ts) sends `watchProtocol: "watch-receipt-v1"` with `poll`. The [HTTP route](../../app/api/build/worker/route.ts) still verifies the worker, project and repository. The [store](../../lib/build/store.ts) keeps the shared advisory lock, project control lock, heartbeat, catalog and lease expiry checks. Pause still permits reference checks.

- Each compatible poll replaces the previous batch. It returns up to ten due references in ID order. Each has an ID, exact URL, node revision and random single-use receipt. A poll changes no node revision.
- The private `BuildControl.worker.watchPoll` field holds one issue time and up to ten SHA-256 digests. Each covers the trusted project, authenticated worker ID, reference ID, URL, revision, PostgreSQL row version (`xmin`), time and receipt. Recreating an identical reference in a later transaction invalidates its old receipt.
- Only the URL reaches the check function. The worker echoes the four fields with each observation in `watch-report`. [Validation](../../lib/build/watch-receipts.ts) rejects duplicate IDs or receipts, legacy results and receipt text in observations. Invalid remote text produces a failed check. Receipts stay out of workspace data, task context, logs and permanent history.
- The server locks the submitted reference rows and rechecks eligibility. A receipt expires at five minutes. This allows ten sequential checks with 15-second request timeouts and time for transport. A clock earlier than issue time also fails. The entire submitted batch commits or rolls back. Successful subsets leave other receipts usable until expiry or the next compatible poll. The last successful report clears the field.
- A failed source check records the summary and check time. It keeps any earlier value. Only a successful check establishes the baseline. Both checks become due again after more than 24 hours. [Daily selection](daily-scope.md) keeps the existing cursor and grant rules.
- On a lost response, stale report or expired receipt, discard the results. Use the next normal poll and repeat only the requested checks. Never attach old observations to a fresh receipt. A committed result stays outside the due list. An abandoned digest can remain until the next compatible poll. It grants no execution authority.

## Compatibility

Use matching server and worker versions. Older workers can still report presence and catalog data but receive an empty watch list. The previous strict server rejects the new poll field. The new worker rejects unbound checks before contacting a source. Malformed commands return HTTP 400. Failed authentication returns 403. Stale or mismatched receipts return 409. A failed poll or report stops that task cycle before a claim.

Keep the [pilot credential and registration rules](worker-identity.md). Drain in-flight requests before changing credentials or restoring a database. The protocol identifies the configured worker ID. It cannot distinguish two processes sharing that identity and credential or verify the truth of an observation. A concurrent compatible poll supersedes all earlier outstanding checks. This change adds no migration, service or permission.

## Local checks

Used the [scratch setup](combined-checks.md) with private Prisma 6.19.2 packages, both generated clients, disposable PostgreSQL 17.10 clusters and synthetic requests. Checked `python3 scripts/local-heavy-work.py status` before local work. Ran the focused suite at low priority.

```zsh
nice -n 18 node --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{access,conversation-claim.db,conversation-scope.db,daily-scope.db,inventory-provenance.db,project-access.db,retired-pages.db,watch,watch-receipts.db,worker-action-reports.db,worker-action-scope.db,worker-action-transport,worker-diagnostics,worker-identity.db,worker-leases.db,workspace-scope.db}.test.ts
```

- All 114 tests passed with zero skips. Focused strict TypeScript passed for the Build routes, worker, watch, diagnostics, action transport, daily selection, identity, workspace, retired pages and lease tests. The compiler used no emit or incremental cache.
- The [route tests](../../lib/build/watch-receipts.db.test.ts) exercised the real POST handler in process. Concurrent reports gave one success and one conflict. A forced control write failure rolled back both observations. Retry succeeded once. Replays failed after another day, after a new poll and after identical row replacement.
- The [selection tests](../../lib/build/daily-scope.db.test.ts) checked identical reference IDs across projects, unchanged foreign data, daily rotation and receipt exclusion from claim context. The [worker fixture](../../lib/build/worker-diagnostics.test.ts) used fake transport and fake source checks. It verified pause, malformed polls, failed checks and log privacy on transport failure.

No live worker, GitHub request, provider call, shared database, T3 dispatch, service change, full build, repository-wide typecheck, push or deployment was part of these checks.
