# DearBuild 2.2b1 — Confirmed product identity

Local branch `t3/product-identity-storage`, based on `aa54bff3557f288bfaefe7ccb142ad056be8d6b0`. The [internal service](../../lib/build/product-identity-store.ts) uses the [pilot access checks](project-access.md) and [2.2a resolver](product-identity.md). No schema change, new graph, public command, UI or worker integration is required for these tests. **Keep writes confined to disposable fixtures until the project audit and reader rollout.**

## Internal contract

- `confirmProductIdentity(request, command)` requires the existing Estio administrator session and a same-origin POST. The server selects the project and actor. A worker credential, project context or JSON actor cannot authorize it. The pilot still uses the platform gate. No project membership is created or assumed.
- Use `confirm-feature` with an existing feature ID and its positive revision. Supply the reviewed name, primary area, app, aliases and prior keys. On first confirmation the operator can narrow `both` to a single edition. Later edits must retain the area and edition. The write keeps the node ID, intent, journey, source fields and checks. No job, conversation or edge needs a rewrite.
- Allocate a process ID once with `newProcessId()`. Keep it for retries. Use `assign-process` at revision zero with an explicit purpose. Use `edit-process` at the current revision for later changes. A process is a separate approved BuildNode with an opaque UUID. Code and queue files remain resources. A process confirmation gives no evidence that the implementation exists or was released.
- Supply only **new** approvals in `aliases` and `priorKeys`. Use empty arrays for no additions. Each entry in `spec.productIdentity.confirmations` stores the authenticated internal actor ID, server time, resulting revision and any previous name. Previous names are history only. Only explicit aliases and prior fragments participate in matching. The contract permits 32 confirmations per subject and 12 additions of each type per confirmation. It rejects overflow without dropping history.
- Feature history accepts `area:<slug>` and process history accepts `process:<slug>`. A prior key can have one confirmed owner across overlapping editions. Exact IDs retain their own namespace. Job, page and technology links cannot be claimed. Two operators can confirm the same alias for distinct subjects. The resolver returns competing candidates for review. A current process display key alone also requires review.
- Writes use the shared Build transaction and advisory lock `741903211`. After the wait the service locks and rechecks the Estio account, Clerk binding and administrator role. It checks project, kind and revision before writing. A stale write or duplicate assignment fails. Ordinary node replacement cannot create or remove identity. A draft can reuse an existing unmanaged feature only if the page already contains that same feature. A collision with a managed subject aborts the draft.

For example, confirm Library's Add source feature at its stored revision. Submit the same ID and returned revision with the name Import video. Include Add source in `aliases` only if the owner approves that lookup. A distinct alias such as Add videos requires the same explicit decision.

## Scoped lookup

`lookupProductIdentity({ app: "estio", name: "Add videos", primaryArea: "Studio" })` authenticates the reader and rechecks the account. It reads stored identities and directed edges in one repeatable-read snapshot. Select Estio or Substo explicitly. Only confirmed records in the pilot and selected edition enter the resolver. The SQL joins require the same project on the edge and both endpoints.

| Direction | Relation | Evidence |
| --- | --- | --- |
| Page to subject | `contains` | Page route and current or historical containment |
| Subject to resource | `uses`, `reads`, `writes` | Direct operation dependency |
| Subject to rule | `governed-by` | Applicable rule |

A scanner default of `both` needs corroboration. A page must have a matching source path, route and applicable host policy. Unknown scope and unqualified scanner resources supply no links. The resolver checks edge coverage, revision, freshness and checks. Removed pages remain historical. Neither a moved page nor a matching story, label, slug or file assigns ownership. Missing access or invalid stored identity fails the read. An unknown match never authorizes creation.

## Rollout and recovery

1. Keep this helper disconnected through 2.1b6. Audit direct writers, account privileges, project scope and edition handling first. The existing operator snapshot returns raw node specs. Before shared writes, restrict the snapshot's identity history and attribution, and review all other consumers. Product and Talk still use their existing grouping and navigation.
2. Roll out the new strict reader and ordinary write guards to every web slot, worker and direct tool before storing either new shape. Drain older processes and establish a compatible rollback revision. The old reader rejects both the extra field and the process kind. Even inventory reconciliation parses the full map.
3. Rehearse restore and compare scoped IDs, history, links and existing jobs before any approved pilot write. If a rollback is needed after a write, stop identity writes and retain a reader-compatible revision. Preserve all records. Do not remove the metadata, downgrade to an incompatible parser or replace the database with an old snapshot that loses later work.

## Local verification

Used the [isolated setup](combined-checks.md) with a private Prisma Client 6.19.2 generated from the task schema. PostgreSQL 17.10 ran on temporary private Unix sockets. The [database fixture](../../lib/build/product-identity-store.db.test.ts) simulated Clerk and Next request context. It used the real admin gate, account query, Build operator, persistence service, graph projection and resolver.

```bash
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
node --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{access,build,features,pages,product-identity,product-identity-contract,product-identity-store.db,workspace-scope.db,inventory-scope.db,retired-pages.db}.test.ts
```

All 70 tests passed with zero skips. Strict TypeScript passed without emit or incremental output. Entry points were `lib/build/product-identity*.ts`, `lib/build/workspace-scope.db.test.ts`, `app/(main)/dearbuild/workspace.tsx` and `app/api/build/route.ts`.

- The Library rename retained the Product job mapping, historical approval, archived conversation and curated edges. The old name stayed unresolved until explicit confirmation. Process IDs survived renames. Only reviewed prior keys matched.
- One competing edit and one competing key assignment succeeded in their respective races. Revoking the administrator role during the lock wait denied the pending write. A forced late failure and a draft collision rolled back every change.
- Checks covered opposite editions, scanner defaults, reversed links, stale and removed pages, aliases, duplicate keys and unknown results. A repeated inventory changed zero records. A private dump and restore preserved all compared rows and lookup results. Separate copies of the migrated tables allowed hostile foreign IDs and edges without relaxing pilot constraints.
- A separate scratch run loaded the exact `nodeSpec` from `aa54bff3`. It accepted the original feature and rejected both new persisted shapes. The current reader accepted them.

No full build, full typecheck, real session, shared database, provider, live worker, release operation or deployment ran for this task.
