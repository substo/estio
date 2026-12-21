# Recover a running Ask AI task

## What the owner sees

Keep the original conversation open in Home or Chats. If the Mac disconnects, wait for a fresh update. Do not send the instruction again. Once the Mac reconnects, it can monitor the same acknowledged T3 run. This applies to Ask only and tasks. A stale question is hidden until the service receives a current observation.

If DearBuild cannot confirm delivery, check the original conversation before starting more work. For a native permission request, review the actual command in T3 Code. A stopped relay does not cancel the provider run.

## When recovery is possible

The relay must have the exact T3 response that reports a started run. It stores a private encrypted record in the existing scoped Ask AI directory. This happens after the local turn receipt and before the first wait. The record contains the assignment, original checkout identity, accepted thread and run, expected count, prior child identifiers, deadline and attempted answer digests. It omits the prompt, answer values and raw provider messages.

| Interruption | Next relay action |
| --- | --- |
| Before the local checkpoint, including a lost send response | No automatic send. The owner checks the original conversation if delivery is uncertain. |
| During a wait or heartbeat | Request the read-only resume check. Resume monitoring only after the current claim and local evidence agree. |
| After attempting a question response | Withhold that question from another automatic response. The owner may need to check T3. |
| After recording the result locally | Retry only the matching result acknowledgement. Never start a second run. |
| After expiry, revocation or a changed binding | Withhold recovery. Missing credentials or unreadable files require operator review. |

The server checks the claim, project policy, released thread, current owner and product. The last update must be less than 15 minutes old. The check neither updates the heartbeat nor collects an answer. The original observation deadline also applies. Ask only has 12 minutes and a task step has 90 minutes from the original acknowledgement. A restart cannot extend either deadline.

The Mac checks the original project, checkout directories, Git metadata, branch, allowed model, turn receipt and conversation record. An edit may be in progress. Only implementation may advance the commit. The relay rechecks the clean checkout and final result before reporting completion. Delegated work keeps its original child list. Owner pauses, prior approvals and authorization checks still apply to the next step.

## Operator checks

1. Deploy the web handler with the read-only `resume` action before updating the relay. Keep the existing private directory, key and dedicated checkout. Preserve the previous launcher. Follow the [relay update procedure](../2026-12-20-dearbuild/owner-dashboard-chat.md).
2. Drain the queue and verify that no run or result is outstanding. Do this before switching versions, rotating keys, moving storage or restoring data. Keep the relay stopped during database restore. Reconcile any uncertain turn and preserve its evidence.
3. Use a Node runtime that supports `node:sqlite`. The rehearsal used Node 26.6.0. SQLite holds one operating system lock in the profile during a poll. It stores no application data. Do not remove the lock file during an active run. A process exit releases the lock.
4. Verify the approved bundle, project and models. Start only one relay per private profile. Check live behavior with a separately approved task. Do not infer T3 access or an installed upgrade from the offline checks.

## Reproduction

The [phone recovery journey](../../app/%28main%29/dearbuild/owner-task-recovery.browser.test.ts) uses Chrome at 390 px, the private handlers, a temporary Git repository and disposable PostgreSQL. Sign-in, T3 and deployment are simulated. The [process fixture](../../scripts/build/chat-interruption.test.fixture.ts) runs the relay in a separate Node process. It terminates that process at the first wait after the edit. The original code left the task in progress and the replacement poll found nothing.

The replacement reads the accepted run. The test checks one thread and no extra send, then a failed verification, fresh approval, correction, simulated release and rollback. The [Mac tests](../../scripts/build/chat-active.test.ts) cover concurrent polling, wrong project or key, expiry, altered receipts and overlapping checkpoints. The [handler tests](../../lib/build/owner-chat.db.test.ts) include Ask only, a lost heartbeat, a lost finish response, stale updates and revocation. The [bridge tests](../../scripts/build/chat-task-bridge.test.ts) verify an interrupted answer and a delegated step.

At `eca0f9f8f`, the combined run passed all 85 checks with zero skips. The existing Prisma SetNull warning remains. The CommonJS relay bundle loaded with a disposable home directory and rejected an invalid mode before any connection. The test did not replace or restart the installed relay.

```bash
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-recovery,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry}.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-active,chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

The dashboard follow-up passed 23 overlapping checks with zero skips. After 45 seconds without an update, the task warns against another send. The warning clears on a current heartbeat. The test covered phone width and a delayed native permission status. Native prompts remain in T3 Code. Only a separate authorized live check can establish recovery with the actual Mac service.

The focused strict TypeScript check covered 183 changed source files and their imports with a private Prisma client. It excluded instrumentation.ts. No new full build ran in this rehearsal.
