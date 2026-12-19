# DearBuild 2.4b1 — Open planning discussions for one Product selection

Local branch `t3/owner-planning-discussions` started at `05fe94567947e1a6ade561b96cca5fa8fcb6ae21` after a clean fast-forward. This is a server and contract change. The existing owner memory switch stays **off by default**. The [overview](product-overview-api.md) and memory history keep their contracts.

## UI integration for 2.4b2

1. Offer **Open discussions** for a confirmed feature or assigned process. Use one explicit Product selection. Choose Estio or Substo for a shared subject. Preserve the selection and return path. Never load a list for each Product row or on a polling interval.
2. Use the existing [owner memory session](../../app/(main)/dearbuild/product-memory.tsx) and [access boundary](../../app/(main)/dearbuild/access-boundary.tsx). Send the following JSON to `POST /api/build/product-memory` with the signed-in Estio session. Follow the [request rules](memory-api.md#request-contract-for-the-review-ui). Use the permanent ID, current node revision and concrete edition from the reviewed record. An assigned process uses its `op-` UUID. Omit aliases, cursors, project selectors and commands.

```json
{"action":"discussions","target":{"id":"library","revision":3,"app":"estio"}}
```

3. Require HTTP 200. Validate the entire response with [ownerDiscussions](../../lib/build/subject-discussions-api.ts). Use `OwnerDiscussionsRequest` and `OwnerDiscussions` for the request and result. Match all three target fields against the current selection. Discard obsolete successes after any change of session, request, selection or disclosure.

```json
{"target":{"id":"library","revision":3,"app":"estio"},"status":"review","truncated":false,"items":[{"talkId":"before","updatedAt":"2026-12-19T08:00:00.000Z","subjectRevision":2,"review":true}]}
```

4. Label each discussion with its update time and saved subject revision. Use the list position to distinguish ties. Keep the local ID out of the label. Talk copies the first message into its title. The summary therefore omits the title, all free text, thread IDs, transcripts, plans, approval data and history.
5. On explicit open only, use the existing signed-in `GET /api/build?talk=${encodeURIComponent(item.talkId)}` detail read. Do not send `talk-job`, create a mirror or use a job fragment. A cached workspace talk alone cannot recheck the destination. Require the exact returned ID, an open planning state, no archive or execution marker, and the same saved subject ID, edition and `item.subjectRevision`. Discard a changed or unavailable destination. Refresh Product and require a fresh selection. Keep the return path and edition.
6. Treat an older revision or a review flag from either read as **Review required**. Allow inspection only. Hide reply, Start and card approvals. Never replace the saved revision. A fresh discussion requires a separate explicit selection. Even a current summary grants no authority. Keep all [Talk checks](talk-identity.md) and recheck the live selection before continuing.

| Result | Display |
| --- | --- |
| `verified` | The listed links passed the checks in this snapshot. Other discussions can exist. |
| `unknown` | No verified link was found. Other discussions can exist. |
| `review` | A selection needs review, a link failed verification or a limit applied. Show only returned items. |
| `truncated: true` | Show a limit warning even if the list is empty. There is no cursor, total or completeness guarantee. |

All responses use `Cache-Control: private, no-store`. Apply [denial handling](access-denial-view.md) to a 401 or 403 even after navigation. Clear private data and drafts. A disabled 404 closes the memory surface. Correct a 400 before retry. A 409 requires fresh Product selection. A 503, transport failure or invalid success leaves the list unavailable. Discard partial data. Follow the [standard error bodies](memory-api.md#errors-privacy-and-retry).

## Server checks and limits

The [reader](../../lib/build/subject-discussions.ts) uses the [same snapshot and locked identity lookup](../../lib/build/subject-briefing.ts) as overview. The fresh gate can veto the original operator. PostgreSQL checks that account before the lookup and locks it for share before returning data. One repeatable-read transaction covers the subject, links and discussion list. The reader needs no memory journal, workspace housekeeping or model. A stale target conflicts. A stored revision before first confirmation or after the current revision cannot qualify.

- Match only the pilot project and the exact saved `plan.subject.id` and `plan.subject.app`. Open states are `queued`, `thinking`, `idle`, `waiting` and `error`. Exclude archives and execution mirrors. Never infer association from a name, message, affected file, job or report.
- Inspect the newest 32 matching candidates plus one overflow indicator. Order by `updatedAt` descending, then local ID ascending with PostgreSQL C collation. Return up to eight verified links in that order. A plan above 512 KiB of PostgreSQL JSON text is withheld with a limit warning. The workspace's 20 recent discussions do not constrain the query.
- Check local ID collisions and duplicate planning bindings across the project, including outside this edition and window. Reject reserved destinations such as `job:` and `execution-`. A separate external report naming the same thread neither supplies nor invalidates a planning link.
- Use [checkedTalks](../../lib/build/talk.ts) and the [overview card checks](../../lib/build/briefing-work.ts). An empty plan needs no jobs. An unstarted draft can precede its entire job set. Once any card key exists, require all cards and explicit checkpoint links. Reject inconsistent approvals, source scope, affected nodes and ambiguous keys. Inspect up to eight cards per plan and 256 affected nodes per batch. A node limit withholds linked plans. Independently checked jobless discussions can remain visible.

The list and detail are separate snapshots. Existing detail access, polling, archive, approval and execution behavior stays unchanged. A Clerk-only sign-out after the gate or a change reversed before a check can escape detection. Stored links do not establish remote thread ownership. A privileged rewrite cannot be authenticated here. JSON filtering can scan many rows. Production performance, effective privileges, real sign-in and the future UI remain unverified. Keep the [pilot and live activation gates](project-isolation-audit.md) in place.

## Local evidence

Used the [guarded isolated recipe](combined-checks.md) with the task changes copied into the temporary source tree. The task checkout lacked its dependency link. I linked the existing canonical packages and used them read-only. The script copied both Prisma packages privately, generated the legacy and current clients only under the checked temporary root and removed the tree on exit. Node 26.6.0 and Prisma 6.19.2 used disposable PostgreSQL 17.10 clusters on private Unix sockets.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{subject-discussions.db,briefing-work.db,subject-briefing.db,product-memory-api.db,product-memory-store.db,product-memory,product-identity,product-identity-contract,product-links,conversations,access}.test.ts
```

All 95 focused tests passed with zero skips. The [route fixture](../../lib/build/subject-discussions.db.test.ts) called the actual memory POST and Talk detail GET with simulated Clerk and request context. It verified a jobless selection behind 40 newer discussions in the other edition, a process, a rename, stable ties, overflow, ambiguous and foreign rows, broken links and a separate report. A stale reply returned 409. Six Build tables stayed unchanged across reads, including a discussion eligible for automatic archive. The [memory fixture](../../lib/build/product-memory-api.db.test.ts) also tested the disabled gate, account replacement during streaming and demotion during a node lock wait. A separate lock wait on discussions tested the snapshot and final account check.

The browser contract bundled in memory with esbuild. The gated strict TypeScript check extended the repository settings with no emit or incremental output. It covered the new modules and tests, related briefing, memory, identity, link and conversation modules, the owner handler and DearBuild workspace imports. Git whitespace checks passed. No live request, shared database, worker process, provider, full build, push, release integration or deployment ran.
