# DearBuild 2.2c2b1 — Private Product link API

Branch `t3/product-link-api` starts at `c723b5317dc45cfacd91705d7ddf2151832e64c2`. This step connects the [link reader](product-links.md) to a [new POST handler](../../app/api/build/product-link/route.ts). The job result now includes a read-only summary. The subject result includes its approved primary area. The existing browser still uses its previous lookup.

## HTTP contract

Send one same-origin `POST /api/build/product-link` with `Content-Type: application/json`. Use the normal Estio session. Omit query parameters. The handler requires the matching first-party Origin and checks Fetch Metadata when present. It limits the UTF-8 body to 4,096 bytes, including streamed bodies. All handler responses use `Cache-Control: private, no-store`.

Use [ProductLinkQuery, ProductLinkResult and productLinkResult](../../lib/build/product-links.ts). Supply the original `location.hash` or one alias. The server decodes a fragment once. Keep the leading `#`. Use `productHash({ kind, id })` for new job and subject links. IDs retain the 120-character Build grammar. Generated keys allow 512 characters. Aliases allow 160 characters. Extra fields, mixed selectors and project overrides fail.

Omit `app` for the initial **Both apps** view. Only `"estio"` and `"substo"` select an edition. The [reader](../../lib/build/product-links.server.ts) checks scoped jobs first for raw and typed job links, independent of the edition. Typed subject links bypass jobs. A missing typed job stays missing. The lookup uses the complete ID, including any `job:` prefix. A job key alone does not qualify.

For an unfiltered Product lookup, the reader checks both concrete editions in one snapshot. One eligible result and one unknown can open. Two identical results can open. Different destinations or one match and one review require an edition choice. A review without a match stays a review. A failed read in either required edition stops the lookup. An approved alias matches after case and whitespace normalization. A similar name, route, story or process label cannot establish identity.

### Example JSON exchanges

These examples use synthetic data. A job and a confirmed subject share the first ID. Two subjects have the same approved alias in different editions.

| Request body | HTTP 200 response body |
| --- | --- |
| `{"hash":"#external-t3:example"}` | `{"kind":"job","id":"external-t3:example","title":"Import video","state":"external-working"}` |
| `{"hash":"#!job/external-t3:example","app":"substo"}` | `{"kind":"job","id":"external-t3:example","title":"Import video","state":"external-working"}` |
| `{"hash":"#!subject/external-t3:example"}` | `{"kind":"subject","id":"external-t3:example","primaryArea":"Studio"}` |
| `{"hash":"#job:old"}` | `{"kind":"job","id":"job:old","title":"Import video","state":"revoked"}` |
| `{"hash":"#area:old-library"}` | `{"kind":"subject","id":"external-t3:example","primaryArea":"Studio"}` |
| `{"alias":"Add source"}` | `{"kind":"choose-app"}` |
| `{"alias":"Add source","app":"estio"}` | `{"kind":"subject","id":"east","primaryArea":"Studio"}` |
| `{"alias":"Add source","app":"substo"}` | `{"kind":"subject","id":"west","primaryArea":"Studio"}` |
| `{"hash":"#area:another-area"}` | `{"kind":"display","id":"area:another-area"}` |
| `{"hash":"#area:current"}` | `{"kind":"review"}` |
| `{"hash":"#!job/missing"}` | `{"kind":"unknown"}` |

| HTTP status | Exact error body | Browser action |
| --- | --- | --- |
| 400 | `{"error":"Invalid product link"}` | Stop. Check the original selector. |
| 403 | `{"error":"Forbidden"}` | Discard private data and stop pending work. |
| 503 | `{"error":"Product link unavailable"}` | Show a temporary failure. Require a fresh authorized request before opening anything. |

## Browser veto rules for 2.2c2b2

