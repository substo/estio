# Recover a running Ask AI task

## What the owner sees

### Lost reservation before delivery

The server can reserve a request for the Mac even if the poll reply never arrives. In that case the Mac has no ticket to cancel. The original implementation left the request in **Sending**. After 15 minutes the owner saw an uncertain result.

The local candidate uses the existing two-minute deadline from request creation. On the next successful poll, the server stops expired reservations that have no prompt binding. It keeps the original claim. It skips locked rows and checks up to 16 reservations per poll. A late release attempt cannot use a stopped claim.

Open the original chat. For an unsent edit, select **Request a new plan**. Review the revised plan before approving edits. For an unsent question, ask again from Home. If the server already released the prompt, delivery can remain uncertain even without a run ID. Follow the connection loss instructions below. The relay never repeats a prompt automatically.

The web change requires no migration. The separate Mac change adds a UTC time and operation to the existing stop message for `--run` and `--once`. HTTP failures include the response code. The log omits private paths, credentials, response bodies and provider error text. A failure during submission does not establish whether T3 received the request.

The [phone test](../../app/%28main%29/dearbuild/owner-task-lost-claim.browser.test.ts) discards the poll response after commit. It verifies the deadline, concurrent lock, late rejection, fresh approval and unchanged checkout before approval. The [handler test](../../lib/build/owner-chat.db.test.ts) protects released questions before the first heartbeat and after expiry. The [Mac test](../../scripts/build/t3-mcp.test.ts) injects private values into simulated errors and checks the entire log line.

Before the fix, the new phone test observed `sending` after expiry. After the fix, all 43 tests passed across 11 files with zero skips. Strict TypeScript passed for the eight changed TypeScript files and their imports. All five private Prisma clients generated with the existing `SetNull` warning. The checks used disposable PostgreSQL, offline Chrome, temporary repositories and simulated authentication and T3. No live request tested this recovery.

### Model setup before delivery · local candidate

When a model change fails before an edit or verification reaches T3, the chat can offer **Request a new plan**. It checks the remaining work from the last completed run. Select **Add instructions** to change the request first. Check the revised plan and its models. Edits require fresh approval. Automatic push stays off.

An earlier task with uncertain delivery remains uncertain. This change cannot prove what happened after the server released a prompt. It does not give that task a retry button.

### Connection loss

Keep the original conversation open in Home or Chats. If the Mac disconnects, wait for a fresh update. Do not send the instruction again. Once the Mac reconnects, it can monitor the same acknowledged T3 run. This applies to Ask only and tasks. A stale question is hidden until the service receives a current observation.

If DearBuild cannot confirm delivery, select **Check for answer** for an ordinary question or **Refresh task** for a task. Both actions read the original conversation. Neither repeats the prompt. If the result is still missing, check the named conversation in T3 before starting more work. For a native permission request, review the actual command in T3 Code. A stopped relay does not cancel the provider run.

## When recovery is possible

For follow-up tasks the Mac checks the previous run and requests the approved model route with `check-model`. The server validates the current claim, owner, Product, last answered thread and run, original permissions and reservation age. The check returns only the route. It cannot deliver a prompt, renew the claim or start work.

Before changing the model, the Mac records the settings' previous and requested model IDs beside the completed run in the private conversation receipt. An interrupted write can leave either selection active. The next inspection pins the observed selection, checks the completed run against its original model and checks the branch, checkout and permissions. A different run or unrelated model stops the handoff. The next completed run replaces the temporary settings record.

The Mac verifies the selected model and reasoning level before prompt release and checks them again after release. The server independently rechecks authorization at release. A failed setup that reaches the server's stop handler before release leaves an unsent record. A lost stop response can still leave the task uncertain. The relay never sends a stopped turn automatically.

The relay must have the exact T3 response that reports a started run. It stores a private encrypted record in the existing scoped Ask AI directory. The record contains the assignment, original checkout identity, accepted thread and run, expected count, prior child identifiers, deadline and attempted answer digests. It omits the prompt, answer values and raw provider messages.

