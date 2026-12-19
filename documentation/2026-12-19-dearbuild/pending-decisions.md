# DearBuild 2.4c1 — Pending owner decisions

Local candidate on `t3/pending-review-reader`, based on `0f35cd4b`. The [reader](../../lib/build/pending-decisions.ts) has no application caller. The memory handler, switches, schema, owner interface and execution paths stay unchanged.

## Handoff for Needs you

The [browser contract](../../lib/build/pending-decisions-api.ts) reserves `{"action":"pending-decisions"}` for a future private read. The current route does not accept it. Follow the [memory API](memory-api.md) gate, rollout, body and no-store rules. Pass the original server-issued administrator to `readPendingDecisions(issued)`. Never accept an actor or project from the body.

- Validate successes with `pendingDecisions`. Only `complete` with zero items supports an empty pending list for this snapshot. `truncated` contains the first 32 verified references. Show a warning. More proposals exist.
- `incomplete` has no items. The reason is `limit` for a read budget or `evidence` for unresolved records. Show that pending reviews could not be established. Do the same for malformed responses and failed requests.
- Map the snapshot's server-only `denied`, `review` and `unavailable` outcomes to the existing 403, 409 and 503 handling. Clear private state on denial. Ignore obsolete successes. Preserve unsent drafts within the authorized session when refreshing.

Each item identifies a `decision` or `goal`. Its `target` is the [owner memory target](../../lib/build/product-memory-api.ts). Match the permanent ID, kind, current node revision and applicable edition against fresh Product data for the display name. Keep `estio`, `substo` and shared `both` separate. Never substitute a page, alias, neighboring feature or different edition.

On explicit selection, request `read` with this exact target and `afterPosition: item.position - 1`. Require the first row to match position, record ID, event ID, revision and proposal kind. Require `head: true` and `status: "draft"`. Use only that response's original feedback, active guidance and review data. Stop and refresh on any mismatch. An older acceptance can remain active during an edit. A reference grants no approval.

## Cost and limits

The [snapshot](../../lib/build/subject-briefing.ts) rechecks the issued actor, verifies the account before lookup and locks it before returning. One repeatable-read transaction loads project events in subject, app and position order. One additional query locks the referenced nodes for share. There are no per-feature or per-journal database calls. A concurrent identity update can invalidate the read.

- Read at most 1,024 events plus one overflow row. Check at most 128 distinct subjects. Limit each node specification to 128 KiB of PostgreSQL JSON text. A sentinel row detects excess node results.
- Replay every exact journal with [owner verification](../../lib/build/product-memory-store.ts) before limiting output. Include only the latest draft per record. Order by ascending ASCII record ID. Order conveys no priority. The projection omits names, prose, attribution, sources and history. Treat IDs as untrusted opaque values.
- Old feedback and settled events consume the project budget. Above it the whole list becomes incomplete. There is no pagination or maintained index of pending heads. Larger projects need a verified way to continue across consistent snapshots. Production latency and lock contention remain unmeasured.
- Existing limits on Clerk-only sign-out, privileged rewrites and missing journal suffixes still apply. The snapshot can become stale immediately. Held conversations and other owner questions remain separate work.

## Local evidence

Used the [guarded setup](combined-checks.md) with temporary source and home directories, private Prisma packages and both generated clients. The script copied the task sources into the fixture before checking them and removed it on exit. Node 26.6.0 ran serially. PostgreSQL 17 used disposable private Unix sockets. Clerk and request headers were simulated.

```zsh
node_modules/esbuild/bin/esbuild lib/build/pending-decisions-api.ts --bundle --platform=browser --outfile=browser.js
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{pending-decisions.db,product-memory-api.db,product-memory-store.db,subject-briefing.db,product-identity-store.db,operator-recheck.db,product-memory,library-history,access}.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/pending-decisions*.ts","lib/build/product-memory-store.db.test.ts","lib/build/subject-briefing.db.test.ts","lib/build/operator-recheck.db.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 90 tests passed with zero skips. Strict targeted TypeScript, browser bundling and Git whitespace checks passed. The first type check caught an inferred test page type without `related`. The test now parses the fresh page with the existing schema.

The [fixture](../../lib/build/pending-decisions.db.test.ts) returned five proposals from 30 events in one local read of 4.7 ms. This single observation includes the simulated gate and result assertion. The renamed Library feature retained its ID. Its Estio edit at position 22 reopened revision 8 beside active revision 4. Substo, shared, search on the same page and an assigned process had separate references.

The checks covered account replacement, demotion, concurrent append, foreign collisions, malformed copies, query failure, read limits and output truncation. Repeated reads preserved events, nodes, links, controls, jobs and conversations. No live sign-in, shared database, browser session, worker, full build or deployment ran.
