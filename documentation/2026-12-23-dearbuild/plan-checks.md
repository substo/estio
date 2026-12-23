# Follow the checks from plan to verification

## Owner workflow

1. In **Review plan**, check **Planned checks** beside the proposed changes and models. Request changes if the checks miss an important outcome.
2. Approve the plan and models. Each implementation step receives the checks for that plan. The verifier receives the same checks and the complete commit range.
3. If verification fails, open **Compare with planned checks**. Use **Verify again** for a transient failure. Use **Explain and replan** for a correction. The replacement plan covers earlier edits in the same checkout and needs fresh approval.
4. Before a manual push or release request, compare **Planned checks** with **Verification** or **Fresh reviewer**. Check any omissions in the report. The assistant's report alone cannot prove the live outcome.

Autonomous tasks use the same checks. A successful first verification can proceed to an authorized automatic push. A failed verification ends automatic progress. A deployment request still needs separate approval.

## When edits cancel each other

The Mac checks the original task commit and the final commit, even after a revised plan. Two successful steps can cancel each other. When the final files match the starting files, a passing model report becomes a failed check. Work keeps the commits and reports the failure. Automatic push stops.

Open the task in **Chats**. Choose **Explain and replan**. Describe the missing change. Review the revised steps and models before further edits. The task keeps the same conversation, checkout and original base. The new plan needs a fresh approval. Automatic push stays off. Repeating the checks on those same commits cannot restore the change.

The [Mac check](../../scripts/build/chat-task-bridge.ts) verifies the exact head, ancestry and both Git tree IDs. File content and tracked modes count. A change to the commit message alone cannot pass. A difference alone cannot establish that the feature works. The normal verification, model, approval and release checks still apply.

The relay repeats the comparison before requesting any push or deployment prompt. This also covers earlier passing receipts on the new relay. Missing commits or invalid ancestry stop the handoff. The check cannot withdraw a prompt already delivered. An earlier relay lacks this check. Replace only an idle relay following the [rollout procedure](../2026-12-21-dearbuild/relay-rollout.md).

### Complete task comparison checks · 23 December 2026

Before the fix, the [phone test](../../app/%28main%29/dearbuild/owner-task-net-change.browser.test.ts) recorded four answered turns and a fifth queued push. Two commits restored the original tracked files. The simulated model reported a pass. With the fix, the four answered turns remained, verification failed and no push entered the queue. The owner revised the plan in the original conversation with automatic push disabled.

The [relay cases](../../scripts/build/chat-task-bridge.test.ts) also covered a real change, a missing commit, invalid ancestry, a different head and a stale approval. Both Mac permission modes withheld the publication prompt. Tests used local Git repositories, simulated T3 and remote responses, offline Chrome and disposable PostgreSQL.

The isolated combination of tree `590129feb6a26a66075bd8857d1b0af44e7ad701` and shortcut `a2b2652f4` passed 99 tests in 30 files with zero skips. Focused strict TypeScript passed for 181 inputs and imports. The relay bundle passed the Node syntax check. No live relay update or deployment ran.

Run the same selection from a checkout containing both changes.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  scripts/build/{chat-task-bridge,chat-preflight,chat-result,chat-active,chat-delegation,chat-inquiry}.test.ts \
  lib/build/{chat-task-checks,owner-chat.db}.test.ts \
  'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-dashboard,owner-chat-tasks,owner-task-relay,owner-task-net-change,owner-task-recovery,owner-task-recheck,owner-task-autonomous,owner-task-finish-local,owner-task-invalid-edit,owner-task-invalid-verification,owner-task-verify-setup,owner-task-branch-check,owner-task-branch-mismatch,owner-task-branch-outage,owner-task-lost-reply,owner-task-late-result,owner-task-late-read,owner-task-publication,owner-task-queued-publication,owner-task-failed-handoff}.browser.test.ts
