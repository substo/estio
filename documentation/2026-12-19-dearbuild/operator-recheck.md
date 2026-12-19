# DearBuild P1.1 — Operator authority through commit

19 December 2026 · Local candidate on `t3/build-operator-authorization` · Base `cb67b22e45bc0e017a87aa271e3f94c0498cfb5c`

## Scope and ordering

The [pilot contract](project-access.md) still requires the Estio host, a signed-in Estio platform administrator and no impersonation. Commands require a same-origin POST. The server selects `estio-pilot`. Location, project membership, a supplied ID and worker or reporting credentials confer no interactive authority.

- [Project access](../../lib/build/project-access.ts) issues a frozen actor per gate call. It distinguishes a read from a checked POST by object identity. Copies and raw IDs fail. The [route](../../app/api/build/route.ts) passes this actor to the writer. Attribution uses the internal account ID.
- [Shared transactions](../../lib/build/store.ts) take advisory lock `741903211` and recheck the account before control initialization. This covers nodes, edges, drafts, controls, Design, memory, stories, workflow commands, proposals, approvals and other operator actions. The [confirmation service](../../lib/build/product-identity-store.ts) shares this check. Lookup keeps its repeatable-read transaction.
- [Talk](../../lib/build/talk.ts) keeps the shared lock for job mirrors and Start. An interactive approval callback binds the account, transaction and project. Worker sync uses the existing fresh Start evidence and separate T3 attribution. Reporting and direct database tools retain their own authority.
- Other Talk writes stay independent. Creation holds a shared lock on the scoped control while selecting the profile and inserting the conversation. Replies, history, archive and reopen lock their conversation. These paths check the actor after those waits. Workspace GET locks only eligible archive candidates in ID order, then checks the account and conditionally updates the batch in one transaction. The state, timestamp and plan comparisons remain. An ordinary GET without candidates starts no archive transaction.
- Interactive writes use read committed isolation. A final `SELECT … FOR SHARE` checks the same internal ID, Clerk ID, Estio realm and `PLATFORM_ADMIN` role. It runs after all Build statements, including waits inside inserts and updates. This order avoids holding the account while waiting on Build rows. A prior revocation rolls back all staged changes. A later account change waits for commit. Keep all effects inside the transaction. A lost authorization returns HTTP 403 with only `{"error":"Forbidden"}` and `Cache-Control: no-store`.

## Local verification

The [regression](../../lib/build/operator-recheck.db.test.ts) called the real HTTP handlers in process. [Fixtures](../../lib/build/test-postgres.ts) simulated Clerk and Next request context. They used the actual platform gate, PostgreSQL account lookup and server-issued actors. No membership was needed.

1. Confirm a feature and check that its alias has no links. Hold advisory lock `741903211`. Submit a confirmed page-to-feature edge. Observe the waiting transaction in `pg_locks`. Demote the administrator and release the lock. The new assertion failed on the original candidate with HTTP 200. The fixed handler and a fresh request both returned 403. All five Build tables matched their prior values. After restoration the alias still had no links. A fresh authorized submission produced the verified link.
2. Block node, draft, control, Design, Talk, mirror, approval, Start and automatic archive writes. Change the role, realm or Clerk binding. The rebinding cases gave the original Clerk ID to another administrator. Denial preserved all compared rows, including product history, queue state and plan markers. Independent Talk edits also succeeded while another transaction held the shared Build lock.
3. Force an error on the second Start approval. The first approval, new proposals and queue resumption rolled back together. A fresh Start succeeded. Pause commit with a deferred fixture trigger. A concurrent row-lock probe could lock the unrelated account and had to skip the operator.

Use the [isolated recipe](combined-checks.md) with the current schema in scratch. This selection used Node 26.6.0, private Prisma Client 6.19.2 and disposable PostgreSQL 17.10 clusters on private Unix sockets.

```zsh
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
nice -n 18 node --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/operator-recheck.db.test.ts \
  lib/build/{access,build,conversations,talk-policy,design-system,external,features,product-identity,product-identity-contract,project-access.db,conversation-claim.db,conversation-scope.db,daily-scope.db,product-identity-store.db,watch-receipts.db,worker-action-scope.db,worker-leases.db,workspace-scope.db,worker-identity.db}.test.ts \
  lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts
```

**187 tests passed, zero skipped.** Targeted strict TypeScript passed with no emit or incremental output. Entry points covered the Build API routes, Design page, access test, product identity modules, all Build database tests and the external, recheck and story scripts. The diff passed the whitespace check.

## Limits

The gate checks the Clerk session, host and impersonation at request entry. The transaction verifies the current database binding and role. It cannot observe a Clerk-only sign-out during the request or a temporary change restored before the check. A database failure or timeout still fails the request separately. No production privileges, live sessions, shared data, external services, worker process, browser, full build or deployment were tested.

Keep identity writes confined to fixtures. [Other audit findings](project-isolation-audit.md), reader rollout, restore rehearsal and activation gates remain separate. This change adds no identity linking, browser behavior, membership policy, schema change or activation.
