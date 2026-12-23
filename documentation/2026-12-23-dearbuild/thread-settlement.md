# Settle T3 threads after task closure

## For the owner

Leave an open task in T3 until you finish it in DearBuild. Settling in T3 changes how T3 organizes the conversation. DearBuild still reads the saved task, approvals and release history. The relay checks that a thread is open before continuing. If the next step stops before delivery, look for **Reopen in T3** in DearBuild. Older tasks can still require **Unsettle** in T3. Check delivery before retrying an interrupted action.

The updated Mac relay handles new coding tasks. It uses the original thread for planning, implementation, checks and handoff. The next idle poll can settle the thread after any of these events.

- You decline a plan, close a failed request or choose **Finish locally**.
- You confirm [Finish after push](../2026-12-21-dearbuild/release-follow-up.md#finish-after-push) for a successful branch push.
- You cancel an unsent step after an earlier completed step, or T3 confirms a stop.
- A successful release request has independent publication evidence for its commit.

An approved plan, implemented change, passing check, pushed branch or release request alone leaves the task open. An Ask only conversation stays available for replies. A task that never acquired a T3 destination has no linked thread to settle.

Open **Chats** to see a task after closure. Choose **Settle in T3** for an earlier closed task. Check the last result with **Check status**. If the Mac could not verify settlement, check which thread is still open. Choose **Check and settle in T3** to request another check. Already settled threads require no write. Settling never archives the chat, removes a checkout, deletes a branch or approves work.

The separate Mac checkout cleanup can use T3 settlement as one eligibility check. It requires its own enrollment and verifies integration into the pushed release. This relay does not enroll a checkout for removal. A local-only commit still needs protection.

## Find closed tasks in Chats

The [web release](architecture-release.md#closed-tasks-and-chart-access) adds **Chats → T3 follow-up**. The filter uses the selected edition. Choose **All editions** to include both. Choose **Older closed tasks** for the next 50 results. Choose **All chats** to leave the filter.

The list uses saved DearBuild receipts. A closed task can have an open thread. A thread you settled in T3 can appear here until DearBuild confirms settlement. Opening the list never asks T3 to change a thread.

| Saved result | Next step |
| --- | --- |
| No settlement recorded | Open the older task. Choose **Settle in T3** if you want to settle it. |
| Waiting for the Mac | Open the task and choose **Check status**. |
| Pinned, snoozed, awaiting input or other work | Check the reason in the original task. Keep intentional pins. |
| Settlement unconfirmed | Check the last result before requesting another attempt. |

The filter requires the current account, membership, task policy and a recorded T3 destination. It omits ordinary chats, open work, unconfirmed releases and confirmed settlements. A saved result is a snapshot. The server checks the full task again when you open it and before any settlement request. The list returns no T3 thread IDs, run IDs or claim tokens. It grants no permissions and performs no bulk settlement.

The [local follow-up check](../2026-12-24-dearbuild/thread-follow-up.md) refreshes pending rows while the owner views the list. The released version requires a fresh read.

### Task closure from two devices

The [closure test](../../app/%28main%29/dearbuild/owner-task-close-failed.browser.test.ts) reproduced a conflict between **Verify again** and **Close failed task**. A retry locked the first turn and waited for the latest turn. Closure held the latest turn and waited for the plan. One request returned HTTP 503.

Closure now reads and locks the first turn before locking the selected turn. **Finish locally** uses the same order. The test queues both actions against the original plan in each order. The winner returns HTTP 200. The other request returns HTTP 409. A successful retry keeps the original result. A successful closure creates no new turn.

### List checks

The [desktop test](../../app/%28main%29/dearbuild/owner-chat-settlement-pages.browser.test.ts) read 52 closed tasks with identical timestamps across two pages. It verified edition filtering, revoked access, an expired claim and unchanged database rows. The [phone test](../../app/%28main%29/dearbuild/owner-task-settlement.browser.test.ts) found a pinned reviewer. A separate, explicit retry settled the child and parent once. The task left the filter and remained in Chats.

The [release test](../../app/%28main%29/dearbuild/owner-task-relay.browser.test.ts) excluded an unpublished request. The task appeared after publication and left the filter after confirmed settlement. These tests use disposable PostgreSQL, Chrome and simulated identity and T3. They change no live threads.

## Reopen a thread from DearBuild

The [web and Mac release](architecture-release.md#linked-paths-and-thread-recovery) includes this control for eligible tasks. The recovery tests used simulated T3.

If you settle a coding thread early, DearBuild keeps the task and its last result. The next step can stop before T3 receives a prompt. When the Mac confirms the same settled parent, **Home** and **Chats** offer **Reopen in T3**. Select it in DearBuild. The Mac checks the original checkout and thread. It can reopen only the parent. It leaves reviewers alone. No prompt, edit, approval, push or release follows.

DearBuild checks the visible task every six seconds for up to 130 seconds. Select **Check thread status** for an immediate check. Once the thread is open, choose the next action. For an undelivered verification, select **Run planned checks**. This checks the same commit and leaves push for a separate decision. If DearBuild cannot confirm reopening, check the exact thread in T3 before continuing.

The control requires a task enrolled in automatic settlement. Earlier tasks, ordinary questions and uncertain deliveries get no reopen permission. The Mac reports a settled parent only during the first inspection of a bound continuation. The server verifies that no prompt left for the blocked turn. It binds the request to that turn and the original owner. A new task step or loss of access invalidates the request. Each request expires after two minutes. The relay can collect the final permission once. It checks the complete family, clean checkout, branch, revision, run, access and model first. Pinned, snoozed and busy threads prevent the action.

The relay reads the state after an uncertain reply. It never repeats the write. A pending request prevents a second browser from submitting that step. The server keeps this separate receipt inside the existing first-turn auto record. A filtered restore moves that record to review. An older Mac cannot collect the request. A new Mac omits the extension when an older server responds. No schema change or new OAuth scope is required.

### Reopening checks on 23 December

The candidate `7ca67f9bc` passed 97 focused tests with no skips. Strict TypeScript, Mac bundle generation and the Node syntax check passed. The [phone journey](../../app/(main)/dearbuild/owner-task-reopen.browser.test.ts) used the real handlers, disposable PostgreSQL, offline Chrome and simulated sign-in and T3. The Mac lost the reply after reopening. The next read confirmed the open thread. The owner separately requested verification on the same commit.

A second browser could neither repeat the request nor send the blocked step while reopening was pending. [Revoking access](../../app/(main)/dearbuild/owner-task-reopen-revoked.browser.test.ts) before the final check prevented reopening. Publication by another task invalidated the offer for the release step. The tests did not operate on a live thread.

The [isolated production build](../../scripts/test-dearbuild-built.py) generated all 103 static pages. The server source graph matched the agent command. Both compiled checks passed with no skips. Anonymous requests could not reopen a thread. A relay with no matching claim could not authorize reopening. The build skipped repository-wide type validation and reported the protobuf dynamic import warning in the KMS dependency. The focused run used its own strict type check.

## Why a thread stayed open

DearBuild explains four reasons in **Chats** after task closure. The saved task result stays available in every case.

| Last Mac check | Next action |
| --- | --- |
| Pinned | Keep the pin to leave the thread open. Unpin it in T3 before requesting settlement. |
| Snoozed | Wait for the snooze to end. |
| Waiting for input | Resolve the outstanding request in T3. |
| Waiting for other work | Let that work finish. |

Choose **Check and settle in T3** after resolving the hold. The Mac checks again. It leaves an already settled thread alone.

The Mac can report a reason for a verified parent or child. Missing evidence or a changed run leaves settlement unconfirmed. The browser receives no thread identifiers. Older browsers retain the general message. The Mac sends a reason only when the server advertised support for that claim. The change needs a separate web release and Mac update.

### Local verification on 23 December

All 48 focused checks passed with zero skips. The phone journey verified the saved pin reason in PostgreSQL and the recovery message in Chats. Removing the pin alone did not retry settlement. After the owner requested another check, the relay confirmed the child before settling the parent. The desktop journey retained the existing success message. An older client received the general review state. Invalid reasons, conflicting results and stale claims failed. The tests used local Chrome, disposable PostgreSQL and simulated identity and T3. Strict focused TypeScript, relay bundling and the Node syntax check passed. No live thread changed.

## How it works

The [migration](../../prisma/migrations/20261223040000_dearbuild_thread_settlement/migration.sql) adds one nullable receipt to the first coding turn. It has no default or historical backfill. A capable relay marks new tasks at the first claim. Older tasks require an explicit owner request. A new browser requests the status separately through a version header. The private dashboard never receives a T3 ID, receipt key or checkout path.

The [server](../../lib/build/owner-chat-store.ts) checks the current administrator, membership, account version and complete turn sequence. Only a terminal task can receive a settlement claim. It locks the first row and issues one claim. A release request without publication evidence rotates to the back for at least one minute. Losing the response to a claim or report requires another owner check after two minutes. A filtered restore moves outstanding receipts to review and preserves completed receipts.

The [relay](../../scripts/build/chat-settlement.ts) checks the local task receipt against the project, checkout, task branch, model, access mode, thread, most recent run and run count. Delegated workers need a separate local receipt from the original verified completion. The relay requires a complete child inventory. It checks the children before the parent. Pinned, snoozed, archived, read-only, busy or unfamiliar threads require review. The relay checks the owner and closure again before each operation and reads T3 again afterwards. An unconfirmed write never causes an automatic retry.

The [MCP adapter](../../scripts/build/t3-mcp.ts) limits organization to settling and explicitly reopening a specific thread ID. It does not expose general thread organization. T3 accepts a thread ID without an expected run ID. A person could start new work between the last check and the write. A subsequent mismatch leaves the result unconfirmed. DearBuild requires a separate owner action to reopen a settled thread. The receipt records the last verified result. It is not a continuous mirror of T3.

## Rollout

The [accepted release](architecture-release.md) records the current web and Mac revisions. Keep the Mac inventory guard when replacing the launcher.

Apply the nullable migration with the approved web release. Verify the serving build and idle queue before switching the Mac relay. An older relay leaves the status absent for new tasks. Restore the earlier relay before rolling the web service back. Keep the column for the previous client. Do not start a live task or settle existing threads as part of installation.

## Verification

### Mac inventory check

In the installed T3 client, the project inventory reported pins, input waits, thread waits and pending background tasks. The individual read omitted all four fields on four completed parent threads. The individual read did include the pending request count. Neither view alone establishes that the thread is idle.

The Mac guard requires explicit idle signals in the complete project inventory. It checks the current run, parent and settlement against each thread read. It fetches the inventory again before each write and after the last operation. Missing signals or an intervening pin require review. The browser contract and database stay unchanged.

Twelve regression cases failed with the earlier relay. All 88 focused relay checks passed with the updated guard. A read-only rehearsal used the Mac client and two nine-page passes over 845 project threads. A local stub replaced both the web service and the organization action. The relay reported an unconfirmed result when the read still showed the thread open. No live task ran and no thread changed.

### Web and relay workflow

The [phone closure journey](../../app/%28main%29/dearbuild/owner-task-settlement.browser.test.ts) tests the two installed revisions together. It uses the actual relay poll, file receipts, private handlers, Chrome and disposable PostgreSQL. It simulates Clerk, T3 and the remote Git service. No test settles a live thread.

The earlier phone fixture failed with the Mac guard. It omitted inventory fields that were present on all 64 completed child threads and nine completed parent threads in one read-only T3 sample. The revised fixture supplies those fields only on the list, as observed. The guard still rejects incomplete evidence.

- A verified second review leaves the task open. **Finish locally** closes it. A pinned reviewer prevents settlement of both threads.
- Unpinning alone cannot trigger a retry. **Check and settle in T3** starts a fresh check. A lost child reply requires a read before the parent can settle. The phone then shows **T3 thread settled**.
- A confirmed stop can settle the exact interrupted run. A late stop or a different active run cannot. A relay restart preserves both the Git revision and uncommitted edits.

At `fd26bf5a3`, 47 closure and guard checks and 23 other phone checks passed without skips. Strict TypeScript passed for all 34 test entries. These runs include all 31 phone journeys that use the shared fixture. The original autonomous planning test still sees an incomplete inventory before the stop. Only the subsequent check sees the complete inventory.

Run all 34 test files from the checkout in zsh.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  "${(@f)$(rg -l 'phoneRelease\(' 'app/(main)/dearbuild/' -g '*.test.ts')}" \
  'app/(main)/dearbuild/owner-task-finish-local.browser.test.ts' \
  scripts/build/{chat-settlement,chat-delegation}.test.ts
```

### Earlier web checks

The staged code passed focused strict TypeScript and 190 tests across 29 files with zero skips. The phone journey verified that publication must precede settlement. The desktop and phone closure tests exercised a concurrent claim, manual settlement for an older task, a failed response and a successful receipt. A lost T3 reply required a read of the original thread. No second write ran.

The checks used disposable PostgreSQL, Chrome, local Git and simulated T3. Read-only discovery confirmed that the installed Mac connection advertises the settle action. No test changed a live thread.

Run the combined suite on the committed candidate in zsh.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/owner-task-relay.browser.test.ts' \
  lib/build/owner-chat.db.test.ts \
  scripts/build/{chat-inquiry,t3-mcp}.test.ts \
  scripts/build/chat-settlement.test.ts \
  'app/(main)/dearbuild/'{owner-task-close,owner-task-finish-local,owner-task-close-failed,owner-task-interrupt,owner-dashboard}.browser.test.ts \
  'app/(main)/dearbuild/'{owner-dashboard,owner-task-relay,owner-chat-tasks,owner-chat-journey,owner-task-autonomous,owner-task-interrupt,owner-task-lost-reply,owner-task-second-review}.browser.test.ts \
  scripts/build/{chat-inquiry,chat-task-bridge,chat-delegation,chat-active,chat-preflight,t3-mcp}.test.ts \
  'app/(main)/dearbuild/owner-library-substo.browser.test.ts' \
  lib/build/{library-check.db,release-evidence,review-guidance-http.db,review-guidance-owner.db,review-guidance-service.db,watch-research.db}.test.ts \
  scripts/build/{library-proof,projects/desktop.browser}.test.ts \
  scripts/build/chat-result.test.ts
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 node scripts/test-dearbuild-project-migration.cjs
python3 -B scripts/test-dearbuild-built.py
```