```

## Recover an unreadable edit report

If a direct edit finishes without a usable report, DearBuild stops the task. It shows the local commit or states that the commit did not change. Choose **Request a new plan** on Home or in Chats. The planner must inspect the full local change and propose the remaining steps. Check the revised plan and models before approving. Verification covers the full change from the original base. Review earlier edits before a separate push or release request.

The Mac must observe completion on the expected T3 run. It checks the thread, model settings, task checkout, clean tree and original commit. A changed commit must descend from the previous commit and pass the same nonempty diff and whitespace checks as a successful edit. The relay discards unusable text. It also holds reports that claim success without a commit or failure with a new commit. The server accepts a changed commit on a failed step only with the exact report for those two revisions.

An unconfirmed delivery stays blocked. This recovery does not cover delegated edits, invalid Git evidence or dirty working trees. A valid failure report on an unchanged commit keeps its original details. Install the web handler before upgrading the relay. The old handler rejects failed edits with a changed commit. No migration or additional grant is required.

### Edit recovery checks on 23 December

The [phone test](../../app/%28main%29/dearbuild/owner-task-invalid-edit.browser.test.ts) reproduced a completed edit that the old relay rejected. The corrected relay reported one held commit. The handler rejected altered receipts, a premature check and a push. Replaying the exact receipt recorded no additional work. The owner used the keyboard to request a new plan in Chats and clicked to approve it. The verifier checked the original base through the correction. Push review listed the earlier commit. The rejected text stayed out of the stored results, browser and subsequent prompts.

The temporary combined run used tree `5bda3c780c09086a8023b755b2e5cb5ee734a68c` with the separate Home shortcut from `a2b2652f4`. All 129 tests in 33 files passed with zero skips. Strict TypeScript passed for 170 inputs and imports. The run used offline Chrome, simulated sign-in and T3, local Git fixtures and disposable PostgreSQL. Prisma retained its existing SetNull warning. The running Mac relay and live web service stayed unchanged.

Run the same selection in a checkout with both changes.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-task-invalid-edit,owner-change-history,owner-chat,owner-dashboard,owner-chat-tasks,owner-task-relay,owner-task-model-setup,owner-task-recovery,owner-task-recheck,owner-task-verify-setup,owner-task-expiry,owner-task-lost-reply,owner-task-autonomous,owner-task-stop-verify,owner-task-late-result,owner-task-replan-models,owner-task-publication,owner-task-queued-publication,owner-task-availability,owner-task-invalid-plan,owner-task-invalid-verification,owner-task-stop-edit,owner-task-access,owner-task-failed-handoff}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry,release-evidence,chat-task-checks}.test.ts scripts/build/{chat-preflight,chat-task-bridge,t3-mcp}.test.ts
```

## Recover an unsent verification

If the Mac stops during verification setup, open the task on Home or in Chats. Compare the planned checks with the recorded edit. Choose **Run planned checks** to use the original commit range, model and reviewer requirement. The owner can still request a new plan if the edit needs changes.

The server checks whether it released the prompt. A reservation alone cannot start T3. The server can retire an expired, unclaimed request under a row lock. A blocked request must have no T3 thread, run, recorded access, answer or report. A lost reply after prompt release stays uncertain. The recovery action cannot repeat an edit, push or deployment.

The server keeps the blocked request in the conversation. It checks each preceding plan, edit and verification against the same task before queueing work and again before releasing the prompt. Each delivered step still needs its own run and matching report. Recovery turns off automatic push. Work shows the latest completed check. The approval history counts only completed failures.

This change reuses the existing verification request and needs no schema or relay change. An older handler rejects the request after a blocked verification. Use a compatible handler through any later push and release review.

### Offline verification on 23 December

The [phone test](../../app/%28main%29/dearbuild/owner-task-verify-setup.browser.test.ts) lost the model setup reply after the edit. The original dashboard offered no action to run the checks alone. The local candidate kept one T3 fixture thread and one edit. Keyboard activation sent the approved checks once. The server rejected a changed model, a changed commit, a premature push and a stale request after uncertain delivery. Replaying the same request kept one new verification. Work showed the result. The phone stopped at push review.