1. Keep the current session, original selector, edition, search and map version with each request. Cancel obsolete reveals and ignore late results. Handle a 401 or 403 from the active session before rendering any result. Clear private data, pending reveals and polling through the [workspace denial path](access-denial-view.md). Never let an earlier success restore the session. A transport failure, bad response or 503 cannot authorize a local lookup.
2. Parse successful JSON with `productLinkResult.safeParse`. Check the result against the original selector. Stop on any mismatch. Never reinterpret a typed link, guess a name or retry under another kind. For `choose-app`, wait for the person to select an edition. Submit the same selector with that edition. Show `unknown` as missing. Stop automatic navigation for `review`.
3. Check jobs by exact ID. Use `map.byJob.get(id)` first. Require exactly one corresponding entry in the complete map that lists the job. Never use `map.byId.get(id)` as a fallback. Check the matching snapshot job for disagreement. If it is outside the 200-job snapshot, show the returned ID, title and state separately. Show `revoked` as dropped, including recent dropped jobs. Keep the summary read-only. Render the title as plain text. Never synthesize a workspace job, conversation link or command. Treat a missing association for a current active job as a conflict.
4. For a subject, require exactly one current feature or process with the same permanent node ID, approved primary area and compatible edition. Check the complete map before applying filters. For a prior raw key that redirects to another ID, require `productDisplayKey(map, rawKey) === "absent"`. A new job or generated entry can veto the redirect. An explicit typed subject can coexist with a job of that ID.
5. For `display`, require the original raw key and `productDisplayKey(map, rawKey) === "present"`. Use the complete unfiltered map. Stop for duplicate keys, split processes, changed associations or incompatible filters. Display entries support navigation only. They grant no identity, edition, approval or execution rights. The server and browser can have different snapshots even with the same cutoff ordering.

## Authority and read limits

The route authenticates before reading the body. It requires a real Estio platform administrator and denies impersonation. The [identity reader](../../lib/build/product-identity-store.ts) verifies the same server-issued actor under a shared account lock in a repeatable-read transaction. The gate selects the pilot project. A concurrent account update can abort the lock with a serialization failure. The reader rechecks only the original account in a fresh transaction. It returns 403 for lost authority and 503 for a still-authorized aborted read. It never substitutes another account or retries the data query. A Clerk-only sign-out during a request remains outside the database check.

The [single-job read](../../lib/build/store.ts) uses the workspace checks for task scope, affected nodes, approval nodes and conversation links. A broken reference fails the read, even when a subject has the same ID. The response includes only the ID, validated title (up to 4,000 characters) and allowlisted ledger state. A title can contain free text. The reader never projects the task scope, checkpoint, approval, transcript, lease, actor or confirmation history. It runs no workspace housekeeping, archive, worker or command. The existing snapshot still contains at most 200 jobs.

## Local evidence

Used the [isolated recipe](combined-checks.md) and the canonical dependency link. Generated Prisma Client 6.19.2 for both schemas in scratch only. Used Node 26.6.0 and disposable PostgreSQL 17.10 clusters on private Unix sockets. Ran these commands in the temporary source copy.

```zsh
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{access,features,pages,product-identity,product-identity-contract,product-identity-store.db,product-links,product-links.db,product-links-api.db,product-map-identity,workspace-view,workspace-scope.db,retired-pages.db,operator-recheck.db}.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/product-links*.ts","lib/build/product-identity*.ts","lib/build/workspace-scope.db.test.ts","app/api/build/product-link/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 96 tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The [route fixture](../../lib/build/product-links-api.db.test.ts) called the actual POST in process with simulated Clerk and Next headers. It checked the body boundary, denial before reading, account reassignment during streaming, revocation during the lock wait and an unrelated account update. It checked the collision after 201 newer jobs, unfiltered and edition-specific aliases, prior keys, dropped jobs, private fields, foreign rows and invalid references. Five Build tables stayed unchanged, including a conversation eligible for automatic archiving.

No signed-in browser, shared database, live service, worker process, full build, push or deployment formed part of these checks. Browser navigation, keyboard and phone checks remain with 2.2c2b2. Keep identity writes in disposable fixtures pending reader and rollback checks.
