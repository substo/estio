# DearBuild 2.2d1 — Private owner identity API

Local branch `t3/dearbuild-owner-identity-api` started at `4f35ccd1b3ee3f8353c6058c0acf80b0dabf0841`. **Keep shared writes disabled.** Only the exact server setting `DEARBUILD_OWNER_IDENTITY_ENABLED=1` opens the [handler](../../app/api/build/product-identity/route.ts). Only the disposable test sets it. The [memory API](memory-api.md) has its own switch.

## Request contract for Product

Send `POST /api/build/product-identity` with the signed-in Estio session and exact first-party Origin. Use `Content-Type: application/json` with optional `charset=utf-8`. Fetch Metadata must say `same-origin` if present. Omit query parameters and project headers. The [shared request reader](../../lib/build/owner-request.ts) accepts at most 65,536 UTF-8 bytes, including whitespace and escapes. A declared decimal length must match the bytes read. Invalid UTF-8, duplicate JSON fields, unknown fields and extra selectors fail.

Use [OwnerIdentityRequest, ownerIdentityRequest, OwnerIdentityReceipt and ownerIdentityReceipt](../../lib/build/product-identity-api.ts). Send the whole reviewed command. These examples use synthetic data.

| Owner action | JSON body |
| --- | --- |
| Confirm an existing Library feature | `{"action":"confirm-feature","id":"library-add-source","revision":1,"name":"Add source","app":"estio","primaryArea":"Studio","aliases":[],"priorKeys":[]}` |
| Rename it and approve two lookups | `{"action":"confirm-feature","id":"library-add-source","revision":2,"name":"Import video","app":"estio","primaryArea":"Studio","aliases":["Add source"],"priorKeys":["area:old-library"]}` |
| Assign a separate process | `{"action":"assign-process","id":"op-40583f0d-fa63-4a05-95f9-c54bcb5c7859","revision":0,"name":"Sync","purpose":"Keep notes","app":"estio","primaryArea":"Studio","aliases":[],"priorKeys":[]}` |
| Rename the assigned process | `{"action":"edit-process","id":"op-40583f0d-fa63-4a05-95f9-c54bcb5c7859","revision":1,"name":"Refresh","app":"estio","primaryArea":"Studio","aliases":[],"priorKeys":["process:sync"]}` |

- Take the exact ID and revision from the reviewed [workspace row](product-identity-view.md). Edits and first feature confirmations require revisions 1 through 2,147,483,646. A feature must exist with kind `feature` and a valid [feature ID](../../lib/build/contract.ts). A page, file, generated area, story or label cannot supply a missing subject. Creating a feature from a page requires separate work.
- Choose `estio`, `substo` or `both`. Only a first confirmation can narrow an existing `both` feature. Choose `CRM`, `Studio`, `Website` or `Platform` explicitly. Keep the approved edition and area on each edit. Only assignment takes `purpose`.
- Names and aliases allow 1–160 UTF-16 code units after trimming. Purpose allows 1–1,000. NUL and unpaired surrogates fail. Supply only new approvals in both arrays. Each allows up to 12 entries. Use empty arrays for no additions. The [store](product-identity-store.md) retains up to 32 confirmations. An unchanged name with no additions conflicts after confirmation.
- Use `area:<slug>` for features and `process:<slug>` for processes. Each key allows up to 120 characters. Use lowercase ASCII letters and digits with single hyphens between words. Overlapping editions cannot claim the same prior key. Repeated keys and aliases on one record conflict. Alias comparison ignores case and repeated whitespace.
- Earlier names stay private unless the owner explicitly adds an alias. Shared names and aliases can require [link review](product-link-api.md). Never infer links from a name. Keep a task link separate even when its ID equals a feature ID.

## Receipts and uncertain outcomes

Every response uses `Cache-Control: private, no-store`. HTTP 200 returns only the permanent ID and resulting revision. The first example returns `{"id":"library-add-source","revision":2}`. Validate the strict schema, same ID and submitted revision plus one. Refresh Product before another change. Ignore late responses after the session or selection changes. Never log commands, error details or private history.