Tree `739c1fa52bf5141781541bfbe8d0accc55fa9bae` passed 118 checks in 27 files with zero skips. Strict TypeScript passed for 168 inputs and imports. The run used offline Chrome, disposable PostgreSQL, five private Prisma clients, temporary repositories and simulated authentication, T3 and release evidence. The existing Prisma SetNull warning remains. The separate Home shortcut passed a patch application check against this tree. It was outside this test run.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-dashboard,owner-chat-tasks,owner-task-relay,owner-task-model-setup,owner-task-recovery,owner-task-recheck,owner-task-verify-setup,owner-task-expiry,owner-task-lost-reply,owner-task-autonomous,owner-task-stop-verify,owner-task-late-result,owner-task-replan-models,owner-task-publication,owner-task-queued-publication,owner-task-availability}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry,release-evidence,chat-task-checks}.test.ts scripts/build/{chat-preflight,chat-task-bridge,t3-mcp}.test.ts
```

## Repeat verification without an edit

1. Open the failed verification on Home or in Chats. Compare the report with the checks in the plan.
2. Choose **Verify again** if the checks need another run on the same commit. This starts one new model turn. It gives no permission to edit files, commit or push.
3. Check the latest report. Open **Earlier failed checks on this commit** before approving a push. If a failure needs a code change, use **Explain and replan**.
4. Approve a push and any later deployment separately. Work shows the latest completed verification for that edit.

The button requires an answered, unsuccessful verification with an approved model plan and no unanswered question. It stays unavailable for an interrupted or uncertain turn, stale guidance, a missing reviewer or an incomplete plan history. Each attempt uses the same commit range, scope, model, reasoning level and planned checks. An independent verification requires a new reviewer and fresh delegation evidence.

The server checks the current plan and each receipt before queuing a repeat and again before sending its prompt. Each turn must belong to the same owner, account, edition, feature revision, access level and T3 thread. Each completed turn needs a distinct run. The server counts the remaining turns, including space for a push and a deployment request.

The first repeat switches the task to manual review and removes automatic push permission. Earlier failures stay in the chat and appear in both approval summaries. A later plan, missing turn, change of reviewer or new edit breaks the sequence. A check on another commit cannot change this edit's status.

This local candidate adds a request field for the owner action. It needs no new stored field or migration. An older handler rejects the new command. An older dashboard cannot validate a handoff after repeated verification. Refresh the dashboard after an upgrade. Keep the compatible handler for tasks with repeated checks until the handoff is complete.

### Verification on 23 December

The first phone run found that Work still reported the first failed check after a successful repeat. The corrected reader follows consecutive checks for the same edit. Tests cover gaps, different commits, automatic attempts, a changed model and an intervening plan.

The final isolated tree `bed991f897901791c709177b4fe239ae05f8afe6` included the separate Home shortcut. All 52 checks in 17 files passed with zero skips. Strict TypeScript passed on 116 changed inputs and imports. The existing Prisma SetNull warning remains.

Chrome checked the action at 390 and 1440 pixels. The phone journey started with automatic push enabled. A malformed report stopped the task. The handler rejected a changed model, a different commit, a missing retry instruction and a premature push. Replaying the same request kept one new verification turn. The owner saw both attempts and approved the simulated push and deployment separately. Work showed the successful check after rollback.

The tests used disposable PostgreSQL, local Git fixtures and simulated sign-in, T3, GitHub and release evidence. No live task or release ran. To repeat the focused tests on the combined source, run the following command.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-task-recheck,owner-task-recovery,owner-task-invalid-verification,owner-task-relay,owner-task-stop-verify,owner-task-late-result,owner-task-autonomous,owner-chat-tasks,owner-task-lost-reply,owner-task-branch-check,owner-task-queued-publication,owner-task-failed-handoff}.browser.test.ts lib/build/{owner-chat.db,chat-task-checks,release-evidence}.test.ts scripts/build/{chat-task-bridge,chat-preflight}.test.ts
```

## Unreadable verification report

The previous relay raised `Unverified DearBuild task` when a completed verifier returned plain text. The owner could lose the correction action even when T3 confirmed completion and the commit stayed unchanged.

The local candidate records an unsuccessful check only after confirming the run, thread, model selection, checkout and unchanged expected commit. It discards the malformed report. It never uses a claim of success in prose as evidence. A valid negative report still shows the verifier's explanation.

Open **Compare with planned checks**. Use **Verify again** to request a fresh check when available. Use **Explain and replan** to describe missing checks or changes. The replacement plan keeps the local work and requires new approval. Automatic push stays off.

Missing completion evidence, an unexpected commit and a dirty checkout still stop the handoff. Unreadable edit, push and deployment results have no new retry path. This change cannot repair an earlier uncertain turn.

The regression failed before the relay change. After the change, 29 checks in 11 files passed with zero skips. Strict TypeScript passed on 115 changed inputs and imports. The isolated archive combined the local candidate and the separate Home shortcut in tree `5002c3a092e5484fb9b7b12d65b84aace332234d`. The Prisma SetNull warning remains.