| Interruption | Next relay action |
| --- | --- |
| Before the local checkpoint, including a lost send response | No automatic send. The owner checks the original conversation if delivery is uncertain. |
| After the encrypted start and before the first wait, with the local recovery change below | Recheck the authorized run. Complete only its matching turn receipt. Continue monitoring the existing run. |
| During a wait or heartbeat | Request the read-only resume check. Resume monitoring only after the current claim and local evidence agree. |
| During a final result read | Keep the acknowledged run. Recheck the assignment and read the complete result again. Never repeat the original prompt or command. |
| After attempting a question response | Withhold that question from another automatic response. The owner may need to check T3. |
| After recording the result locally | Retry only the matching result acknowledgement. Never start a second run. |
| After 15 minutes without a heartbeat | Keep monitoring off. Check whether a direct task finished. Pause any recovered plan, edit or verification. |
| After revocation or a changed binding | Withhold recovery. Missing credentials or unreadable files require operator review. |

To resume monitoring, the server checks the claim, project policy, released thread, current owner and product. The last update must be less than 15 minutes old. The check neither updates the heartbeat nor collects an answer. The original observation deadline also applies. Ask only has 12 minutes and a task step has 90 minutes from the original acknowledgement. A restart cannot extend either deadline.

The Mac checks the original project, checkout directories, Git metadata, branch, allowed model, turn receipt and conversation record. An edit may be in progress. Only implementation may advance the commit. The relay rechecks the clean checkout and final result before reporting completion. Delegated work keeps its original child list. Owner pauses, prior approvals and authorization checks still apply to the next step.

### Interrupted turn receipt

The previous relay at `f03200c52` wrote the turn receipt before the encrypted start. A process exit between these writes can leave an accepted task without a monitor. This version cannot reconstruct that run from its turn file alone.

The [deployed relay](../2026-12-23-dearbuild/architecture-release.md) at `2da871a37` records the authenticated start first. The temporary `recordingStart` field identifies the interval before the relay finishes the turn receipt. A restart requires current server permission and the original checkout and conversation. The relay accepts only the precise pre-send reservation or the exact started receipt. It writes the receipt when necessary, clears the temporary field and monitors the original run. A second interruption keeps the same run and deadline. This mechanism cannot repair a missing file or an older uncertain send.

Keep the current relay installed until its active and pending result files clear. Use the same rule before rollback. Earlier versions reject the temporary field. Never remove a checkpoint to make a preflight pass.

The [phone recovery test](../../app/%28main%29/dearbuild/owner-task-recovery.browser.test.ts) terminates an isolated relay process immediately before the implementation receipt rename and immediately after the verification receipt rename. The old implementation failed the first restart. The corrected relay resumed both runs without repeating a prompt. The owner reviewed the failed check and approved the revised plan. The [checkpoint tests](../../scripts/build/chat-active.test.ts) reject substituted IDs, unexpected fields and revoked permission.

The broader run at `1fa277ccf` passed 101 tests across 20 files with zero skips. Strict TypeScript passed for these files, the relay entry point and their imports. The relay bundle passed a syntax check and rejected a missing preflight build ID. Only `chat-active.ts` and `owner-chat-bridge.ts` changed in the 29 project inputs since the Mac installation. Tests used local PostgreSQL, Chrome, temporary Git repositories and simulated T3. The existing Prisma SetNull warning remains. No permission, schema or protocol change is required.

## Read a completed run after a disconnect

The local candidate covers a disconnect after T3 acknowledges a run but before the Mac saves its result. Return to the original chat. Select **Refresh task** after the Mac reconnects. A recovered result stays paused even when the owner previously selected automatic push.

After 15 minutes without a heartbeat, the server can permit a single check for a completed plan, edit or verification. The turn must be under 90 minutes old. The original Mac deadline also applies. The server checks the current owner, Product, policy, claim, thread and any recorded run ID. Before the first heartbeat the server can lack a run ID. The Mac requires the same thread and run in its private active record and the original local send receipt.