| HTTP | Exact JSON body | Action |
| --- | --- | --- |
| 403 | `{"error":"Forbidden"}` | Apply [denial handling](access-denial-view.md) immediately. Clear private data and drafts. Handle upstream 401 the same way. |
| 404 | `{"error":"Product identity disabled"}` | Close identity review and stop submissions. |
| 400 | `{"error":"Invalid product identity request"}` | Correct the input. |
| 409 | `{"error":"Product identity conflict"}` | Refresh the exact ID. Require new review. |
| 503 | `{"error":"Product identity unavailable"}` | Treat the outcome as unknown. Preserve the command only in the authorized session. |

Treat transport failures and malformed successes as unknown too. Never retry automatically.

1. For a new process, allocate `"op-" + crypto.randomUUID()` once before submission. Keep the same ID and command for an explicit retry. The same owner can recover the same receipt while the exact normalized assignment remains at revision 1. This includes alias and key order. A changed assignment, different owner or later revision conflicts. Direct internal assignment still rejects an existing ID.
2. After an uncertain feature confirmation or edit, refresh the exact record. An explicit retry at the original revision can commit only if that revision still matches. Every stale edit conflicts, including a replay after success. Never copy a newer revision into the earlier command.
3. Inspect the current name, area and edition. Check approved aliases and prior keys using the authorized link reader. A visible match alone cannot prove attribution. If the assignment ID was lost or evidence remains ambiguous, stop for authorized reconciliation. Never allocate a replacement ID to resolve uncertainty.

## Authority and rollout

The [pilot gate](operator-recheck.md) checks an Estio platform administrator, host, origin and absence of impersonation before rollout state or body access. The server selects the project. A fresh gate after streaming can veto the original account. A replacement account with the same Clerk ID cannot take over.

The [service](../../lib/build/product-identity-store.ts) uses the existing ReadCommitted Build transaction and advisory lock. It locks the scoped node for update and checks the account through commit. A unique-index race rolls back before reauthorization. The next transaction can only recover a matching assignment. The normal control initialization remains. The handler changes no decisions, links, job approvals or Talk selections. It grants no execution authority.

Keep writes in disposable fixtures pending the [pilot audit](project-isolation-audit.md), effective privilege checks, compatible active and rollback readers, restore rehearsal and signed-in UI acceptance. Check [stale Talk selections](talk-identity.md) and denial recovery first. For rollback, disable the switch on every slot. Drain in-flight requests. Reconcile uncertain outcomes. Keep compatible readers, IDs, links and history. No schema or grant changes are required by this patch.

## Offline rehearsal

Follow the [isolated recipe](combined-checks.md) through both private client generations. Use the candidate sources and a disposable home. The focused run used Node 26.6.0, Prisma 6.19.2 and PostgreSQL 17.10 on private Unix sockets. Check the local heavy-work gate first.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/owner-request.ts","lib/build/product-identity*.ts","lib/build/product-memory*.ts","lib/build/product-links*.ts","lib/build/library-history.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/subject-briefing*.ts","lib/build/talk-identity.db.test.ts","lib/build/product-map-identity.test.ts","app/api/build/product-identity/route.ts","app/api/build/product-memory/route.ts","app/api/build/product-link/route.ts","app/api/build/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{access,operator-recheck.db,product-identity,product-identity-contract,product-identity-store.db,product-identity-api.db,product-links,product-links-api.db,product-links.db,product-map-identity,product-memory,product-memory.db,product-memory-api.db,product-memory-store.db,library-history,subject-briefing.db,talk-identity.db,talk-policy,features,pages,workspace-view,workspace-scope.db}.test.ts lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts
```

All 211 tests passed with zero skips. Strict targeted TypeScript passed without emit or incremental output. The [HTTP fixture](../../lib/build/product-identity-api.db.test.ts) called the real handlers in process with simulated Clerk and Next headers. Tests covered disabled and malformed requests, byte limits, account replacement during streaming and index recovery, demotion during waits, competing approvals, rollback and redaction.

The Library rehearsal confirmed an existing feature, recorded feedback, drafted and accepted a decision, then renamed the feature with an explicit alias. The [briefing reader](subject-briefing.md) returned the same decision revision 2 and feedback revision 1 by ID, alias and prior key. Talk flagged the old discussion for review. It rejected a stale selection and accepted the updated selection. A same-named Substo sibling received no memory. A later same-edition name collision required review. A story-only job remained separate. The original task, approval, containment edge, control and journal stayed intact.

These checks used synthetic data. Clerk-only sign-out during a transaction and changes reversed before the account check can escape detection. No signed-in browser, shared database, live privileges, external request, worker process, full build or deployment was tested.
