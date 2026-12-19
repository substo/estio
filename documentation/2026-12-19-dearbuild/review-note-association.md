# DearBuild 3.5c2 — Review and correct a Library feature

Local branch `t3/private-note-feature-review` started at reviewed candidate `2d129292bbd1bf181e09f2ca25bb459223393935`. The [server service](../../lib/build/review-note-association.ts) uses the [3.5c1 history](review-note-association-storage.md). Only offline fixtures call it. No handler, UI, schema, policy or configuration changed. Keep shared writes and Review disabled.

## Private handler handoff

A future dedicated handler must pass the original, unread Estio POST to `libraryNoteAssociation(request)`. Keep `Cache-Control: private, no-store` on all responses. Do not copy identity, scope or selectors from headers, URLs or browser state. Use only the exported types `LibraryAssociationRequest` and `LibraryAssociationResult` in type-only imports. The service and internal transaction helpers stay on the server.

- Require the [owner history gate](review-history-api.md#authority-and-isolation), the existing Product memory switch and the write gate. This candidate also checks the public request URL origin. Verify actual proxy and Next URL handling before integration. No Location or Review ticket supplies authority.
- Reserve a separate server-only `DEARBUILD_ASSOCIATION_REVIEW_KEY` of 32 random bytes in lowercase hex. The fixture supplies a temporary key. No key was provisioned. Missing or invalid keys close the service. Keep the same key across instances, upgrades and outstanding retries. Rotation invalidates outstanding references, including receipt recovery by command. Keep history and original notes intact.
- Send only strict JSON with a maximum of 65,536 bytes. Duplicate members, invalid UTF-8, unknown fields and implicit targets fail. Event IDs are lowercase UUID v4 values from owner history. Keep pending commands in memory only. Exclude private data from logs, storage, prompts, analytics, shared snapshots and caches.
- Treat `null` as unavailable for this owner. An absent observation and another author's observation look identical. Map `BuildForbidden` to a generic private denial. Clear private state on access loss. A failed operation may have committed. Map `invalid` to 400 and `conflict` to 409. Never return exception details. Discard delayed results on close, refresh, event or session change.

| Request | Successful result and owner action |
| --- | --- |
| `{action:"review", eventId}` | Check `status:"review"` and the matching event ID. Show the original via [read-review-note](review-history-api.md). Show `current` separately from [choices](review-note-features-api.md). Keep all `options` unselected. Empty options prohibit every change. |
| `{action:"history", eventId, beforeRevision?}` | Check `status:"history"` and event ID. Render `items` in descending revision order. Pass the returned positive `beforeRevision` as an exclusive cursor. Stop at null. A page contains at most 20 changes. |
| One explicit option plus `eventId`, `disposition`, optional `reason` and optional `outcome` | Check `status:"saved"`, event ID, change ID, revision equal to expected revision plus one, and UTC millisecond `recordedAt`. Refresh the current head separately. A historical receipt can precede later corrections. |

A null `current` means unfiled at revision zero. Every other current or history item contains only `revision`, `recordedAt`, `target`, `disposition`, `reason` and `outcome`. The historical target stores the permanent feature ID and its reviewed revision. A null target means explicitly unfiled. Never substitute an older non-null choice. Render prose as untrusted plain text. Preserve whitespace, Unicode and line endings.

Compare every eligible purpose, even with one strong match. For confirmation or correction, use the exact `file` option for the chosen `target: {id, revision}`. For removal, use the explicit `unfile` option with `target: null`. Each option carries its own `expectedRevision`, `changeId` and opaque `reviewRef`. Require a deliberate disposition of `idea`, `request` or `undecided`. Each supplied prose field needs nonblank text within 4,000 UTF-16 units. Do not infer the disposition or outcome from the note.

Retry a lost reply only with the same complete typed command. Never switch options or generate a new ID automatically. After a conflict, compare again. A receipt grants no authority to open a discussion, approve guidance, start work or send anything. Follow the [routing boundary](routing-preview.md) separately.

## Authority and consistency

The [history gate](../../lib/build/review-note-history.ts) pins the request, Clerk session, administrator, account and active pilot OWNER membership before streaming. It compares account, membership, registered origin and edition versions through final shared locks. Each attempt loads the original author’s exact Library observation. Reads use repeatable read. The session check runs again after commit. Clerk can retain an earlier request snapshot. A change invisible to every check can escape detection.

The [matcher](../../lib/build/review-note-features.ts) keeps its existing one-argument entry and browser projection. The private snapshot retains the exact directed links, page and full feature identities. The v1 storage digest covers all choices, the inventory head and each link, including unselected ones. A difference between the historical publication and current inventory suppresses a suggestion. The owner can still compare complete current evidence. A subsequent change requires a new comparison.

AES-256-GCM protects the reviewed digest and a hash of the authority, association head and identity snapshot. Each reference uses a fresh nonce. Authenticated data binds the original observation, scope, action, change ID, expected revision and exact target. The owner supplies disposition and prose at confirmation. The first successful insert fixes those values for every retry.

Writes take the existing Build advisory lock and a project row lock. The project write triggers require a conflicting key-share lock, even for newly inserted links. Separate read-committed statements see earlier winners after a wait. This depends on the [project guards](worker-admission.md) remaining installed and enabled. The lock also delays unrelated project writes. No operation creates a missing control row.

Before checking the head, the service checks for an exact retry under current authority. A matching receipt survives later corrections, a new authorized session and graph changes. A new append requires the original session, matching authority versions, matching head and complete fresh evidence. A uniqueness failure rolls back before a fresh authorized lookup. A missing winner gives a conflict. All normal results, including conflicts, pass the final locks and session checks. A failure during commit can suppress a receipt after the database saved the change.

For rollback, keep the service disconnected. Retain all notes, corrections and evidence. Follow the [storage recovery procedure](review-note-association-storage.md#rollback-and-recovery).

## Local checks

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f` with a fresh script. Follow [combined checks](combined-checks.md) through the legacy client export. Archive the staged Git tree or committed candidate. Include the [pre-association schema](review-note-association-storage.md#local-rehearsal) and export its absolute client path. Guard every schema and output path on each iteration. Validate and generate only inside the guard. Keep the private package copies, dummy database URLs and EXIT cleanup.

Append these commands inside that archive. Require the previous reader confirmation, a zero exit status and zero skips.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/review-*.ts","lib/build/test-postgres.ts","lib/build/product-memory*.ts","lib/build/routing-preview*.ts","lib/build/product-identity*.ts","lib/build/operator-recheck.db.test.ts","app/api/build/product-memory/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-note-association.db,review-note-association-storage.db,review-note-storage.db,review-note-features.db,review-note-features-api,review-note-features-api.db,review-note-history.db,review-history-api.db,review-note-transaction.db,review-document-binding.db,product-memory-api.db,product-memory.db,product-memory-store.db,product-identity-store.db,project-access.db,operator-recheck.db,routing-preview}.test.ts | tee result.log
grep -q 'Pre-association reader matched the original notes' result.log
grep -q '^# skipped 0$' result.log
```

The [fixture](../../lib/build/review-note-association.db.test.ts) uses simulated Clerk, synthetic notes, the actual scanner and Product identity operations. The first run assumed a predictable link ID for the first feature. Only a distinct-purpose creation guarantees that format. The corrected test removes the exact recorded link and checks receipt recovery again.

Staged code tree `cb2f7dedd4677e8db480cff4d4e7653f46cbf64d` passed 187 tests with zero skips. Strict targeted TypeScript 5.9.3 and Git whitespace checks passed. Only documentation changed after this run. Node 26.6.0 used disposable PostgreSQL 17.10 on private Unix sockets. Prisma 6.19.2 validated and generated three private clients. Each schema retained the existing unrelated `SetNull` warning.

- A new competing link committed during a wait invalidated a single-feature review. A later attempted link insert timed out while the final transaction held the project lock. An unselected link change invalidated a review with identical visible choices.
- Session, membership, account, role, origin and edition changes prevented pending operations. A deferred trigger delayed commit. A session change during that delay suppressed the receipt. An authorized retry after correction, removal and link deletion recovered the original revision and time.
- A forced SQL failure rolled back. A simulated uniqueness error without a winner returned a conflict. Concurrent identical commands recovered one receipt. Two different commands at one head produced one winner. Two pages retained 22 revisions. Original and rollback readers agreed on the saved notes. Queue, discussions, memory, tickets, graph and control stayed unchanged by the service.

These checks exclude live authentication, proxy behavior, shared databases, production privileges, provider queries, agents, the full application build, release integration and deployment.
