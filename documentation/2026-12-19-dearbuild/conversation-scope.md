# DearBuild 2.1b3 conversation scope

Local task branch `t3/dearbuild-conversation-scope` starts at `d139507ff7c6e66df3b2c41fefcb2a3cb65b7c64`. It uses the [pilot access contract](project-access.md) and [workspace approval checks](workspace-scope.md).

## Behavior

- The operator API passes the authenticated project to all three conversation readers. Owner and relay commands require the same trusted context. A request cannot select a project.
- [Conversation storage](../../lib/build/talk.ts) applies the project before ordering, limiting, locking or writing. The limits remain 20 open and 50 archived conversations. Relay reads up to five active and five background conversations. Polling reads the scoped control without creating it.
- Readers check plan keys, task links, approval nodes, task nodes and execution mirrors in batches. Lists omit inconsistent conversations. A direct request fails. Auto-archive checks the project, state, saved plan and update time again before writing.
- Page messages have unique IDs. Delivery acknowledgements must identify messages from that conversation. The relay cannot rebind the thread. A successful sync requires a bound thread. A failed relay keeps the transcript and cannot propose work.
- The scoped task supplies the execution thread. The mirror ID, task ID, state and thread must agree on every read and sync. Older separate execution threads remain valid. Mirrors accept transcript and history updates only. Their replies cannot create proposals, change memory or approve work.
- A saved plan with no tasks and no started keys can still create its proposals. A partially resolved set fails. A new run can withdraw only unchanged proposals from the previous plan. Existing approvals survive. New tasks and mirrors use explicit project IDs and inserts. A global key collision aborts the transaction.
- Start checks the saved run and proposal content. A revised or recovered proposal needs separate task review. The shared approval helper resumes the queue only on fresh approval. Repeated Start cannot undo a later pause. History expansion records observed messages before accepting new Start instructions. New plans retain the previous message digests.

## Local verification

Used a private source copy with private Prisma packages and Prisma Client 6.19.2 generated from the task schema. The [database fixture](../../lib/build/test-postgres.ts) starts PostgreSQL 17.10 on a private Unix socket. It replaces both database URLs before importing the client and removes the cluster after each test. A nonexistent socket placeholder satisfies modules that initialize Prisma during unit test imports.

```sh
export NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
export DATABASE_URL='postgresql://fixture@127.0.0.1:55439/postgres?host=%2Ftmp%2Fabsent-dearbuild-conversation'
export DIRECT_URL="$DATABASE_URL"
node --import tsx --test --test-concurrency=2 lib/build/{access,build,conversation-scope.db,conversations,external,features,project-access.db,retired-pages.db,story,talk-policy,workspace-scope.db}.test.ts
```

All 74 tests passed with zero skips. The [conversation fixture](../../lib/build/conversation-scope.db.test.ts) exercises the operator route with a simulated administrator and the worker route with a synthetic bearer. Separate table copies retain unique indexes and allow invalid project links. The original pilot constraint remains. The fixture verifies one project and zero memberships.

The tests cover forged contexts, selectors, foreign row locks, matching thread IDs across fixtures, list limits, history replay, duplicate delivery, concurrent edits, concurrent Start, auto-archive, reopening and read-only mirrors. A collision on the second proposal rolled back the first insert, prior revocation, memory and plan changes.

Focused strict TypeScript used the repository configuration with no emit or incremental cache. Entry points were the operator and worker routes, access, conversation, talk policy, workspace and project access tests. The staged diff passed the Git whitespace check.

## Integration limits

Keep the single-project restriction. A database thread link cannot prove which repository or remote T3 environment a worker contacted. The existing sync protocol identifies the conversation by ID. Worker credential binding, repository verification, claim-time conversation reads and recovery still require the [remaining project checks](phase-2.md). No admission grant or new execution authority was added.

No shared database, live sign-in, actual worker, T3 operation, paid call, service change, full build, full typecheck or deployment ran.
