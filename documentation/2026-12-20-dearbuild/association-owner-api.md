# DearBuild 3.5c3 — File a saved Library comment

Local branch `t3/review-note-owner-api` fast-forwarded to `a444c2f4bd537cae9404fbf8ffd3ff6a4195f9f4` before edits. The [POST handler](../../app/api/build/review-note-association/route.ts) passes the original unread request once to the [owner service](../../lib/build/review-note-association.ts). The [host policy](../../lib/auth/host-routing-policy.ts) and [middleware](../../middleware.ts) reserve the exact path. No UI, schema, settings, credentials or activation changed. Filing starts no discussion, guidance, task, queue or delivery action.

## Handoff for 3.5c4

Keep the existing [Saved comments comparison](../2026-12-19-dearbuild/review-note-features-view.md) available independently. Add the separate request to the [Workspace access boundary](../../app/(main)/dearbuild/access-boundary.tsx). Send JSON only to `POST /api/build/review-note-association` with `mode: "same-origin"`, `redirect: "error"` and `cache: "no-store"`. Use the session abort signal. Keep state in memory only. Exclude private data from logs, storage, analytics, prompts and shared snapshots.

Use [review-note-association-api.ts](../../lib/build/review-note-association-api.ts) in browser code. Validate outgoing JSON with `associationRequest`. Use the operation-specific parsers below on HTTP 200 only. A JSON `null` means the note is unavailable to this owner. An absent note and another author's note give the same result. Clear that selection. Never infer an empty history, an unfiled state or a successful write from a missing result.

1. Read the original through [read-review-note](../2026-12-19-dearbuild/review-history-api.md). Send `{action:"review", eventId}` to the new endpoint on explicit review. Use `associationReviewFor(eventId, minimumRevision)`. Start at zero. Retain the highest known revision for this event, including any receipt. Discard delayed results on refresh, close, selection change or session change.
2. Show the original, current association and fresh choices separately. A null `current` means revision zero. A null `current.target` records explicit removal at that revision. Historical feature IDs and revisions can differ from today's candidates. Never substitute another choice or a new revision. Render prose as untrusted plain text.
3. Start with no selection. Compare every name and purpose with the original. Use only this review's options. Empty options block every change, including removal. A nonempty set has one file option per candidate in order and one final unfile option. Each binds the current revision, change ID, exact target and opaque reference. A suggestion or an inspection cannot select or file.
4. Require the owner to confirm one exact option and choose `idea`, `request` or `undecided`. Show the feature, purpose, Estio scope and original observation before confirmation. Use `associationCommandFor(snapshot).parse({ ...option, eventId, disposition, reason, outcome })`. Omit absent prose. Preserve nonblank text up to 4,000 UTF-16 units per field. For removal use the explicit `unfile` option with `target: null`. Never manufacture IDs, scope, proof or target data.
5. Keep the exact pending command. Use `associationReceiptFor(command)` to check the event, change ID, expected revision plus one and UTC millisecond time. A receipt proves that change alone. Read a fresh review for the current state. An earlier receipt cannot supersede a later correction.
6. Send `{action:"history", eventId}`. Use `associationHistoryFor(snapshot)` for the first page. It must start with the reviewed current item. For each older page, pass the previous non-null `beforeRevision` to both the request and `associationHistoryFor(snapshot, beforeRevision)`. The cursor is exclusive. Pages contain up to 20 consecutive descending revisions. Stop at null. Discard mixed pages and refresh the review if the head changes.

### Errors and recovery

All handler responses use `Cache-Control: private, no-store`. For 400, 404, 409 and 503, require the matching status and exactly `{"error":"<message>"}`. Always honor 401 and 403, even without JSON. Never display server diagnostics.

| Response | UI behavior |
| --- | --- |
| 404 with `associationDisabled.safeParse(body).success` | Disable filing and its history for this session. Keep ordinary Product memory and comparison available. A generic routing 404 cannot establish this state. |
| 401 or 403, including late responses | Stop requests and clear all private state through the existing access boundary. A service denial can follow commit. Recheck history after authorized re-entry. |
| 400 with `Invalid review note association` | Correct invalid input. Never resubmit automatically. |
| 409 with `Review note association conflict` | Discard stale options. Compare again and require new confirmation. |
| 503 with `Review note association unavailable`, transport failure, malformed reply or unexpected status | Treat a submitted write as uncertain. Keep its exact command while authorized. Offer deliberate retry of that command only. Never change the option, ID, prose or disposition on retry. |

## Authority and limits

Keep the [service gates](../2026-12-19-dearbuild/review-note-association.md) and [storage recovery procedure](../2026-12-19-dearbuild/review-note-association-storage.md). Require the exact public URL `https://estio.co/api/build/review-note-association`, matching request and ambient headers, same-origin POST, HTTPS forwarding and `DEARBUILD_REVIEW_ENVIRONMENT=production`. The [stock Next.js check](association-next-route.md) reproduced a listener URL on valid requests. The handler now accepts that exact listener only with matching Node request evidence and verified public headers. Forwarding headers alone cannot authorize a local URL. Verify the production proxy and sign-in before enabling filing.

