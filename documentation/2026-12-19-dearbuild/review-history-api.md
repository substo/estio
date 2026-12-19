# DearBuild 3.5a — Read my Library observations through Product memory

The private [Product memory POST](../../app/api/build/product-memory/route.ts) now supports two reads. The existing `DEARBUILD_OWNER_MEMORY_ENABLED=1` switch gates both and stays off by default. This change adds no screen and enables no configuration.

## UI contract

Use the existing [Product memory session](../../app/(main)/dearbuild/product-memory.tsx) and [access boundary](../../app/(main)/dearbuild/access-boundary.tsx). Send JSON to `POST /api/build/product-memory` on the signed-in Estio origin. Require HTTP 200 and validate the decoded JSON with the [browser contracts](../../lib/build/review-history-api.ts). Use [OwnerMemoryRequest](../../lib/build/product-memory-api.ts) for the request type.

| Action | Exact example body | Success parser |
| --- | --- | --- |
| Open or refresh recent observations | `{"action":"recent-review-notes"}` | `recentReviewNotes` |
| Open one observation | `{"action":"read-review-note","eventId":"abcdef01-2345-4678-9abc-000000000001"}` | `reviewNoteDetail` |

Send only the fields shown. Use one exact lowercase UUID v4 for detail. Keep selectors out of URLs and headers. The [memory request limits](memory-api.md) apply, including strict UTF-8, no duplicate members and at most 65,536 bytes.

1. Show an empty list only for `{"items":[],"partial":false}`. Each reference contains exactly `eventId`, `recordedAt`, `kind` and `placementKey`. Only an element has a non-null placement key. The server orders by UTC insert time, then event ID, both descending.
2. Show at most 20 references. When `partial` is true, tell the owner that older notes exist. The server reads one extra reference to detect this. There is no paging or text search. An exact lookup can still find an older event.
3. Load detail only on explicit selection. Treat JSON `null` as unavailable to this owner. An absent ID and an out-of-scope ID have the same response. For a non-null result, require the requested `eventId`. Reject a mismatch or malformed success.
4. Display `comment` and optional `goal` as untrusted plain text. Preserve Unicode, line endings and whitespace. Each field permits up to 4,000 UTF-16 units. The [original selection](review-note.md) retains the Library route, viewport class and element, region or page. Element ratios use thousandths. Regions keep integer edges in the original frame.
5. Detail also includes `recordedAt`, `edition`, `origin`, `environment` and `release` with only `revision` and `buildId`. Treat these as historical evidence. A Product rename cannot move the saved placement. Verify [pin placement](library-pin-resolution.md) separately before display in Library. Leave uncertain targets unattached.
6. Discard delayed results on refresh, selection change, close, denial or session change. Keep private data in memory only. Exclude it from logs, storage, analytics, shared snapshots, prompts and caches.

Every handler response sets `Cache-Control: private, no-store`. Follow the [existing error contract](memory-api.md#errors-privacy-and-retry). Clear private state and stop requests on 403 or upstream 401. Close the memory surface on 404. Correct malformed input on 400. Treat unexpected responses and transport failures as unavailable. Never infer an empty list from a failure.

## Authority and isolation

- The handler checks an active Clerk session without impersonation, the original Estio platform administrator and the POST origin before reading the body. The action is still unknown at that point. All memory actions share this entry check. Only the two history reads require the additional history checks below.
- The [history service](../../lib/build/review-note-history.ts) compares the original session and server-issued account after streaming. A fresh gate can deny a read. A different administrator cannot take it over, even with the original Clerk ID.
- Require the exact Estio host, HTTPS forwarding, same-origin Fetch Metadata, matching Origin and `DEARBUILD_REVIEW_ENVIRONMENT=production`. Compare request and ambient headers. Reject identity overrides. The server selects the pilot, Estio edition, registered origin and Library route.
- Require current unrevoked pilot OWNER membership. Filter by original internal author, even for another owner. Compare account, membership, origin and edition versions around the read. Hold final shared locks through commit. Recheck the session before and after commit. Clerk can retain an earlier request snapshot. Changes that no check observes can escape detection.
- The list query excludes prose. Neither response exposes author IDs, Location, tickets, session identifiers, source fingerprints, request digests or capture bindings. A failed service check or query returns the same private denial.
- History works after Review ends and without a selected Location. It reads no Studio records. It does not issue a receipt, change a note, approve guidance, write memory, open a discussion or start work. Library still requires its own [access and ticket checks](review-grant.md) and [verified capture](review-document-binding.md). The exported Review handler still refuses saves without that verifier.

## Local verification

Base `667902f54ae57307d6c5e4031b4da2d0ee2ccb77` on `t3/owner-review-history-api`. The [in-process tests](../../lib/build/review-history-api.db.test.ts) exercise the actual matcher, middleware and POST handlers with simulated Clerk and Next request state. The private Review handler received synthetic capture evidence for one save. The exported route denied that same save. End removed the ticket. A fresh session recovered the original comment, goal and placement after a rename without a selected Location.

The tests cover disabled settings, forged identities, mismatched headers, changed sessions, account reassignment during streaming, membership replacement and revocation during database waits. They check exact response fields, tied timestamps, the 20-item boundary, older details and unchanged records. The [service tests](review-note-history.md) also check query projections and cross-project isolation.

Check `python3 scripts/local-heavy-work.py status` first. Use the [guarded script](combined-checks.md) through the legacy client export in one isolated zsh process. Use the staged Git tree or the committed candidate. Keep both private package copies, the generation guard and EXIT cleanup. Run the following in that archive.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/review-history*.ts","lib/build/review-note*.ts","lib/build/review-authority.test.fixture.ts","lib/build/product-memory*.ts","lib/build/test-postgres.ts","lib/auth/dearbuild-product-routing.test.ts","app/api/build/product-memory/route.ts","app/(main)/dearbuild/product-memory.tsx","app/(main)/dearbuild/access-boundary.tsx"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-history-api.db,review-note-history.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,pending-decisions.db,briefing-work.db,subject-discussions.db,review-host-gate.db,review-note,review-note-transaction.db,review-authority.db,review-grant.db,review-document-binding.db,operator-recheck.db,access}.test.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy,host-brand,estio-public-site-policy}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 228 focused tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. Both API contracts bundled for browsers with esbuild. The bundle inputs excluded Prisma and the server readers. The first type check caught an overly narrow test identifier type. One expanded run stalled while Chrome opened the offline note fixture. The fresh run passed that fixture and the complete selection above.

The run used Node 26.6.0, private Prisma 6.19.2 clients and disposable PostgreSQL 17.10 on private Unix sockets. The offline Chrome check covered note preparation only. Verification excluded signed-in UI, full Next dispatch, live authentication, production forwarding, shared databases, workers, full builds and deployment.
