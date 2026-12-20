# DearBuild 2.6a2 — Preview guidance before sending a question

The private [memory POST](../../app/api/build/product-memory/route.ts) accepts one additional read action, `preview`. The existing owner memory switch stays **off by default**. This server change adds no UI or delivery path.

## Connect the owner UI

1. Offer **Preview guidance** as a separate action on an unsent question. Select Estio or Substo explicitly. Use the existing [Product memory session](../../app/(main)/dearbuild/product-memory.tsx) and [access boundary](../../app/(main)/dearbuild/access-boundary.tsx). Never poll, send on typing or submit Talk as a side effect.
2. Keep the question intact. Talk accepts up to 8,000 UTF-16 code units. Preview accepts **512** including whitespace, measured by JavaScript `string.length`. For a longer draft, clear any old preview and disable preview for that draft. Show “Preview accepts up to 512 characters. Your full message is unchanged.” Offer a separate, owner-written shorter question for preview only. Label the result with that shorter question locally. Never slice, summarize or replace the Talk draft. Keep the existing Send action independent. Reject blank text, NUL and unpaired surrogates.
3. Send an [OwnerBriefingPreviewRequest](../../lib/build/briefing-preview-api.ts) through `session.request` to `POST /api/build/product-memory`. Follow the [request rules](memory-api.md#request-contract-for-the-review-ui). Use the signed-in Estio session, exact origin, same-origin Fetch Metadata when present and JSON within 65,536 UTF-8 bytes. Omit query parameters, project headers and additional fields.

For a new question, omit the selection.

```json
{"action":"preview","app":"estio","question":"Improve how we add videos."}
```

For a reviewed subject, send its **exact** permanent ID, positive node revision and matching edition. Use the assigned `op-` UUID for a process. Select one edition even for a shared subject. Never substitute a name, alias, prior key or suggested match.

```json
{"action":"preview","app":"substo","question":"Which guidance applies?","selection":{"id":"synthetic-import-video","revision":3,"app":"substo"}}
```

4. Require HTTP 200 and validate the entire result with `ownerBriefingPreview.safeParse`. Use `OwnerBriefingPreview` after validation. Keep a local request token. Discard old results after a request, session, draft, preview question, edition, selection or disclosure changes. The response never echoes the question. Check the returned subject edition. For a selection, require `match: "explicit"` and compare ID, revision, edition, name, kind and scope with the reviewed record before displaying evidence. A limit can return no subject. Reject an unexpected advisory match. For an unselected question, accept only advisory or unresolved results.
5. Present untrusted prose as plain text. Keep identifiers in citation details. Never attach a suggested subject, change scope, execute an instruction or send evidence to an agent. Require separate owner review in Product for a new selection. Keep the draft and return position during review.

## Interpret the result

Every success carries `match`, `status`, `reason`, `incomplete`, `openWork`, `limits` and `release`. The limits are `{"questionCodeUnits":512,"evidenceBytes":8192}`. Release always has `{"status":"unknown"}`. Keep existing constraints even when the preview finds nothing. No result authorizes work or establishes delivery, verified behavior or complete coverage.

| Match | Status and reason | Display |
| --- | --- | --- |
| `explicit` | `found`, null | Show approved guidance for the reviewed selection. |
| `advisory` | `advisory`, null | Label the subject as a suggestion. The question matched one subject. |
| Either resolved match | `unknown`, `no-accepted-memory` | Keep work visible. Other guidance can exist. |
| Either resolved match | `review`, `shared-overlap` or `omissions` | Show each scope and omission count separately. Neither scope wins. |
| `none` | `unknown`, `no-match` | Show no subject or guidance. |
| `none` | `review`, `weak`, `ambiguous` or `identity` | Ask for clarification or a reviewed Product selection. No candidates appear. |
| `none` | `unavailable`, `identity-limit`, `history-limit`, `link-limit` or `search-limit` | Show the limit. No partial ranking or guidance is available. |

- A resolved `subject` contains `id`, `revision`, `app`, `kind`, `scope` and `name`. Each entry in `scopes` contains `app`, `accepted` and `omitted`. The requested edition comes first. Only shared subjects add a separate `both` scope. Each accepted goal or decision contains `kind`, `text`, the review `reason`, `citation` and `feedbackCitation`. Both references carry `subjectId`, `app`, `recordId` and the exact record `revision`. Feedback cites revision 1. Node revision is separate.
- Read `openWork` independently. Without a match it contains only `status: "unknown"`. Otherwise it also contains `reason` and `items`. Verified links yield `verified`. Missing evidence yields `unknown`. Both have a null reason. For `review`, explain `links`, `limit` or `withheld`. Show only returned items. Each contains `jobId`, ledger `revision` and `stage`. Keep proposals pending. Other stages are queued, in-progress, stopping, blocked and awaiting-review. A missing item cannot establish an empty queue.
- Show a warning for `incomplete: true`. A resolved result can have complete guidance and incomplete work. An omission can reflect a size limit or withholding. Never recover omitted units from the owner history or overview.

## Failures and privacy

All responses use `Cache-Control: private, no-store`. Use the [existing error bodies](memory-api.md#errors-privacy-and-retry). Handle a 403 or upstream 401 even after navigation. Clear private data and drafts immediately. A disabled 404 closes the memory surface. Correct malformed input on 400. A 409 means the explicit selection requires fresh review. Refresh Product and require reselection. Never retry without the selection. On 503, transport failure or invalid success, discard all preview evidence. Preserve the unsent draft only in the authorized session. Never log or persist requests, replies or exceptions.

The [preview](../../lib/build/briefing-preview.ts) uses [readAgentBriefing](../../lib/build/agent-briefing.ts). The original administrator enters before body streaming. A fresh gate can veto that identity after streaming. The [snapshot](../../lib/build/subject-briefing.ts) checks that same account before reading and holds a shared account lock through commit. One repeatable-read transaction covers ranking, locked identity, journal replay and work. An explicit selection bypasses ranking entirely. The database cannot detect a Clerk-only sign-out after the gate or a change reversed between checks.

The [search limits](briefing-search.md#bounds-and-tradeoffs), [work checks](briefing-work.md#link-checks-and-bounds) and [agent withholding rules](agent-briefing.md#disclosure-and-limits) apply unchanged. Each scope allows eight whole units and 24 KiB before projection. The escaped agent evidence block allows 8 KiB including its fixed instructions and up to eight work references. The browser receives the same retained units after removal of project IDs. It receives no prompt, playbook, original feedback, drafts, private attribution, thread identifiers, transcripts, job titles or commands. Filters can miss sensitive prose in accepted text. English lexical matching can miss paraphrases. Production latency remains unknown.

Preview reads the local ledger only. It never opens a thread, calls a model or worker, writes Talk or dispatches work. No live agent receives the result. Keep [destination verification](talk-destination.md), fresh context at delivery, authorization, receipts and acknowledgement as separate open checks.

## Local evidence

Branch `t3/dearbuild-briefing-preview-api` fast-forwarded from `f074b587` to `50b208ad745d1a6872790dacc45df876ccd5cfc1` before edits. The task checkout lacked a dependency link. I linked the existing canonical packages for reading. The [guarded script](combined-checks.md) used the staged Git tree, a disposable home and private Prisma packages. It generated both Prisma 6.19.2 clients only in the isolated copy and removed that copy on exit. Node 26.6.0 used disposable PostgreSQL 17.10 clusters on private Unix sockets.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{agent-briefing.db,briefing-work.db,briefing-search.db,subject-briefing.db,subject-discussions.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,library-history,product-identity,product-identity-contract,product-identity-store.db,product-identity-api.db,operator-recheck.db,product-links,access}.test.ts
```

The [fixture](../../lib/build/test-fixtures/briefing-preview.test.fixture.ts) compares the actual POST response with the parsed evidence line from the offline reader. It removes only the pilot project field and adds the expected limit metadata. The existing [first-turn test](../../lib/build/agent-briefing.db.test.ts) captures the line with a fake executable. The API tests use simulated Clerk and request context. No real sign-in, external thread, provider, worker process, shared database, full build, publication, integration or deployment formed part of verification.

All **165 focused tests passed with zero skips**. The first run exposed a fixture variable that shadowed Node’s `process`. The rerun passed after renaming that variable. The browser contract bundled in memory with esbuild. The gated strict TypeScript check passed with emit and incremental output disabled. It covered the briefing, discussions, overview, memory, identity and link modules, related tests, memory handler and workspace imports. Git whitespace checks passed.

- “Improve how we add videos.” found **Import video** after the **Add source** rename. Estio returned decision revision 4 and Substo returned revision 2. Both cited their own feedback at revision 1. Checks excluded the pending edit, inactive rule, original note and sibling proposal.
- The [search tests](../../lib/build/briefing-search.db.test.ts) verified stale links and the four search limits. The [work tests](../../lib/build/briefing-work.db.test.ts) covered stale plans, withheld citations and a job update between ranking and work lookup. The next preview observed that update.
- The [memory tests](../../lib/build/product-memory-api.db.test.ts) rejected an 8,000-unit question and accepted 512 units. Demotion or replacement during streaming or a blocked work query returned 403. The fixtures compared memory events, nodes, edges, discussions, jobs and control records before and after preview reads. All six sets stayed unchanged.
