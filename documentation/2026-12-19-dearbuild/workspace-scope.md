# DearBuild 2.1b2 workspace scope

Local task branch `t3/dearbuild-workspace-scope` starts at `716a973e052fd565c11557872da306e6b5b30f4a`. It uses the [pilot access contract](project-access.md) and [existing migration](project-migration.md). Keep this checkout for integration.

## Changes

- The authenticated operator route passes the server's project to the snapshot, guidance and file readers. Incomplete file selectors fail. The project filter precedes the 200-job limit. Edge reads and dependency counts require both endpoints in the project.
- Operator mutations keep advisory lock `741903211`. Scoped keys protect control, nodes, links and proposals. Writes check the relevant state and expected revision. A new node requires revision zero. A collision with a global key aborts the transaction.
- Routing and approval read the current project policy. Job checks cover scope, approval nodes, approval scope and conversation links from JSON and plan keys. File reads also check these links. Historical node revisions can differ from current revisions. A fresh approval records the current revisions of every distinct affected node.
- Linked approval locks the conversation by project and ID. The current plan must contain the task key. Previously started keys must resolve inside that project and plan. The plan update, queue resume and approval commit together. Ordinary approval leaves the pause setting unchanged.
- The [workspace response](../../lib/build/workspace-view.ts) lists permitted worker and checkpoint fields. It omits leases, attempt history, grant IDs, local checkout paths and unrecognized worker metadata. File contents require a separate request. Mutations return small receipts. The browser already refreshes after a successful command.

## Local checks

Generated Prisma Client 6.19.2 in a private scratch source copy with an independent dependency tree. No generation ran through the task checkout's dependency link. Used PostgreSQL 17.10 and [the disposable fixture](../../lib/build/test-postgres.ts) with fresh private Unix sockets. The fixture stops its own cluster and removes it after each test.

The focused suite passed 132 tests with zero skips. The first wider run lacked route directories, public assets and middleware. Restoring those tracked inputs and Next configuration in the scratch copy resolved the fixture errors.

```bash
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
node --import tsx --test --test-concurrency=2 lib/build/{access,atlas-inventory,build,conversations,design-system,experience,external,features,pages,project-access.db,retired-pages.db,story,talk-policy,watch,worker-diagnostics,workspace-scope.db}.test.ts lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts
```

[Workspace tests](../../lib/build/workspace-scope.db.test.ts) preserve the migrated tables in a separate schema. Disposable copies retain uniqueness and omit foreign keys to permit hostile links. The pilot constraint stays on the project table. The test verifies one project and zero memberships.

- Missing and forged contexts failed before control creation. A foreign control supplied no guidance and accepted no changes. The pilot job remained visible behind 205 newer foreign jobs. Foreign files, nodes and invalid edges supplied no content.
- A generated feature ID collided after an earlier feature write. The original draft, feature count and link count remained intact. Wrong-project JSON references and stale revisions prevented approval, feedback and memory changes.
- A forced failure after approval rolled back the plan, pause setting and job. Two approvals raced the same proposal. Exactly one succeeded. Starting a saved plan through the conversation helper also passed.
- Foreign links and automatic approvals changed neither difficulty nor the pilot budget. Three eligible pilot proposals received policy approval. The fourth remained proposed. Revoking a working task preserved the lease in storage and omitted it from the receipt.

Focused strict TypeScript passed with no emit or incremental cache. The scratch configuration extended the repository configuration. Entry points were the operator and worker routes, access tests, three database test files and the workspace view. This included the store, conversation module and their imports. The tested source files matched the checkout byte for byte. The staged diff passed `git diff --cached --check`.

## Boundaries for integration

The combined GET route still calls the conversation readers. Task 2.1b3 owns those queries, archive effects, thread mirrors, history, relay and plan creation. This task only passes project context through shared helper calls in `talk.ts` and `worker()`. The positive plan test exercises that wiring only.

Reconciliation, inventory, daily admission, worker claims, worker context, renewals, completions, quotas outside operator controls and credential binding remain separate work. The server still reads the existing pilot release manifest. Global IDs, legacy defaults and the single-project constraint remain. Keep onboarding disabled until the [remaining checks](phase-2.md) pass.

No shared database, live credentials, paid service, real worker, full build, full typecheck, push or deployment was used. No signed-in browser or production acceptance is claimed.