The Mac records this restriction before it reads T3. It survives another restart and a server clock correction. A failed transport read requires a fresh authorization check. A successful wait must confirm completion of the exact run. The usual model, checkout and result checks still apply. The relay saves the result with `receiptOnly`. It never renews the expired heartbeat, supplies an answer or starts follow-up work.

Ask only, delegated steps, pending questions and interrupt requests cannot use this check. Push and deployment have separate evidence requirements. If the run still needs input or its status is uncertain, check the original conversation before starting more work. This check cannot cancel a running model or recover a missing send receipt.

### Reproduce the missed read

Run the following command on the committed candidate with the local browser and PostgreSQL test dependencies. Each phone case requires a separate Node process and a fresh database client.

```sh
python3 -B scripts/local-heavy-work.py run typecheck python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/owner-task-late-read.browser.test.ts' \
  'app/(main)/dearbuild/owner-task-late-waiting.browser.test.ts' \
  'app/(main)/dearbuild/owner-task-late-revoked.browser.test.ts'
```

The [phone fixture](../../app/%28main%29/dearbuild/owner-task-relay.test.fixture.ts) terminates a disposable relay process after T3 acknowledges verification. It moves the last heartbeat back 16 minutes. The previous reader returned `DearBuild run no longer authorized`. The updated reader survives a second transport failure and a clock correction. The phone shows the original verification paused. The database contains only the plan, edit and verification.

A waiting result produced no answer or heartbeat. Revoking the owner prevented any T3 read. Checks rejected a wrong claim, thread, recorded run and a turn older than 90 minutes. The first combined run shared a database client between cases. Each phone test now runs in its own process.

A temporary combination with the unpublished Home shortcut `a2b2652f4` passed 64 checks with zero skips. Strict TypeScript passed for 139 changed files and their imports. Tests used offline Chrome, disposable PostgreSQL, simulated sign-in and a T3 fixture. The existing Prisma `SetNull` warning remains. No running service changed.

## Completed results after Mac sleep

The local candidate can recover a completed result that the Mac saved before losing contact. Return to the same conversation and use **Refresh task** or **Check for answer**. A recovered plan, edit or verification stays paused. Review the result before continuing. This procedure cannot recover a missing result from an earlier uncertain send.

The earlier relay deleted the encrypted result after 15 minutes. The updated relay keeps the same file format. At that deadline it sends only the turn ID, claim, T3 thread and run to the authenticated `check-finish` handler. It sends no prompt or answer with that check.

* If the server still sees a current heartbeat, the Mac waits. A lost or invalid response also leaves the encrypted result intact.
* If the server denies the claim, the Mac removes the expired result without sending its contents. A stopped turn cannot resume.
* If the server confirms the binding and current access, the Mac submits the saved result with `receiptOnly`. The server validates the result again. This flag prevents automatic follow-up even if the server clock changes. An identical acknowledgement after a lost reply leaves the original record unchanged.

