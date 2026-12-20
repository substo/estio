# DearBuild 2.2b2 — Current product records in the workspace

Local task branch `t3/dearbuild-identity-view-projection` started at `949b14706f5fbf17bb0e1a6751612acf358d52b5`. Keep identity writes in disposable fixtures through the project audit and reader rollout.

## Browser contract

The [snapshot](../../lib/build/store.ts) uses the [workspace view](../../lib/build/workspace-view.ts) for the existing operator GET. The workspace and Product components import the same `WorkspaceNode` type. Never submit that view as a replacement storage record.

- The existing row ID identifies a confirmed subject. The view retains its current name, purpose, edition and product. Managed features and processes have a typed `primaryArea`. Processes require that field. The view contains no identity object, confirmations, actors, timestamps of confirmation, earlier names, aliases or prior keys.
- Page history retains the removal marker, route, section, source paths and owner name. Product keeps the naming and observation fields used for edition inference. Draft review receives the proposed purpose, feature names and node revision. References retain the displayed note, observation, status, URL and latest/seen comparison. Poll bookkeeping stays private.
- The browser receives graph links without stored evidence and jobs without their approval records. Server checks still validate the original job scope and approval links. Stored checks, source revisions and draft provenance stay on the server.
- The reader validates the full strict node and edge contracts before projection. It also checks identity ID namespaces and rejects confirmations ahead of the stored revision. Invalid evidence fails the entire refresh with a generic error. The existing workspace retains its last successful data and marks refresh failure. Check legacy records for incompatible shapes before rollout. Never remove evidence to make the view load.

## Other readers and limits

- [Product](../../lib/build/features.ts) still derives background entries from scheduled and queue files. A confirmed process survives in the snapshot under its assigned ID. This change adds no process listing, status inference, name matching or route transfer. A confirmed identity alone proves no implementation or release.
- [Talk](../../lib/build/talk.ts) still uses a display name and paths when proposing work. It does not retrieve prior identities. Resolve earlier links via the [authorized lookup](product-identity-store.md) in a concrete edition during 2.2c. A browser filter cannot authorize a lookup.
- The worker uses a separate bounded node summary. Its existing claim protocol still returns the job approval, task actor, lease and direct links to the authenticated worker. Talk keeps its separate transcript, plan and replay data. Neither path copies product confirmations. The checks distinguish a task approver from a product confirmer. They do not redact identical words independently entered in descriptions, source evidence, messages or other free text.
- Inventory reconciliation still parses the full map. Draft, watch, daily review and worker readers use stored records. Older parsers reject managed features and processes. Older web slots can still expose raw specs. Drain incompatible readers and writers before any shared write. Keep a compatible rollback revision and preserve history. See [storage and recovery](product-identity-store.md) and [workspace scope](workspace-scope.md).

## Local verification

Used the [isolated setup](combined-checks.md) with a private Prisma Client 6.19.2 generated from the task schema. Copied the changed files into scratch. PostgreSQL 17.10 ran on private Unix sockets. The [database fixture](../../lib/build/product-identity-store.db.test.ts) simulated Clerk and request headers. It used the real approval service, administrator check, operator GET and worker POST handlers in process with synthetic credentials.

```bash
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
node --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{access,features,pages,product-identity,product-identity-contract,product-identity-store.db,workspace-view,workspace-scope.db,retired-pages.db,watch-receipts.db,worker-action-scope.db,conversation-claim.db}.test.ts
```

All 77 tests passed with zero skips. The snapshot, GET, inspection claim and Talk poll omitted private identity fields and values. The claim covered a directly affected process and a linked feature. The original rows stayed identical. Authorized alias and key lookups still worked. A lookup in the other edition found no process. The fixture also compared Product maps before and after projection and checked restoration from a private dump.

[Projection tests](../../lib/build/workspace-view.test.ts) cover exact browser fields and invalid evidence. The retired-page fixture now checks stored history directly and exercises the map with browser nodes. The action fixture uses a valid page for its snapshot check.

Focused strict TypeScript used the repository configuration with emit and incremental output disabled. Entry points were `lib/build/{product-identity*,workspace-view*,workspace-scope.db.test,retired-pages.db.test,worker-action-scope.db.test}.ts`, `app/(main)/dearbuild/workspace.tsx` and both Build route handlers. No full build, full typecheck, signed-in browser, shared database, provider call, worker execution, push or deployment ran.
