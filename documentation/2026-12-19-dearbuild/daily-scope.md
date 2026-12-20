# DearBuild 2.1b4b2 and 2.1b5 job selection

Local branch `t3/dearbuild-daily-selection` starts at `d139507ff7c6e66df3b2c41fefcb2a3cb65b7c64`. Keep the registered checkout for integration.

## Selection rules

[The worker store](../../lib/build/store.ts) uses the [server project](project-access.md) and advisory lock `741903211`. It locks the project's control row before recording presence and the optional catalog. Daily admission retains that update. Only expired working or stopping jobs in this project enter `blocked-lease-expired`. Expiry leaves the lease in place.

- Poll returns up to ten due, active, checkable references, including while paused. Reports recheck eligibility and revision. The first successful result sets the baseline. A repeat within the check interval leaves the row unchanged.
- The review order remains changed watches, undescribed pages without drafts, then unverified pages. Only current pages qualify. A retired page can remain the rotation cursor. An unresolved cursor stops admission. A watch consumes no rotation step.
- A watch needs a project link from the reference to an active page. A removed-only watch stays pending. A mixed watch can select an active page. The UTC day key must insert exactly one job before the watch or cursor changes. A collision aborts the transaction.
- The daily grant requires the current policy, its enabled review profile, reported allowance and read-only Git access. A queued daily approval must still match that grant, page revision and source paths. Manual approvals remain separate.
- Project writer and workflow fences precede selection. A blocked action needs an explicit stopped acknowledgement. The claim locks up to 100 approved, unleased jobs in creation order. It verifies the complete saved scope, policy, approved profile, distinct node set and current revisions. Invalid approvals retain their evidence in `blocked-stale-approval`.
- A linked task must resolve to a planning conversation in this project. The plan must include the started key and resolve all started jobs. A conflicting checkpoint or execution thread fails. A missing model cannot silently redirect the task. Capacity fallback requires a stopped writer and an eligible profile in a different quota bucket.
- Context checks the project and both graph endpoints before applying the existing limits. The worker receives the same job, conversation, context and playbook fields. The lease lasts 60 seconds.

## Local verification

Used a private scratch source copy and independent copies of the installed dependencies. Generated Prisma Client 6.19.2 only there. [The database fixture](../../lib/build/test-postgres.ts) created disposable PostgreSQL 17.10 clusters on private Unix sockets. No shared database or live credentials were used.

```sh
NODE_ENV=test DATABASE_URL=postgresql://127.0.0.1:1/dearbuild_fixture \
  DIRECT_URL=postgresql://127.0.0.1:1/dearbuild_fixture \
  DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin \
  node --import tsx --test --test-concurrency=2 --test-reporter=tap lib/build/{access,build,conversations,daily-scope.db,experience,features,inventory-scope.db,pages,project-access.db,retired-pages.db,talk-policy,watch,worker-diagnostics,workspace-scope.db}.test.ts
```

All 91 tests passed with zero skips. [The selection tests](../../lib/build/daily-scope.db.test.ts) preserve the migrated tables in a separate schema. Disposable copies allow overlapping IDs, keys and thread IDs, invalid endpoints and a simulated global key collision.

- Foreign rows stayed unchanged. More than 200 foreign watches and 100 earlier foreign approvals could not displace pilot work. Invalid links could not consume the context limit. A pilot claim succeeded while a second transaction held foreign control, node, task and conversation locks.
- Two simultaneous requests obtained one daily job and one lease. Repeated scans and the next day did not replay the watch. Local and foreign key collisions and a forced lease failure rolled back the heartbeat, job, watch and cursor.
- The checks covered pause, CLI opt-ins, missing and low allowance, exhausted capacity, stale revisions, changed or revoked grants, invalid approval sets, replaced plans and blocked actions. The retired-pages, workspace and inventory regressions passed.

Focused strict TypeScript passed for the worker route, store, selection, workspace, inventory and retired-pages database tests and their imports. The scratch configuration extended the repository settings with no emit or incremental cache. The tested store and selection tests matched the checkout byte for byte. The staged diff passed the Git whitespace check.

## Integration limits

Keep the [pilot and global key constraints](project-migration.md). The existing watch protocol has no per-poll token. The check interval suppresses immediate replays. It cannot prove the origin of a report after another interval. Repository provenance, conversation relay, actions, renewal, completion, credentials and [worker admission](worker-admission.md) still require separate integration checks. These changes activate no service and grant no new access. No real worker, provider, full build, repository-wide typecheck, push or deployment ran.
