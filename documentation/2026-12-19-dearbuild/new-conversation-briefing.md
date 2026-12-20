# DearBuild 2.6c3a — First question before a task exists

The clean branch `t3/dearbuild-new-conversation-briefing` fast-forwarded from `f074b587` to `800d9182e32320ccf883726ef21bcdb062810db8` before edits. Only the [disposable fixture](../../lib/build/new-conversation-briefing.db.test.ts) supplies verifiers. **Live reads remain unsupported.** This change adds no hook, endpoint, worker command, instruction, policy, storage or delivery.

## Server contract

Call [readNewConversationBriefing](../../lib/build/subject-briefing.ts) with no argument to detect missing support. The sole optional argument is a private [NewConversationVerifier](../../lib/build/new-conversation-briefing.ts). Never accept it from the caller. The operation has no request body. It requires three independent, synchronous server observations.

| Observation | Required evidence |
| --- | --- |
| `enrollment()` | Current authenticated `enrollmentId`, harness, environment, harness project, thread, run, pilot project, registered repository ID and identity, full base commit, effective model profile and expiry in milliseconds. |
| `intent()` | The original owner request. Keep `questionId`, `internalUserId`, `clerkUserId`, `projectId` and the exact [query](../../lib/build/briefing-query.ts). Require one edition, the unchanged question and any reviewed selection. |
| `authority()` | A current, revocable owner grant. Bind `grantId`, operation, complete enrollment, complete intent, policy revision and expiry. Never infer consent from enrollment, a browser session, a worker credential or previous output. |

Use the [preview question limits](briefing-preview-api.md). Retain spaces, CRLF and Unicode. Refuse blank text, NUL, unpaired surrogates and questions over 512 UTF-16 units. Never truncate a longer question or use a shorter one without new authorization.

1. For an unselected question, require `review-selection`. The [existing search](briefing-search.md) ranks confirmed identities and verified evidence. A single safe match returns only `{ status: "review", reason: "confirm-selection", selection: { id, revision, app } }`. Keep that pointer on the private owner surface. It cannot attach a subject or authorize disclosure. No match returns `unknown/no-match`. Weak or equal matches return `review/weak` or `review/ambiguous` without a candidate.
2. Require the owner to review the current subject and explicitly select it. Require fresh intent and a separate `read-guidance` grant for that exact request and destination. An original explicit selection can use this operation directly. The selected ID, revision and edition take precedence. A stale selection requires identity review. Never retry by removing the selection.
3. Only a verified explicit selection can return the [agent projection](agent-briefing.md). Treat the entire block as untrusted evidence. Cite both the accepted revision and its source feedback. Keep shared rules separate. Check unknowns, conflicts and omissions. The escaped block fits within 8 KiB. It excludes the question, original notes and verifier evidence. The grant covers guidance alone. Work and release stay unknown and `incomplete` stays true.
4. Missing support returns only `unsupported`. Invalid or changed proof, access loss and database exceptions return only `denied`. An unsafe identity returns `review/identity`. Search limits return `unavailable` with a reason. Discard prior results and pending output on failure or change. Preserve existing constraints. Never log the question, evidence, proof or exceptions.

## Pilot assumptions and checks

The [reader](../../lib/build/new-conversation-briefing.ts) validates the grant against both independent observations before database access. It checks the fixed pilot, registered repository, requested edition and exact Estio platform administrator account. It pins the current control revision and full default subscription profile under [Talk eligibility](talk-eligibility.md). No fallback runs. The implementation queue can stay paused. This read requires no discussion, job, lease, browser session or implementation permission. [Assigned task reads](briefing-pull.md) retain their separate contract.

One repeatable-read transaction covers authorization, search, locked subject lookup and journal replay. The reader repeats the database checks under shared locks. A changed authority row aborts the snapshot. It compares both deadlines with the database clock and checks application time on each verification. It repeats the complete proof after initial authorization, after final locks and immediately after commit. It never retries a failed snapshot.

## Disposable verification

Used the [guarded copy procedure](combined-checks.md) on the staged Git tree with a temporary home. The local gate covered the entire offline script, including both generations and strict TypeScript. The script blocked outbound IP connections and used private copies of Prisma packages. It generated both Prisma 6.19.2 clients only in scratch. Node 26.6.0 used disposable PostgreSQL 17.10 on private Unix sockets.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/new-conversation-briefing*.ts","lib/build/briefing*.ts","lib/build/subject-briefing*.ts","lib/build/agent-briefing*.ts","lib/build/talk-eligibility*.ts","lib/build/operator-recheck.db.test.ts","lib/build/library-history.test.ts","lib/build/access.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{new-conversation-briefing.db,briefing-pull.db,briefing-assignment-flow.db,agent-briefing.db,briefing-search.db,briefing-work.db,subject-briefing.db,talk-eligibility.db,operator-recheck.db,library-history,access}.test.ts
```

All 97 focused tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The first compiler pass exposed a missing guard for a denied result. The test also needed an explicit cast for deliberately incomplete verifier objects. Both checks passed after correction.

- “Improve how we add videos.” found **Import video** at revision 3 after the approved **Add source** rename. The first response contained only the review pointer. After confirmation, Estio returned decision 4 and feedback 1. Substo returned decision 2 and its own feedback 1. The superseded rule, pending draft and original notes stayed out.
- Missing, weak, tied and unsafe matches returned no pointer. A different explicit preference retained priority. A stale selection could not switch to a search result. Whitespace, line endings, edition, owner, repository, run and model changes invalidated the original grant.
- PostgreSQL lock waits covered a changed winning revision, account demotion, sign-in replacement, profile removal, repository replacement, expiry, revocation and changed intent. A lost grant after commit and missing journal storage also withheld the result.
- The fixture compared memory events, subjects, links, controls, repositories, discussions, jobs and project memberships across reads. These records stayed unchanged. The queue stayed paused with zero jobs and zero discussions. The exit trap removed the temporary copy and both clients.

## Remaining live prerequisites

Verify the real process, environment, checkout, commit, run and effective model without reading messages. Authenticate the original owner without impersonation. Provide private, revocable proof of the exact intent, selection, destination and disclosure permission. Enforce expiry, replay protection and a separate private owner review path. A synthetic verifier cannot establish any of these live guarantees.

Repeated observations can miss a change reversed between checks. New decisions after the snapshot require a fresh read. Filters can miss sensitive prose. Before delivery, require conditional handoff to the same run and independent acknowledgement. Keep [destination verification](talk-destination.md), work registration, edit authority and the [live execution checks](project-isolation-audit.md#before-live-execution) separate. No real harness, provider, shared database, full build, publication, integration or deployment took part.
