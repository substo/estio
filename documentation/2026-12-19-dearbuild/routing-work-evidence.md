# DearBuild 4.1a2 — Discussion and work evidence for a Library note

The [server reader](../../lib/build/routing-work-evidence.ts) has only an [offline test caller](../../lib/build/routing-work-evidence.db.test.ts). It supplies the discussion and work portion of the [routing preview](routing-preview.md). No application route exposes it. It cannot grant disclosure, delivery or permission to edit.

## Read one owner selection

Call `readRoutingWorkEvidence(entry, eventId, readSelection)` only from trusted server code. Keep the result inside the owner operation. Never accept the projection, selection reader or project from a client.

| Input | Source and checks |
| --- | --- |
| `entry` | Pin the original request, issued Build administrator and active session. [Library history](../../lib/build/review-note-history.ts) rechecks the owner memory gate, Estio origin, session, account and active pilot OWNER membership. |
| `eventId` | Use the exact saved Library event. History checks the original author and returns the project and concrete edition from the authorized scope. The work reader ignores the note text. |
| `readSelection(tx, event)` | A trusted server reader must obtain the latest confirmed owner association inside the same repeatable-read transaction. Return only the matching project, event, edition, confirmed status, classification revision and subject. Only tests supply this reader. |
| `subject` | Supply the permanent feature or assigned process ID, concrete app and reviewed node revision. The reader locks the scoped node for share and checks the [Product identity](../../lib/build/product-identity-store.ts). A shared node still requires one exact edition. |
| Discussions | The [shared window](../../lib/build/subject-discussions.ts) checks saved subjects and revisions, open planning states, local ID collisions and duplicate planning bindings. An older jobless discussion can qualify. A thread ID can reveal a conflict. It cannot establish ownership. |
| Work | [Plan checks](../../lib/build/briefing-work.ts) verify all cards, approvals, affected nodes and checkpoint references. A second query checks pending jobs by subject, approval, explicit Talk link and implicit plan key. Both directions must agree. |

The pilot admits Estio Library observations only. Account, membership, origin and edition locks protect the final check through commit. The history reader checks the session again after commit. Changes invisible to that request can escape detection. A concurrent change to work can appear first in the next snapshot.

## Interpret the result

- A missing note or missing, unconfirmed or mismatched selection returns `null`. Denial or read failure raises the generic `BuildForbidden`. Discard older results.
- `observed` means the listed local links passed the checks. The snapshot still has `coverage: "incomplete"`. Empty results and exceeded limits also remain incomplete. Stale or conflicting evidence withholds the list. Never interpret a withheld list as an empty queue.
- Each discussion carries its local ID, project, exact subject, review flag, state and [open work stages](../../lib/build/contract.ts) in plan order. A draft can precede all its cards. Once any card exists, every sibling must verify. A pending action on settled work prevents an idle conclusion.
- Talk titles and messages stay outside the queries. Existing plan and spec checks compare original card fields only for integrity. No label, prose or recency determines the purpose. The result excludes plans, titles, thread IDs, job IDs, approvals, messages, credentials and note text.
- The scoped window admits up to 32 discussions, 512 KiB per plan, eight cards per plan and 256 affected nodes. The reverse check admits up to 32 pending jobs. Both windows use one overflow row. PostgreSQL can examine more rows to find JSON references and collisions. Production cost remains unmeasured.

## Remaining joins for 4.1b

1. Verify the original save receipt against the immutable event. Recover interrupted inbox entries and enforce one record per project and event. Retain every owner correction. Bind the latest classification to its selected subject, reviewed evidence and edition.
2. Establish independent coverage of relevant work, including unassigned, external and historical records. Never promote `observed` alone. Compare each discussion outcome against the exact event and classification revision. Both disposition and intended outcome need separate owner evidence.
3. Join the attempt ledger for this event. Prove the absence of a prior send before using `none`. Reconcile uncertainty and corrections before any retry. Serialize concurrent consumers and preserve destination, attempt, policy and worker identities.
4. Verify [destination ownership](talk-destination.md), worker readiness, planning policy and permitted disclosure separately. The defaults are `unknown` outcome, `unsupported` destination, `unknown` worker and `withheld` planning. Refresh authorization and all evidence after waits. A preview grants no right to open history, start work or send anything.

## Disposable checks

Base `27174f29475c575e257e39a42fc0638864f5ca64`. Run `python3 scripts/local-heavy-work.py status` first. Use the local typecheck gate with a fresh zsh script and a temporary home. Follow [combined checks](combined-checks.md) through the legacy client export. Archive the staged tree with `git archive "$(git write-tree)"`. Keep both generation guards and exit cleanup. Append the following commands.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/routing-*.ts","lib/build/subject-discussions*.ts","lib/build/briefing-work*.ts","lib/build/review-note-history*.ts","lib/build/briefing-pull*.ts","lib/build/access.test.ts","lib/build/test-postgres.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-work-evidence.db,routing-preview,subject-briefing.db,review-note-history.db,conversations,library-history,product-identity,product-identity-contract}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
grep -q '^# fail 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 64 tests passed with zero skips on code tree `7650ad767da4c38f24982c0cf8293950277d2d7b` before this report. Strict targeted TypeScript 5.9.3 and Git whitespace checks passed. Node 26.6.0 used private Prisma 6.19.2 clients and disposable PostgreSQL 17.10 clusters on Unix sockets.

- The fixture saved two notes and persisted discussions and jobs. Independent synthetic decisions selected different discussions for two outcomes on the same feature. The read found an older job and a jobless discussion behind 205 newer jobs and 40 newer discussions.
- The tests covered every open stage, busy and waiting conversations, missing sibling cards, collisions, partial windows, external reports and cross-scope records. Revocation, demotion and a session change during a lock wait withheld the result.
- Eight tables stayed unchanged across repeated reads, including a discussion eligible for automatic archive. The adapter fixture recorded zero fetch calls. The only caller is the test. The pilot used simulated request context, owner decisions and delivery evidence.

No live service, shared database, T3 call, worker, dispatch, migration rollout, full build, push or deployment formed part of verification.
