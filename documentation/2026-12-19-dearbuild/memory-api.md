# DearBuild 2.3c1 — Private owner memory API

Local task branch `t3/owner-memory-api`, based on `0afc91c449face9c8cae0b9a614ce33ade2448fb`. **Keep both reads and writes disabled.** Only the exact server setting `DEARBUILD_OWNER_MEMORY_ENABLED=1` opens the [POST handler](../../app/api/build/product-memory/route.ts). This task sets it only inside an isolated test process. No client flag or other configuration changes.

## Request contract for the review UI

Send `POST /api/build/product-memory` with the signed-in Estio session and `Content-Type: application/json`. An optional `charset=utf-8` is valid. Supply the exact first-party Origin. Fetch Metadata must say `same-origin` if present. Omit query parameters and project headers. Keep all selectors and prose in the body. The limit is 65,536 UTF-8 bytes, including whitespace and escapes. A declared length must match. Invalid UTF-8, duplicate keys, unknown fields and mixed selectors fail.

Use [OwnerMemoryRequest, ownerMemoryPage and ownerMemoryReceipt](../../lib/build/product-memory-api.ts). Use one target per request. Take the permanent ID, kind and current node revision from the confirmed Product record. Show its approved area, name and selected edition. A feature uses its existing feature ID. A process requires its assigned `op-` UUID. Never resolve a display label, job, page, transcript or alias here.

- Specify `app` as `estio`, `substo` or `both`. Each has a separate history. Only one confirmed shared node permits `both`. It selects the shared history alone. A combined Product filter cannot pick the history for a review.
- Use positive integer node and record revisions through 2,147,483,647. New records use expected revision zero. IDs use the [Build grammar](../../lib/build/contract.ts) of 1–120 ASCII letters, digits, dots, underscores, colons or hyphens, starting with a letter or digit. Generate independent random IDs for new events, records and submissions.
- Preserve the exact text and reason. Each requires nonblank text of at most 4,000 UTF-16 code units. NUL and unpaired surrogates fail. The server supplies account, source, evidence snapshot and UTC time. Send only the owner's direct submission. Never infer a decision from Talk, an agent or a release.

### Read a page

```json
{"action":"read","target":{"subjectId":"library","kind":"feature","nodeRevision":2,"app":"estio"},"afterPosition":0}
```

Omit `afterPosition` to start at zero. Use a nonnegative safe integer. A position beyond the end conflicts. The HTTP 200 result has exactly `target`, `items`, `related` and `nextPosition`. Read up to 20 items in ascending journal position. Pass the returned `nextPosition` unchanged for the next page. Null means the end. An empty history returns two empty arrays and null.

Both arrays contain the same row shape. For example, an edit can leave an earlier decision active.

```json
{"position":21,"recordId":"rule","eventId":"e4","revision":3,"at":"2026-12-19T12:00:00.000Z","action":"edit","kind":"decision","status":"draft","text":"Reuse the source.","reason":"Keep human notes.","feedback":{"recordId":"note","revision":1},"head":true,"activeRevision":2,"current":false}
```

- `position` starts at one within this exact history. `revision` starts at one per record. Order by position. Timestamps can tie.
- Capture appears as `record`, kind `feedback`, status `recorded`, with null `feedback`. Other rows have kind `goal` or `decision`. Their `feedback` names the exact original record and revision 1. Actions `draft` and `edit` produce `draft`. Actions `accept` and `supersede` produce `accepted`. Action `dismiss` produces `dismissed`. Reviews inherit text and evidence and retain their own reason.
- Status describes that event. `head` identifies the latest revision of this record. `activeRevision` gives its current acceptance or null. Only `current: true` identifies active guidance. A newer draft or dismissal can coexist with an older active decision.
- `related` adds only missing active revisions for records on this page and original feedback cited by the page or those active revisions. It contains at most 60 rows, once each, in position order. It never advances the cursor. The server uses one full validated replay for both arrays. Other requests can observe different commits.

Before review, refresh the page containing the draft. Require the exact target and a matching `head: true`, `status: "draft"` item. Join only this response's two arrays by record ID and revision. Show the draft, its reason and its exact original. Show the current acceptance and its original alongside them when present. Its source may differ. Stop on any missing or inconsistent match. Never combine cached pages to authorize review.

### Submit one command

```json
{"action":"write","target":{"subjectId":"library","kind":"feature","nodeRevision":2,"app":"estio"},"command":{"action":"feedback","recordId":"note","eventId":"e1","submissionId":"s1","expectedRevision":0,"text":"Keep my notes.","reason":"Original request."}}
```

Replace only `command` in the envelope above for the following examples. Each row gives the entire command. Use the actual IDs and revisions from the displayed data. Each change requires an explicit owner action.

| Operation | Command |
| --- | --- |
| Propose a decision or goal | `{"action":"draft","kind":"decision","recordId":"rule","eventId":"e2","expectedRevision":0,"feedbackRecordId":"note","feedbackRevision":1,"text":"Ask before import.","reason":"Avoid duplicates."}` |
| Accept the first draft | `{"action":"accept","recordId":"rule","eventId":"e3","expectedRevision":1,"draftEventId":"e2","activeRevision":null,"reason":"Confirm this rule."}` |
| Propose a change | `{"action":"edit","recordId":"rule","eventId":"e4","expectedRevision":2,"feedbackRecordId":"note","feedbackRevision":1,"text":"Reuse the source.","reason":"Keep human notes."}` |
| Replace the active decision | `{"action":"supersede","recordId":"rule","eventId":"e5","expectedRevision":3,"draftEventId":"e4","activeRevision":2,"reason":"Keep one copy."}` |
| Alternatively, dismiss the same edit | `{"action":"dismiss","recordId":"rule","eventId":"e6","expectedRevision":3,"draftEventId":"e4","activeRevision":2,"reason":"Keep asking."}` |

