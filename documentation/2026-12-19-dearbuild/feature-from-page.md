# DearBuild 2.2d1b — Describe a missing feature on a scanned page

Local task `t3/add-feature-from-page` started at `9e19b630c11eacbe4e51a4de771186e0409e61b1`. **Keep shared writes disabled.** Only the isolated tests enable the existing identity switch. The [host policy](../../lib/auth/host-routing-policy.ts) classifies this API path as blocked. [Middleware](../../middleware.ts) returns 404 before it reaches the handler. Review exact first-party routing separately before browser use.

## Contract for Product

Offer existing features first. Use the [identity API](identity-api.md) to confirm or edit an existing record. Use the new command only when the owner explicitly describes a missing feature.

Send `POST /api/build/product-identity` with the signed-in Estio session and exact first-party Origin. Send `Content-Type: application/json` and same-origin Fetch Metadata. Omit query parameters and project headers. The existing [request reader](../../lib/build/owner-request.ts) checks UTF-8, duplicate keys and the 65,536-byte limit.

```json
{
  "action": "create-feature-from-page",
  "id": "feature-d3436b46-70b7-40a9-a40a-a8af8904d63d",
  "pageId": "file-1dc3c1c3a8fde3ad8e7516e7",
  "pageRevision": 1,
  "name": "Add source",
  "purpose": "Keep original notes when adding a URL",
  "primaryArea": "Studio",
  "app": "estio"
}
```

- Allocate `"feature-" + crypto.randomUUID()` once per explicit intent. Keep the lowercase version 4 UUID with the reviewed command. Never derive it from a label or page.
- Copy the exact page ID and positive revision from the current [workspace row](product-identity-view.md). The example uses a synthetic scan of Studio Library. Never submit code, an edge, an actor, a feature revision, aliases or prior keys.
- Use the strict [ownerIdentityRequest](../../lib/build/product-identity-api.ts) schema. After trimming, the name allows 1–160 UTF-16 code units and the purpose allows 1–1,000. Select CRM, Studio, Website or Platform. Select `estio`, `substo` or `both` explicitly. A shared selection requires both editions to apply.
- Expect HTTP 200 with only `{"id":"feature-d3436b46-70b7-40a9-a40a-a8af8904d63d","revision":1}` for this example. Validate the strict receipt, exact ID and revision 1. Refresh Product. Ignore late responses after the session or selection changes.

## Safe recovery

Every handler response uses `Cache-Control: private, no-store`. Use the [existing error bodies](identity-api.md#receipts-and-uncertain-outcomes).

| Result | Action |
| --- | --- |
| 401 or 403 | Clear private data and drafts immediately. Stop requests. |
| 404 | Close the review. The switch or routing gate can prevent access. |
| 400 | Correct the invalid command. |
| 409 | Refresh the page and inspect existing records, editions, aliases and links. Require a new review. Never copy a newer revision into a pending command. |
| 503, lost response or invalid receipt | Treat the result as unknown. Keep the exact command only in the authorized session. Inspect the ID and page. Allow an explicit retry of that same command. |

Never retry automatically. Never allocate a replacement ID to resolve uncertainty. If the ID is lost or attribution remains unclear, stop for authorized reconciliation. Do not log private requests or database details.

## Server checks and limits

The [service](../../lib/build/product-identity-store.ts) uses the [original actor](operator-recheck.md), pilot project, Build advisory lock and final account lock. A new assignment requires the handler-issued actor and the existing server switch. The [page check](../../lib/build/product-identity-page.ts) locks the reviewed row. It checks the saved scan, file ID, path, source revision, active marker, route and edition policy. An unchanged file can retain an earlier source revision. New scans start with stale implementation evidence. Neither freshness nor a scanner default of `both` establishes applicability. These checks trust the persisted inventory and do not inspect a live checkout.

The first version stops for review if the page already contains a feature in an overlapping edition, including an unmanaged feature. A different name alone cannot rule out a duplicate. It also checks overlapping feature and process names and approved aliases across areas. Comparison ignores case, spacing, punctuation and formatting characters after Unicode compatibility normalization. A matching draft suggestion, duplicate route, invalid containment or dangling work reference blocks creation. The service performs no semantic matching. It scans the pilot's page and subject records under the ledger lock. Production throughput remains untested.

The transaction inserts one owner confirmation and one directed `contains` edge. The private evidence binds the reviewed page ID, page revision and source revision. It cannot certify implementation. Product starts the feature in Ideas. The page, its draft and prior records stay intact. The command creates no job, Talk, memory event, implementation check or release observation.

Only the original owner can recover the unchanged first assignment with the exact normalized command and original link. A missing edge, changed page, later edit or conflicting ID requires review. A unique-index race rolls back before reauthorization. Recovery can only read an existing assignment. It cannot recreate either row.

Keep the [pilot audit](project-isolation-audit.md), effective privilege checks, compatible active and rollback readers, restore rehearsal and signed-in UI acceptance as rollout gates. Disable identity writes on every slot for rollback. Drain requests and reconcile uncertain results. Retain all records and compatible readers. No migration or grant change is part of this task. A Clerk-only sign-out during a transaction or a temporary account change reversed before the check can escape detection.

## Local evidence

Use the [isolated recipe](combined-checks.md) through both private client generations. Include these task changes in the source copy. Run from scratch with a disposable home and the canonical dependency link. Check the local heavy-work status first. This run used Node 26.6.0, Prisma 6.19.2 and PostgreSQL 17.10 on private Unix sockets.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/owner-request.ts","lib/build/product-identity*.ts","lib/build/product-memory*.ts","lib/build/product-links*.ts","lib/build/library-history.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/subject-briefing*.ts","lib/build/talk-identity.db.test.ts","lib/build/product-map-identity.test.ts","app/api/build/product-identity/route.ts","app/api/build/product-memory/route.ts","app/api/build/product-link/route.ts","app/api/build/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{access,operator-recheck.db,product-identity,product-identity-contract,product-identity-store.db,product-identity-api.db,product-identity-page.db,product-links,product-links-api.db,product-links.db,product-map-identity,product-memory,product-memory.db,product-memory-api.db,product-memory-store.db,library-history,subject-briefing.db,talk-identity.db,talk-policy,features,pages,workspace-view,workspace-scope.db,inventory-scope.db,retired-pages.db}.test.ts lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts
```

The [fixture](../../lib/build/product-identity-page.db.test.ts) called the actual handlers in process with synthetic Clerk and Next request context. It reconciled scanner output and read the real workspace through Product. Two simultaneous submissions returned one ID. Library contained one Estio idea. The owner memory read accepted that ID and denied the opposite edition. The earlier job, Talk, process assignment, private alias, import edge and control stayed intact.

Tests covered disabled access, malformed commands, retired and moved pages, wrong editions, conflicting routes, existing names, aliases, unmanaged links and concurrent duplicates. Account replacement during page and edge waits returned 403. A trigger failed the edge insert after the feature insert. All compared rows matched the original state after rollback. Separate copies of migrated tables permitted hostile foreign records. A first run exposed a test ID reused across race cases. The fixture now allocates an independent collision ID.

The final run passed all 226 tests with zero skips. Strict targeted TypeScript and Git whitespace checks passed. This run used no browser, live session, network service, shared database, provider or worker. It included no full build, release integration or deployment.