Offline Chrome at 390 pixels used temporary Git repositories, disposable PostgreSQL, the real relay and handlers, and simulated T3 and sign-in. A task with automatic push enabled stopped on its third turn. The owner checked the original plan and requested a correction. The fourth turn waited for fresh approval on the same thread and commit. The rejected text stayed out of the database, page and outgoing prompts.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-task-invalid-verification,owner-task-recovery,owner-task-invalid-plan,owner-task-autonomous,owner-task-stop-verify,owner-task-late-result,owner-task-relay}.browser.test.ts lib/build/{owner-chat.db,chat-task-checks}.test.ts scripts/build/{chat-task-bridge,chat-preflight}.test.ts
```

## What goes to T3

The previous edit prompt included the step title in the instructions. The verifier received a base and head but relied on conversation history for the planned checks. With the new handler, the planner puts concrete acceptance conditions in the existing checks field. The handler quotes the step title and checks as data. It withholds other step titles and previous model conclusions from the new check block. The conversation itself stays in the same T3 thread.

The handler reads the preceding plan and up to six edits under the same owner, project, thread, account, policy, edition and product revision. It checks the remote thread, access, saved answers, models, step order, comparison base, guidance version and last commit before releasing a prompt. An unavailable or incompatible record stops the request. The handler does not try an older plan. The model still receives the current product guidance separately.

For tasks with a model plan, the server also checks the plan with the implementation and verification records before queuing and releasing a push or deployment request. Earlier records keep their original wording. A historical report cannot establish that its verifier saw the planned checks. This change needs no new database column, credential, relay permission or model call.

## Local checks

The [sequence tests](../../lib/build/chat-task-checks.test.ts) exercise a two-step plan, a delegated step, a fresh plan in an existing chat and mismatched records. The [phone journey](../../app/%28main%29/dearbuild/owner-chat-tasks.browser.test.ts) checks the released prompts, a misleading step title, a different T3 thread and a changed plan record. The [relay fixture](../../app/%28main%29/dearbuild/owner-task-relay.test.fixture.ts) compares a failed check to its original plan and the corrected result to the replacement plan.

The original prompt builder at `699130cba` omitted the planned checks from both tested phases. The edit instructions also reproduced a second owner delimiter and an evidence tag from a synthetic step title. The corrected builder supplied the checks to both phases. Neither emitted the extra delimiter or tag.

### Combined rehearsal on 23 December

The initial archive combined `699130cba` and the verified Home shortcut at `a2b2652f4`. Its Git tree was `e0d0b21890b32130b6d5258163767393339aa368`. All 2,151 tests across 281 files passed with no skips or cancellations. This run took 25 minutes and 56 seconds and preceded the changes to the task prompts.

The next archive added the seven source and test files in this change. Its Git tree was `1c9f9152655f5d100515f181ebb7ee3b9926f38a`. All 88 focused tests across 32 files passed with no skips or cancellations. Strict TypeScript passed for the 114 changed TypeScript inputs since `65b51f712` and their imports. The test counts overlap. Neither run establishes repository-wide type correctness. The existing Prisma `SetNull` warning remains.

The tests used disposable PostgreSQL, five private Prisma clients, offline Chrome, temporary Git repositories and simulated authentication, T3 and release evidence. No live chat, production record or service changed.

The [isolated production build](../../scripts/test-dearbuild-built.py) used the second tree. It generated all 103 static pages. The compiled listener passed the planner heartbeat and private access test with zero skips. Next.js skipped type validation as configured. The existing protobuf dynamic dependency warning and Browserslist age notice remain. The build used synthetic configuration and the runner removed the archive.

Run the focused checks from a checkout containing both changes. The local rehearsal used a temporary copy of the combined runner with the chosen Git tree in place of HEAD. The separate type check used the generated current Prisma client and a temporary project extending `tsconfig.json`. It set `strict` and `noEmit` to true and `incremental` to false.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-chat-tasks,owner-task-relay,owner-task-autonomous,owner-task-recovery,owner-task-lost-reply,owner-task-model-setup,owner-task-access,owner-task-availability,owner-task-branch-check,owner-task-branch-mismatch,owner-task-branch-outage,owner-task-expiry,owner-task-failed-handoff,owner-task-interrupt,owner-task-invalid-plan,owner-task-late-result,owner-task-late-stop,owner-task-publication,owner-task-queued-publication,owner-task-stop-access,owner-task-stop-edit,owner-task-stop-verify,owner-task-swapped-stop,owner-task-filing,owner-task-duplicate,owner-chat-plan,owner-chat}.browser.test.ts \
  lib/build/{owner-chat.db,chat-task-checks,release-evidence}.test.ts scripts/build/{chat-task-bridge,chat-preflight}.test.ts
```