Use a new submission for a correction to original feedback. Use `kind: "goal"` to propose a goal. Edits keep the record kind and require its latest revision. Cite original feedback from the same history. A review requires the shown draft event ID, draft revision and exact active revision. Accept requires null. Supersede requires a positive revision. Dismiss accepts either value as displayed and leaves the active rule intact. Reviews cannot supply replacement text or evidence.

A successful command returns HTTP 200 with only the exact receipt.

```json
{"eventId":"e1","recordId":"note","revision":1,"at":"2026-12-19T11:00:00.000Z","duplicate":false}
```

Check the event, record and resulting revision against the submitted command. Refresh after success. A receipt proves one recorded event. A later change may already exist. Never update the active rule from a receipt alone.

## Errors, privacy and retry

Every handler response uses `Cache-Control: private, no-store`. Validate success bodies with the strict response schemas. Treat malformed successes, transport failures and unexpected responses as unavailable. Never log payloads, private URLs or exceptions. Render owner prose as plain text. Keep drafts in session memory only. Free text can contain sensitive words supplied by the owner.

| HTTP | Exact JSON error | UI response |
| --- | --- | --- |
| 403 | `{"error":"Forbidden"}` | Apply [workspace denial](access-denial-view.md) immediately. Handle an upstream 401 the same way. Clear private data and drafts, stop polling and ignore late responses. |
| 404 | `{"error":"Product memory disabled"}` | Close the review surface and discard private memory state. Stop requests. |
| 400 | `{"error":"Invalid product memory request"}` | Correct the input. Do not retry unchanged. |
| 409 | `{"error":"Product memory conflict"}` | Refresh Product and the exact history. Preserve unsent text. Require fresh review before a new change. |
| 503 | `{"error":"Product memory unavailable"}` | Preserve drafts in the authorized session. Show the failure. Treat the outcome of an interrupted write as unknown. |

Ignore obsolete successes after a session, subject, revision or edition change. Never fall back to another history. Do not retry writes automatically. For an explicit retry of an uncertain submission, reuse the exact command and target, including all IDs and whitespace. An identical retry returns the original time and revision with `duplicate: true`. A changed command, actor or scope cannot take over that receipt. After a rename, reselect the same confirmed ID at its current revision and reconcile the immutable event before acting. A stale target conflicts even for a duplicate.

## Authority and release limits

The [gate](operator-recheck.md) checks the Estio host, current Estio platform administrator, absence of impersonation and write origin before reading the body or exposing rollout state. The server alone selects the pilot project. The [direct service](memory-store.md) retains the original issued actor through streaming, transaction waits and retries. A fresh gate can veto it. A replacement administrator with the same Clerk ID cannot take over. Clerk-only sign-out during a request and changes reversed before the database check can escape detection.

ReadCommitted transactions check the account and lock the confirmed node. The final account check uses a shared lock through commit. Writes retain the shared Build lock and existing control initialization. A unique-index race rolls back before reauthorization. The next transaction can only recover an exact winning receipt. Invalid or incomplete history fails the whole read. Responses omit private attribution, source identifiers, identity history and internal failures.

Memory review changes no Product identities, pinned memory, Talk, jobs or agent instructions. It grants no permission to execute, spend, merge or deploy. Keep this route off pending the [pilot checks](project-isolation-audit.md), [migration and restore checks](memory-migration.md), effective privilege review, compatible active and rollback readers, and owner UI acceptance. Verify denial recovery, stale responses, keyboard, phone and signed-in review before enabling shared use. Keep identity writes and live relay subject to their own gates.

For rollback, disable the switch on every serving slot. Drain in-flight requests and reconcile uncertain receipts. Keep a compatible reader, the additive schema, all records and pinned memory. Never delete history or relax constraints to free an ID.

## Local evidence

Used the [isolated recipe](combined-checks.md) with a canonical dependency symlink, a disposable home and private Prisma packages. Generated both Prisma 6.19.2 clients in scratch only. Copied the task files into that temporary source tree. Ran the following selection with Node 26.6.0 and PostgreSQL 17 on private Unix sockets.

```zsh
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
echo '{"extends":"./tsconfig.json","include":["lib/build/product-memory*.ts","lib/build/library-history.test.ts","lib/build/product-identity*.ts","lib/build/product-links*.ts","lib/build/operator-recheck.db.test.ts","app/api/build/product-memory/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,library-history,product-identity-store.db,product-links-api.db,operator-recheck.db,access}.test.ts lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts
```

All 117 tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The [handler tests](../../lib/build/product-memory-api.db.test.ts) called the real POST in process with simulated Clerk and Next headers. They covered disabled requests, streaming account replacement, role removal, malformed input, size limits, lock waits, receipt races, rollback and competing reviews. Page two recovered both original notes and the earlier active decision. A rename preserved the citations and receipt. The tests also checked exact responses, corrupt history, edition separation and unchanged nodes, controls, jobs, edges and conversations.

These checks used synthetic data. They did not exercise a signed-in browser, shared database, live privileges, service, worker, full build or deployment. The cost of replaying large histories remains unmeasured.
