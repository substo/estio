# DearBuild 2.4a — Read one confirmed Product record

Local branch `t3/product-memory-overview-api` fast-forwarded to `35ee2ba97dbc31512aeb5446ab73ee717cbdd541` before edits. The owner memory switch stays **off by default**. This change adds one read action to the [existing handler](../../app/api/build/product-memory/route.ts). It changes no page, route path, database schema or execution policy.

## UI contract

Request the overview when the owner opens one confirmed feature or assigned process. Select Estio or Substo explicitly for a shared record. Avoid requests for every list row. Use the existing workspace access boundary and send `POST /api/build/product-memory` with the signed-in Estio session.

```json
{"action":"overview","target":{"id":"synthetic-import-video","revision":3,"app":"estio"}}
```

- Use [OwnerOverviewRequest and ownerOverview](../../lib/build/product-overview-api.ts). Send the permanent ID and current positive node revision through 2,147,483,647. An assigned process uses its `op-` UUID. The target has the same three fields as a Talk selection. Only `estio` and `substo` are valid.
- Follow the [memory API](memory-api.md) rules for JSON, exact Origin, Fetch Metadata and the 65,536-byte request limit. Omit query parameters and project headers. Unknown fields, duplicate keys, aliases, questions, prior keys, commands and cursors fail. The server does no text search.
- Require HTTP 200 and a valid `ownerOverview` result. Match `subject.id`, `revision`, `app`, `kind`, `scope` and `name` against the current selection and Product record. Ignore obsolete successes after a session, request or selection change. Render prose and titles as untrusted plain text. Keep identifiers behind details.
- Every response uses `Cache-Control: private, no-store`. Apply [workspace denial](access-denial-view.md) even for a late 403 or upstream 401. Discard private state. A disabled 404 closes the memory surface. Correct malformed input on 400. On 409 refresh Product and require a new selection. Never follow a rename automatically. A 503, malformed success or interrupted read leaves the overview unavailable. Discard the partial result. The [existing error bodies](memory-api.md#errors-privacy-and-retry) apply unchanged.

## Read the sections independently

The top-level `status` describes approved guidance. `subject.app` is the concrete selection. `subject.scope` is the stored edition or `both`. Each entry in `scopes` contains `app`, `accepted` and `omitted`. The selection comes first. Only a shared subject adds a second scope for `both`.

| Guidance status | Display rule |
| --- | --- |
| `found` | One scope has accepted guidance and all its units fit. |
| `unknown / no-accepted-memory` | Keep work visible. Other constraints can exist. |
| `review / shared-overlap` | Show both scopes separately. Neither wins. Check both omission counts. |
| `review / omissions` | Show the available complete units and the omission count. |

Each unit has a `kind` of `decision` or `goal`, accepted `text`, the owner's review `reason`, `citation` and `feedbackCitation`. Each citation contains `subjectId`, `app`, `recordId` and the exact record `revision` within the server-selected pilot. Feedback always cites revision 1. The node revision is separate. Keep original words, pending memory proposals and review actions in **Decisions and feedback**. A pending edit can coexist with an earlier acceptance.

`openWork.proposals` contains unapproved jobs only. `openWork.tasks` contains the other verified open jobs. Each entry supplies `jobId`, ledger `revision`, `title`, exact `state` and `stage`. The [stage mapping](../../lib/build/contract.ts) keeps proposed work separate from queued work. Approved and capacity-waiting jobs are queued. Working, stopping, blocked and awaiting review have distinct stages. Failed jobs count as blocked. Settled and revoked jobs supply no open entry.

| Work status | Display rule |
| --- | --- |
| `verified` | The listed links passed verification. More work can exist. |
| `unknown` | Work could not be established. Never infer an empty queue. |
| `review / links` | Some links need review. Show only the verified portion. |
| `review / limit` | The read reached a limit. Either list can be partial or empty. |

`release.status` always equals `unknown`. A task, decision or successful read proves neither current behavior nor delivery. Independent release evidence remains outstanding. The action cannot start work, change records, archive discussions or grant approval.

## Authority, privacy and limits

Only `DEARBUILD_OWNER_MEMORY_ENABLED=1` opens the route after the host, origin, administrator and impersonation checks. The [original actor](operator-recheck.md) survives body streaming. A fresh gate can veto that actor. The [direct reader](subject-briefing.md) and [work checks](briefing-work.md) use one repeatable-read snapshot. The database checks the original account before lookup and locks it for share before returning data. A stale, missing, unconfirmed, ambiguous or inapplicable subject yields a generic conflict without guidance or work. A concurrent change can also invalidate the snapshot. There is no automatic retry. A Clerk-only sign-out after the gate or a change reversed before a check can escape detection.

- Replay at most 256 events per applicable journal. Overflow, invalid history and failed queries withhold the entire result. Keep at most eight complete units and 24 KiB of serialized unit content per scope. The budget includes the original note before projection. Count each omitted unit once.
- Filter by project and subject before limiting work. Verify the reviewed edition, subject revision, complete plan and linked nodes. The limits are 32 pending candidates, eight cards per plan and 256 affected nodes. Candidate or node overflow withholds both lists. Return at most eight verified jobs in total, selected by job ID before grouping. This order gives no precedence. The workspace's latest 200 jobs do not constrain this lookup.
- Limit titles to 160 Unicode code points. Withhold technical paths and detected thread references. The projection omits raw feedback, draft memory, identity history, actors, approvals, prompts, plans, transcripts and checkpoints. Free text can still contain sensitive words entered independently. Keep the existing pilot, reader compatibility and recovery gates. Disable the memory switch to close access.

## Local checks

Used the [isolated recipe](combined-checks.md) with the canonical dependency link and a temporary source copy, home and Prisma packages. Generated both Prisma 6.19.2 clients in scratch. Node 26.6.0 ran serially at reduced priority after the release gate cleared. The [fixture](../../lib/build/test-fixtures/owner-overview.test.fixture.ts) called the real POST in process with synthetic Clerk and Next context. Each database test used a disposable PostgreSQL 17.10 cluster on a private Unix socket.

```zsh
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{briefing-work.db,subject-briefing.db,product-memory-api.db,briefing-search.db,agent-briefing.db,product-memory-store.db,product-memory.db,product-memory,library-history,product-identity,product-identity-contract,product-identity-store.db,product-identity-api.db,product-links,product-links.db,product-links-api.db,operator-recheck.db,talk-identity.db,access}.test.ts \
  lib/auth/dearbuild-product-routing.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/*briefing*.ts","lib/build/product-identity*.ts","lib/build/product-memory*.ts","lib/build/product-overview*.ts","lib/build/product-links*.ts","lib/build/talk-identity.db.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/access.test.ts","lib/build/library-history.test.ts","app/api/build/product-memory/route.ts","app/(main)/dearbuild/workspace.tsx","lib/auth/dearbuild-product-routing.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

**183 tests passed with zero skips.** Strict targeted TypeScript and Git whitespace checks passed. The initial privacy assertion matched the state `blocked-stale-approval`. The corrected assertion checks for an approval field. The strict response schema rejects extra fields.

- [Handler checks](../../lib/build/product-memory-api.db.test.ts) covered the disabled switch, origin, impersonation, body limits, malformed selectors, an assigned process and stale revisions. Demotion and reassignment during streaming returned 403. Corrupt history returned 503.
- [Work checks](../../lib/build/briefing-work.db.test.ts) found the renamed Library feature in both editions. Estio returned decision 4, feedback citation 1, one proposal and two queued jobs behind 205 newer rows. Substo returned decision 2 and its own proposal. Draft 5, earlier decisions and raw feedback stayed private. Reads preserved memory events, nodes, edges, control, jobs and conversations.
- A job change during a subject lock wait appeared only on the next read. An identity change during that wait returned 409. Revocation or reassignment during the work query returned 403. Duplicate thread references and broken plans required review. Nine proposals returned eight and a limit warning. Candidate overflow withheld both lists.
- [Subject checks](../../lib/build/subject-briefing.db.test.ts) covered conflicting scopes, omitted whole units, foreign project collisions and journal overflow. A failed work query withheld the guidance too.

The checks used synthetic data. They exclude real sign-in, a browser, full Next.js dispatch, shared databases, live services, worker execution, a full build and deployment. The next UI change can consume the contract on demand. Keep activation separate.