This path never contacts T3. It cannot restore a file that a previous relay already deleted. Keep the existing private directory, project and key. Follow the [upgrade order](relay-rollout.md#completed-result-compatibility).

### Verification

The [Mac test](../../scripts/build/chat-active.test.ts) reproduced loss at exactly 15 minutes on the earlier reader. The [phone test](../../app/%28main%29/dearbuild/owner-task-late-result.browser.test.ts) blocked both verification uploads, aged the saved result and server heartbeat by 16 minutes, then restarted polling. It simulated a clock correction after authorization and lost the first acknowledgement. A second check confirmed the same paused result. The database held three turns. No additional model call or push occurred.

The focused suite passed 41 checks across 13 files with zero skips. Strict targeted TypeScript passed. The tests used offline Chrome, disposable PostgreSQL, simulated sign-in and a T3 fixture. The Prisma clients retained the existing `SetNull` warning. This test did not change the running relay.

## When the answer is long or arrives late

The [reader](../../scripts/build/chat-result.ts) takes the latest local assistant answer or plan for the acknowledged run. It checks the item, position, update time, thread and run on every additional page. The next offset must match the text already read. It accepts at most four reads and 32,000 UTF-16 code units. An incomplete or changed page cannot substitute an earlier progress message.

Only an authenticated relay `finish` can use up to 256 KiB for the JSON body. Multilingual answers and JSON escaping can exceed the old 64 KiB limit. Other requests keep the 64 KiB limit. Upgrade the web handler first.

The server checks the heartbeat deadline when it writes the result. A new worker poll cannot extend an old claim. A valid late result can resolve delivery, but the server pauses any plan, edit or verification before it can queue more work. This also stops automatic push after a late verification. A branch push or release request may already have reached its destination. Check the original result and release evidence before acting.

For a successful paused plan, open **Chats** and select **Request changes**. Describe what to recheck. Select **Revise plan**. The revision retains the conversation and original comparison commit. It requires review and clears automatic push. The original task permission cannot start the next edit.

## Branch check after a push

The local candidate checks GitHub after T3 reports a successful push. If Git times out or exits with status 128 and returns no output, the Mac keeps the existing run. Its private record counts the failed reads. The relay can check the same branch twice more on subsequent polls. Each poll requires the original authorization, run, model, checkout and commit. The deadline stays fixed. No poll repeats the push.

Only one exact ref and commit can confirm the result. A missing ref, unexpected output or different commit ends recovery immediately. Three unavailable reads also leave the result uncertain. Check the original branch and commit before taking any action. An uncertain push cannot authorize a deployment. Both checks before a deployment request still stop on the first failure.

Keep the updated relay installed until each pending check finishes. An older Mac reader rejects an active record with the new failure count. Preserve the private files during recovery.

The earlier relay marked the first failed read uncertain. The phone tests use disposable PostgreSQL, offline Chrome and simulated T3 and GitHub replies. Each scenario loses a completed result read first. The next polls recover the same commit, reject a different commit or exhaust the retry limit. All three send one simulated push instruction. None requests deployment.

The broader run passed 47 checks across 20 files with zero skips. Strict TypeScript passed for nine changed files and their imports. The relay bundle passed a syntax check. The existing Prisma SetNull warning remains. No live push or relay installation tested this recovery change.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'owner-task-branch-{check,mismatch,outage}.browser.test.ts scripts/build/chat-task-bridge.test.ts
```

## Operator checks

1. Deploy the web handler with the read-only `resume` action before updating the relay. Keep the existing private directory, key and dedicated checkout. Preserve the previous launcher. Follow the [relay upgrade checks](relay-rollout.md).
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

## Interrupted reads and expired tasks · 22 December 2026

The [handler test](../../lib/build/owner-chat.db.test.ts) dropped a heartbeat, a later answer page, a project check and the final acknowledgement. One prompt produced one complete multilingual answer. The [autonomous test](../../app/%28main%29/dearbuild/owner-task-autonomous.browser.test.ts) recovered a lost result read after a simulated push without repeating it.

Before the fix, a 16-minute-old claim accepted a heartbeat. An independent late plan also queued an automatic edit. The [phone expiry test](../../app/%28main%29/dearbuild/owner-task-expiry.browser.test.ts) verifies one paused result, no edit and a reviewed revision in the same conversation. The [chat test](../../app/%28main%29/dearbuild/owner-chat.browser.test.ts) checks the original answer from Home and Chats and preserves a separate draft.

```bash
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-task-expiry,owner-chat-plan,owner-change-history,owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-recovery,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/{owner-lookup.db,library-check.db,owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry}.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-result,chat-preflight,chat-active,chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

The focused run on `77d873d85` passed 107 tests with zero skips. Strict TypeScript passed for 193 changed files and their imports, excluding instrumentation.ts. The first chat test used a navigation button absent from that isolated fixture. The corrected test uses the Chats tab and opens the original conversation. The integrated phone test still uses **Continue in Chats**. No live task ran.
