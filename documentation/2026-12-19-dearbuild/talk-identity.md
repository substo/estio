# DearBuild 2.2c3a — Talk subject selection

19 December 2026 · Local branch `t3/talk-identity-audit` · Base `0ee8e74e1365c5cbca5a317e3ec95960cccb2274`

This change covers the Talk part of [P1.2](project-isolation-audit.md). Keep [identity confirmations](product-identity-store.md) in disposable fixtures. The existing UI still sends plain text. This candidate removes automatic feature links from that text.

## UI request and response

Send a same-origin POST to `/api/build` for a new discussion. Use the current [workspace row](product-identity-view.md) ID and revision. Select one edition even for a shared record.

```json
{
  "action": "talk",
  "text": "Keep the original notes when someone adds a duplicate URL.",
  "subject": { "id": "feature-a", "app": "estio", "revision": 3 }
}
```

- The [contract](../../lib/build/talk-subject.ts) accepts `estio` or `substo`. Use the assigned `op-…` ID for a process. The optional model selector remains `profileId`. Omit `subject` for general discussions. Send replies with `talkId` and no subject. No other command can set the selection.
- Keep the selection separate from editable text. Send the revision the person reviewed. Never refresh it silently. Do not retry a rejected write as an unbound discussion.
- Expect HTTP 400 for malformed input or a subject on a reply. Access denial returns 403. A stale, unavailable, unmanaged or wrong-edition selection returns 409. No lookup result includes private confirmation evidence.
- The [Talk service](../../lib/build/talk.ts) stores the selection as `BuildTalk.plan.subject`. Before the first proposal the plan has an empty run ID and empty task arrays. Check `items.length` before showing Start. Conversation detail and workspace reads can return `plan.subjectReview: true` before the next sync. Hide Start and card approval on review. Always handle a late conflict from the server.

## Checks and recovery

The server selects the pilot project. Creation locks the selected node through commit. The strict node reader checks confirmation history, namespace, edition and exact node revision. [Operator rechecks](operator-recheck.md) remain in force. A subject grants no permission to propose, approve, run, merge or deploy.

Sync preserves the selection through transcript replacement, truncated history, replies, manual and automatic archive, reopening and new plans. Only the selected subject enters new tasks as a feature or process. Explicit file and folder scope can still add page and resource context. Bound discussions exclude sources marked only for the opposite edition. This filter cannot establish the host policy of every scanner default. Existing jobs keep their IDs and affected rows. Older discussions retain their existing plans and have no inferred subject.

The [approval path](../../lib/build/store.ts) checks the selected row and affected IDs under the transaction locks. This includes individual cards, plan Start, relayed Start, revisions, recovery and redo. An implicit task key still locates the discussion if the checkpoint loses its link. A bound proposal needs both links for approval. Worker claims and renewals check the saved selection against the locked approval rows. Operator and relay attribution remain separate. The existing fresh Start, replay, pause, scope, profile and admission rules still apply.

On a conflict, sync retains the transcript and replay evidence. It sets a persistent review flag and leaves existing cards intact. It skips new proposals, plan replacement, decision extraction and Start. A read alone does not write that flag. Approval conflicts roll back the transaction. Existing invalid task links and malformed plans still fail closed.

1. Review the current product record and edition. Check the original discussion and tasks for work already started.
2. Keep the old transcript and approvals. Use existing stop and recovery procedures for active work. A subject change does not cancel a running writer.
3. Start a new discussion after review. Select the current ID and revision explicitly. Review each new proposal before approval. Never edit stored JSON to clear the flag or transfer the work.

## Reader rollout

In a scratch copy I exported the unchanged `savedPlan` parser from `0ee8e74e:lib/build/talk.ts`. Both parsers accepted null, an empty unbound plan and an execution mirror. Only the candidate accepted the bound plan and the same plan with the review flag. The older strict reader can omit a conversation from lists and polling. Older individual approval code can ignore the new restriction.

Drain incompatible web slots, relays and direct tools before allowing the first shared selection. Establish a rollback revision that understands both plan shapes and enforces the checks. Rehearse restore and compare conversations, jobs, links, approvals and replay history. After a bound write, stop new writes and use a compatible revision for recovery. Preserve all records. Never strip the binding to fit an older parser.

## Local verification

Used [the isolated recipe](combined-checks.md) with a disposable home, file-only Git transport, Node 26.6.0 and private Prisma 6.19.2 clients. PostgreSQL 17.10 ran on temporary Unix sockets. [The regression](../../lib/build/talk-identity.db.test.ts) called the real operator handlers with simulated Clerk and request context. It used synthetic relay events and in-process claim checks.

```zsh
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{access,build,conversations,talk-policy,design-system,external,features,product-identity,product-identity-contract,project-access.db,conversation-claim.db,conversation-scope.db,daily-scope.db,product-identity-store.db,watch-receipts.db,worker-action-scope.db,worker-leases.db,workspace-scope.db,worker-identity.db,operator-recheck.db,talk-identity.db,product-map-identity,workspace-view,worker-admission.db}.test.ts \
  lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts
```

**243 tests passed, zero skipped.** The selection includes the [P1.1 regressions](operator-recheck.md). Targeted strict TypeScript passed without emit or incremental output. Entry points covered Talk, the store, conversation tests, operator rechecks, product identity, workspace scope, worker leases, Build API handlers and the Talk component. Git whitespace checks passed.

- Estio A changed from Add source to Import video. Its approved alias still resolved to A. Substo B reused Add source. The old selection entered review. Neither that conversation nor an unbound copy attached work to B.
- Tests covered a second Estio feature with the same name, a shared process, changed seed text, replacement history, repeated sync and delayed approvals. A second project reused the same ID in a fixture table. It could not satisfy a missing or stale pilot selection.
- Revocation during a node lock wait returned 403 and created no conversation. A forced failure on the second approval rolled back the first approval, plan and queue change. The retry succeeded. A later process rename blocked claims, recovery and redo.
- The first archive assertion assumed a concurrent past-list read included the newly archived row. The corrected test checks persisted state and the next list read.

A separate scratch rehearsal used `pg_dump -Fc` and `pg_restore --single-transaction --clean` in the same disposable cluster. It compared all six discussions, seven tasks, seven nodes, control state and two detail responses before and after restore. They matched. The stale card still returned 409. This rehearsal covered synthetic data only.

**Open work.** Connect the UI and test selection, denial, stale responses and recovery. Repeat the combined audit before shared writes. Legacy cards cannot prove how an old feature link was chosen. Review them before execution. The [live relay findings](project-isolation-audit.md) and startup gates remain open. No UI, public confirmation command, schema, migration or execution permission changed. No live requests, real worker, shared database, full build, release integration, push or deployment ran.
