# DearBuild 2.1b5d — Worker and reporting credentials

Local candidate on `t3/bind-worker-project-identity`, based on `461012aa`. This changes HTTP access for the single Estio pilot. It adds no tables, memberships, grants, worker loops or service configuration.

## Server and client settings

Generate two independent values with a secure random generator. Encode **32 random bytes per value as 64 lowercase hexadecimal characters**. Format checks cannot prove randomness. Keep credentials in private runtime settings. Never include them in commands, reports, logs, URLs, browser settings or Git.

| Private server setting | Client setting | Scope |
| --- | --- | --- |
| `BUILD_WORKER_HTTP_SECRET` | `BUILD_WORKER_SECRET` on the Mac | Existing worker commands on `/api/build/worker` only |
| `BUILD_WORKER_ID` | Matching `BUILD_WORKER_ID` on the Mac | One worker identity, required on the server |
| `BUILD_EXTERNAL_SECRET` | `BUILD_EXTERNAL_SECRET` in the reporter's separate private environment | External reports, stories and Design on `/api/build/external` only |

Use the existing worker ID. Start with an ASCII letter or digit. Use up to 119 more letters, digits, dots, underscores, colons or hyphens. The Mac still defaults to `mac-build`. Set the exact effective ID on the server. Keep the [recovery file](worker-recovery.md) key list unchanged.

[Project access](../../lib/build/project-access.ts) checks the Estio host and exact bearer before reading the body. The server has no fallback to `BUILD_WORKER_SECRET`. If that retired setting remains, a matching new value fails. Equal worker and reporting credentials disable both roles. Missing or malformed credentials disable the affected role. Missing or malformed worker identity disables all worker requests, including inventory. Reporting can remain active independently.

The [worker route](../../app/api/build/worker/route.ts) checks the registered `BuildRepository` for `estio-pilot`, `estio-repository` and `github.com/substo/estio` before dispatch. Every task, action and conversation command must supply the exact configured worker ID. The strict `reconcile` command accepts only `action` and `scan`. It uses the authenticated binding and still requires [independent inventory evidence](inventory-provenance.md). Reconciliation checks and locks the registration again inside the write transaction. Other commands check registration at dispatch only. Drain in-flight requests before changing any binding.

An invalid bearer, role, worker or registration returns 403. Project selectors and strict schema failures return 400. Missing or mismatched inventory evidence returns 409. A registration change during reconciliation can also cause 409. Check uncertain outcomes before retrying.

## Reporting and operator access

Set `BUILD_ORIGIN=https://estio.co` in the reporter's private file. The [CLI](../../scripts/build-external.ts) also permits HTTP(S) on localhost or 127.0.0.1 for disposable tests. Use only synthetic credentials there. Redirects fail. Never give the reporter the worker or database environment.

```sh
node --env-file=.env.build-external.local --import tsx scripts/build-external.ts < command.json
```

The [reporting route](../../app/api/build/external/route.ts) keeps the existing pilot report, story and Design formats. Limit this credential to trusted reporters. They can change stories on ordinary work and the project design choice. Historical `by: "worker"` attribution remains a format convention. A report cannot authenticate a T3 thread or grant a lease, owner approval, merge or deployment. The explicit `--database` path still requires separate operator database access. It never uses either bearer. No HTTP failure selects that path.

## Cutover and recovery

1. Keep execution disabled. Follow [worker recovery](worker-recovery.md) to review the ledger and verify stopped writers. Stop reporting and inventory submissions. Drain requests on all instances. A queue pause alone permits other activity.
2. Check the [project migration](project-migration.md), exact registration and runtime read permissions. Check inventory evidence and its additional lock requirements separately. Preserve the last good map, configuration, receipts, approvals, checkpoints, worktrees and leases.
3. Retire the shared credential everywhere. Use fresh values for both roles. Apply settings through the authorized release process on every serving instance. Retire old instances before enabling clients. An older server may accept a shared credential on both paths.
4. Update each client privately. Keep the worker disabled. Require separate approval for authenticated contact, inventory replacement and reporting. Follow recovery for the read-only contact check. Never probe with `poll` or `--once`. HTTP access cannot establish [startup admission](worker-admission.md), stopped writers or owner authorization.
5. For rotation, drain callers and replace the affected value on the server and that client. For revocation, remove the affected server secret. Reload all instances through the approved process. Verify the old credential fails before resuming. Revocation cannot stop already dispatched work. Review pending requests, processes and evidence independently.
6. On uncertainty, keep the affected clients stopped. Correct the registration or restore a reviewed, compatible configuration with fresh separate credentials. Never restore shared access, clear locks or replay actions to test recovery. Keep service activation separate.

## Local evidence

Tested code revision `c06f03095b91a470315f8f3c26c1cadde2c6ad35`. Used the [isolated setup and full-map rehearsal](combined-checks.md) with private Prisma 6.19.2 packages, both generated clients and disposable PostgreSQL 17.10 clusters. Ran the focused tests serially in the scratch copy.

```zsh
node --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{access,external,project-access.db,worker-identity.db,inventory-provenance.db,conversation-scope.db,conversation-claim.db,conversations,talk-policy,story,design-system,worker-leases.db,worker-action-scope.db,worker-action-reports.db}.test.ts
```

- All 89 tests passed with zero skips. Focused strict TypeScript passed for the Build routes, external CLI, access, external, project, identity, inventory and conversation database fixtures and their imports.
- [Access tests](../../lib/build/access.test.ts) covered host, bearer, disabled settings, collisions, rotation and selectors. [Route tests](../../lib/build/worker-identity.db.test.ts) used copied tables with identical worker, task, control and thread IDs across two projects. Rejected requests left both ledgers unchanged. Responses omitted credentials, lease tokens, evidence and foreign markers. A valid poll changed only pilot presence and lease expiry. Pause blocked the claim.
- The [report tests](../../lib/build/project-access.db.test.ts) exercised the HTTP route and direct operator CLI. The HTTP CLI used a fake transport. Conversation relay, approval, action and lease regressions passed.
- A separate in-process map test passed with 2,437 source records, 9,164 links and 161 pages. A reporting token failed even with matching evidence. Missing evidence and a partial map failed. The repeat changed zero records. The independent synthetic admission check denied replay and kept the receipt private.

These tests used synthetic requests only. They did not verify live credentials, service activation, real T3 ownership, release configuration or deployment. No full build or full application typecheck ran for this task.