The service requires `DEARBUILD_OWNER_MEMORY_ENABLED=1`, active Clerk session, original Estio administrator without impersonation, write authority, active pilot OWNER membership and original authorship. Memory off fails closed. If `DEARBUILD_ASSOCIATION_REVIEW_KEY` is missing or invalid, the service rechecks the owner. It then reports filing disabled without reading the body or selecting an event. The server requires 32 random bytes in lowercase hex. No key was provisioned. Key rotation invalidates outstanding references, including retries. Review capture remains independent.

Requests allow at most 65,536 bytes of strict UTF-8 JSON. Duplicate members and unknown fields fail. No identity, project, Location, edition, evidence or selector overrides come from the browser. The service rechecks authority through commit. Clerk changes invisible to all checks remain a limitation. The route validates the public result before serialization. It exposes no raw records, personal identifiers, private links, session details or evidence digests.

## Local verification

All 239 tests passed with zero skips on staged code tree `843a0d9a0ff039cb40d8571815fb2e47a903d45e`. Only this evidence file changed afterward. Strict targeted TypeScript 5.9.3, the esbuild browser bundle and Git whitespace checks passed. Node 26.6.0 used three private Prisma 6.19.2 clients. All three schemas retained the existing unrelated `SetNull` warning on a required field. The temporary source copies and clients were removed.

The [HTTP fixture](../../lib/build/review-note-association-api.db.test.ts) runs the real matcher, middleware, POST handlers and service in process. It simulates Clerk and Next request state. The database uses synthetic records and disposable PostgreSQL 17.10 on a private Unix socket.

- The fixture rejected host and path variants, forwarding loops, identity overrides, invalid bodies and stale evidence. A missing or malformed key blocked filing. The authorized owner could still compare two features. A revoked owner received a denial.
- A session change during a deferred commit suppressed receipt 1. Two subsequent corrections competed at revision 1. One won revision 2. Explicit removal wrote revision 3. The delayed original command recovered receipt 1 with its original time. The current review still showed revision 3 unfiled. Another author could retrieve neither the observation nor the receipt.
- Original notes, graph, control, jobs, discussions, memory and tickets remained unchanged. The earlier reader matched the original notes. [Contract tests](../../lib/build/review-note-association-api.test.ts) check strict responses, pagination, option substitution, receipt binding and browser bundle inputs.

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>` from the checkout. Follow [combined checks](../2026-12-19-dearbuild/combined-checks.md) through the legacy client export. Archive `$(git write-tree)` or the committed candidate. Include the [pre-association client](../2026-12-19-dearbuild/review-note-association-storage.md#local-rehearsal) from `27174f29475c575e257e39a42fc0638864f5ca64`. Keep the dummy URLs, private package copies, path checks and EXIT cleanup. Guard both older outputs and the current client on each iteration. Require the exact relative output for each older schema and no override for the current schema. Run `validate` and `generate` only inside that guard.

Append these commands in the same isolated script with `set -e -o pipefail`.

```zsh
export DEARBUILD_TEST_PRE_ASSOCIATION_CLIENT="$(pwd -P)/pre-association-client"
echo '{"extends":"./tsconfig.json","include":["middleware.ts","lib/auth/dearbuild-product-routing.test.ts","lib/auth/host-routing-policy.test.ts","lib/build/review-*.ts","lib/build/test-postgres.ts","lib/build/product-memory*.ts","lib/build/product-identity*.ts","lib/build/operator-recheck.db.test.ts","app/api/build/product-memory/route.ts","app/api/build/review-note-association/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-note-association-api,review-note-association-api.db,review-note-association.db,review-note-association-storage.db,review-note-storage.db,review-note-features.db,review-note-features-api,review-note-features-api.db,review-note-history.db,review-history-api.db,review-note-transaction.db,review-document-binding.db,review-endpoint.db,product-memory-api.db,product-memory.db,product-memory-store.db,product-identity-store.db,project-access.db,operator-recheck.db}.test.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy,host-brand,estio-public-site-policy}.test.ts | tee result.log | awk '/^not ok|^# (tests|pass|fail|skipped|duration_ms)|error: / {print substr($0,1,240)}' || { grep -A20 "^[[:space:]]*not ok" result.log | head -85;exit 1; }
grep -q 'Pre-association reader matched the original notes' result.log
grep -q '^# skipped 0$' result.log
```

Run `git diff --cached --check` in the task checkout. The tests exclude full Next dispatch, live Clerk, production proxies and privileges, shared databases, browser UI, T3, agents, providers, the full application build, release integration and deployment.
