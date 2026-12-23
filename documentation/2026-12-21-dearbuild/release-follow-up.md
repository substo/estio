# Follow a DearBuild release from a phone

## Owner controls

In Review mode, approve the plan and models first. That starts implementation and verification. **Push task branch** publishes the reviewed task commit to its branch. The separate deployment confirmation authorizes one request to the release keeper. A request alone cannot establish that the release went live.

Keep the task, **Home** or **Work** open to follow the request. DearBuild checks the current release records once per minute for up to 45 minutes for that view. It skips checks while the page is hidden. It gives explicit actions priority. Pending model work and uncertain sends have their own recovery controls. A new task, edition or release selection can start a new check window.

- The open task checks its thread, last turn and exact approved commit. Work refreshes the visible feed when it contains a pending release. Work preserves an expanded task as its status changes.
- A dropped read can recover automatically. Three consecutive temporary errors, an invalid request or an unexpected turn stop the automatic check. A 401 or 403 closes the private workspace. No automatic check can request another release.
- An observed publication shows the release revision and time. **Refresh task** checks for later changes, including rollback. Historical publication and inclusion in the current Git history describe different facts. Neither establishes that the feature works.
- Work uses the latest successful action time for pending changes. Before the fix a change implemented at 11:00 and handed off at 13:00 showed 11:00 as the request time. The receipt for a matching publication takes precedence.

## Review a branch push · local candidate

Open the task in **Chats** or return to its latest step on Home. At **Ready to push**, check the latest plan's edits, verification model and reported checks. Look for any skipped checks. Expand **Branch and commit** to compare the destination branch, full commit and starting revision. **Earlier edits in this task** lists previous work after a correction. The current plan can change its effect.

Choose **Push task branch** only to send that commit to GitHub. Deployment needs its own approval. Choose **Request changes** to revise the plan instead. An autonomous task with push permission can continue after verification without a second click.

The server checks the implementation and verification records before queueing a push. It repeats that check before giving the Mac the prompt. The records must come from consecutive completed steps in the same T3 thread with distinct runs. The edit sequence, selected models, guidance version, base and verified commit must agree. Release requests also require a matching push record.

If earlier work no longer matches, the server withholds the push. An automatic handoff keeps the completed verification. A reported pass alone cannot authorize new work. These checks do not replace the Mac's checkout and remote branch checks.

The [owner test](../../app/%28main%29/dearbuild/owner-chat-tasks.browser.test.ts) reproduced a 200 response when a stored edit referred to a different T3 thread. The corrected handler returned 409 at both checks. A changed commit during automatic verification left the completed result and no push. The [phone recovery journey](../../app/%28main%29/dearbuild/owner-task-relay.test.fixture.ts) checked both the original edit and the correction. All 44 tests passed with zero skips. Strict TypeScript passed on five changed files and imports. The run used offline Chrome, disposable PostgreSQL, simulated T3 and local Git references. No remote branch or release changed.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-chat-tasks,owner-task-recovery,owner-task-relay,owner-task-autonomous,owner-task-availability,owner-task-failed-handoff,owner-task-access,owner-task-lost-reply,owner-task-publication,owner-task-queued-publication,owner-task-model-setup,owner-task-late-result,owner-task-stop-verify}.browser.test.ts lib/build/{owner-chat.db,release-evidence}.test.ts scripts/build/chat-task-bridge.test.ts
```

## Finish after push

After a successful push, open the task on **Home** or in **Chats**. Choose **Finish after push**. Check the branch and commit. Choose **Confirm closure** to end the task. Choose **Keep open** if you might request deployment later.

Closure is final. The branch stays on GitHub. **Work** keeps the original push time and verification. A separate publication or rollback remains visible. The task leaves **Needs you**. Eligible threads follow the [T3 settlement rules](../2026-12-23-dearbuild/thread-settlement.md).

The server checks the owner, policy, account, task access, T3 runs and saved results through the successful push. A missing or uncertain push cannot qualify. Closure and deployment compete for the same turn. Only one can succeed. If the reply is lost, the browser checks the saved task. No release request, permission change or branch deletion is part of closure.

The [branch test](../../app/%28main%29/dearbuild/owner-task-finish-branch.browser.test.ts) shares the [owner journey](../../app/%28main%29/dearbuild/owner-task-finish.test.fixture.ts) with the local finish test. Each runs in a separate process with disposable PostgreSQL. At 390 and 1440 pixels, offline Chrome checked keyboard cancellation, lost replies, push time, history and T3 settlement. A third case raced closure against deployment and checked revoked access. The [publication test](../../app/%28main%29/dearbuild/owner-task-publication.browser.test.ts) checked closure after a separate release and rollback. The tests simulated sign-in, GitHub and T3.

## Finish locally

After verification, open the task on Home or in Chats. Check the commit and reported tests. Leave the task open if you might push it later. To end work on this task, choose **Finish locally** and check the commit again. Select **Confirm finish**. To cancel, press Escape or choose **Keep open**.

The task leaves **Needs you** and active work. The conversation remains in Chats. Work keeps the local change and its verification. The Mac keeps the existing commit. DearBuild sends no Git or T3 command. Closing the task is final. A new task needs its own plan.

The handler requires the current owner, membership and account versions, task policy, thread, verification turn and commit. It locks that turn and checks for a later request. It checks the complete plan, edit and verification receipts before recording the owner's decision. An earlier open tab cannot approve a push after closure. A queued push wins over a later closure. No pending or uncertain operation can be cancelled this way.

The browser reads current status if the reply is lost. Repeating the same confirmed request changes no record. The handler uses the existing decision field on the verification turn. No migration or relay update is required. Refresh older dashboard tabs after rollout. Earlier clients can display a closed verification as a declined plan.

### Local finish verification · 23 December 2026

The [owner test](../../app/%28main%29/dearbuild/owner-task-finish-local.browser.test.ts) verified Home and Chats at 390 and 1440 pixels. It checked keyboard focus, cancellation, lost replies, record preservation, stale approval, incomplete evidence and a second task with the same wording. A third window size tested concurrent push and closure requests and loss of owner access. The [relay journey](../../app/%28main%29/dearbuild/owner-task-relay.test.fixture.ts) checked that an already queued push prevents closure.

The isolated run combined tree `957c330c0cd423dc188983e187b072b1344d3eaf` with the unpublished Home shortcut `a2b2652f4`. All 143 checks in 36 files passed with zero skips. Strict TypeScript passed for 171 inputs and their imports. The run used local Chrome and disposable PostgreSQL with simulated sign-in, T3 and publication. The existing Prisma SetNull warning remains. No live task was closed.

Run this selection from a checkout containing both changes.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-task-invalid-edit,owner-change-history,owner-chat,owner-dashboard,owner-chat-tasks,owner-task-relay,owner-task-model-setup,owner-task-recovery,owner-task-recheck,owner-task-verify-setup,owner-task-expiry,owner-task-lost-reply,owner-task-autonomous,owner-task-stop-verify,owner-task-late-result,owner-task-replan-models,owner-task-publication,owner-task-queued-publication,owner-task-availability,owner-task-finish-local,owner-task-close,owner-task-duplicate,owner-task-invalid-plan,owner-task-invalid-verification,owner-task-stop-edit,owner-task-access,owner-task-failed-handoff}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry,release-evidence,chat-task-checks}.test.ts scripts/build/{chat-preflight,chat-task-bridge,t3-mcp}.test.ts
```

## Close a failed task

Open the failure in **Home → Needs you** or **Chats**. Read the report and check the commit. Choose **Close failed task** and **Confirm closure** to stop here. Choose **Keep open** or press Escape if you want to retry or revise the plan.

The task leaves active work. Chats keeps the failure report. Work keeps any failed verification. The Mac keeps local changes. Closure is final. You can submit the same request again as a new task. Closure sends no command to T3.

The server checks the current owner, thread, plan, completed steps and commit. It allows closure only after a completed edit or verification reports failure. A held edit with a changed commit needs the exact report for both commits. Pending questions, uncertain delivery, unconfirmed delegation and release failures remain ineligible. A concurrent recheck and closure cannot both succeed. After a lost reply, the browser checks the saved result.

The [owner test](../../app/%28main%29/dearbuild/owner-task-close-failed.browser.test.ts) exercises Home at 390 pixels and Chats at 1440 pixels. It checks keyboard use, draft preservation, a lost reply, stale receipts and a new request with the same wording. A third case at 768 pixels checks a concurrent recheck and loss of owner access.

On 23 December 2026, an isolated copy of tree `a343d98e46c66d3e3555b0f3bc286c27f55df3c7` with the unpublished Home shortcut `a2b2652f4` passed 114 checks across 33 files with zero skips. Strict TypeScript passed for 182 inputs and their imports. The run used Chrome, disposable PostgreSQL and simulated sign-in, relay and publication. The existing Prisma SetNull warning remains. No live task was closed.

## Review an unsent request

Open the task in **Home → Needs you** or **Chats**. If the Mac did not receive the request, compare the commit, edits and checks again. Choose **Push task branch** to authorize that push. For deployment, check the release details and select the approval box again. Then choose **Request deployment**. Neither action runs automatically after a stop.

The server can prove that a reservation expired without a claim or that the Mac stopped before receiving the prompt. It keeps the old turn and creates a new one only after approval. The previous grant cannot authorize a different commit, a different action or another automatic attempt. A push still needs successful verification. Deployment still needs a successful push.

The server locks the task records before queueing work and again before releasing the prompt. Each unsent attempt must match the preceding action, model plan, settings, guidance and verified commit. Each must lack a remote binding, access record, run, answer and result. The server checks earlier publication before renewing a request. Missing evidence, uncertain delivery and a failed deployment require separate investigation.

The dashboard requests the extra control with `x-dearbuild-handoff-review: v1`. Its approval includes `reapprove: true`, the latest turn ID and the commit. The server checks delivery independently. A previous client receives no new control. A previous server refuses the new action. Keep the compatible server through any later release review. This change requires no migration, Mac grant or relay switch.

### Verification on 23 December

The [owner phone test](../../app/%28main%29/dearbuild/owner-chat-tasks.browser.test.ts) reproduced a missing review after the Mac reserved a push and stopped before prompt release. On the candidate the owner reviewed the same two edits and checks again. The earlier claim could not release a prompt. An expired deployment request required a new checkbox selection. Both earlier turns remained blocked. The handler refused a different commit, a prior remote binding, uncertain delivery and an approval from another tab after the new request.

The local source tree `615936c48ce7ee22242d4ed1a5304a35fa52ed5f` passed 124 checks across 32 files with zero skips. Strict TypeScript passed for 168 inputs and imports. The run used offline Chrome, disposable PostgreSQL, five private Prisma clients, temporary repositories and simulated authentication, T3, GitHub and release records. The existing Prisma SetNull warning remains. The separate Home shortcut passed a patch application check only. No live task, push or deployment ran.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-dashboard,owner-chat-tasks,owner-task-relay,owner-task-model-setup,owner-task-recovery,owner-task-recheck,owner-task-verify-setup,owner-task-expiry,owner-task-lost-reply,owner-task-autonomous,owner-task-stop-verify,owner-task-late-result,owner-task-replan-models,owner-task-publication,owner-task-queued-publication,owner-task-availability,owner-task-failed-handoff,owner-task-branch-check,owner-task-branch-mismatch,owner-task-branch-outage,owner-task-access}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry,release-evidence,chat-task-checks}.test.ts scripts/build/{chat-preflight,chat-task-bridge,t3-mcp}.test.ts
```

## Check an unconfirmed push

Open **Home → Needs you**. Select **Push unconfirmed · Check release history**. The chat shows the last verified commit. Choose **Refresh task** to check the release records. Do not repeat the push.

The Mac can lose the push result before this task requests deployment. Another release can still include the verified commit. DearBuild shows the first observed publication and whether the current release includes the commit. A later rollback can exclude it. These observations cannot confirm the GitHub branch or authorize deployment. A missing publication alone cannot prove a failed push.

The read requires the exact edit and verification sequence. The push must match that sequence, including the base, commit, steps and model plan. A missing or mismatched record withholds the publication. Earlier dashboards keep their existing response. This read starts no work and creates no receipt.

The [phone test](../../app/%28main%29/dearbuild/owner-task-branch-outage.browser.test.ts) reproduced a missing publication on the earlier handler. It now checks the same commit in Work data and the task, refreshes after rollback and reopens the result from Home at 390 px. The handler rejects both push and deployment requests before publication and after rollback. The original four task records stay unchanged.

The candidate passed 70 checks across 22 files with zero skips. Strict TypeScript passed for nine changed files and their imports. The test used offline Chrome, disposable PostgreSQL, real private handlers and simulated authentication, T3, GitHub and release records. The existing Prisma SetNull warning remains.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-change-history,owner-chat-tasks,owner-chat-pages,owner-dashboard,owner-task-recovery,owner-task-relay,owner-task-autonomous,owner-task-branch-check,owner-task-branch-mismatch,owner-task-branch-outage,owner-task-failed-handoff,owner-task-access,owner-task-lost-reply,owner-task-publication,owner-task-queued-publication,owner-task-model-setup,owner-task-late-result,owner-task-stop-verify}.browser.test.ts lib/build/{owner-chat.db,release-evidence,release-ancestry}.test.ts scripts/build/chat-task-bridge.test.ts
```

## If the Mac loses the reply

Open the task in **Chats**. **Release request unconfirmed** means that the relay could not confirm what happened to that request. Leave the task open or choose **Refresh task**. Do not send it again. The release card can still identify the first observed publication of the approved commit and show whether the current release includes it. A different operator could have published that same commit.

The task remains in the attention list. A publication record cannot close the delivery question or change the turn. If no publication appears, expand **If the release stays unconfirmed** to find the original T3 task title. Native permissions may still need a decision there.

The first protocol used `x-dearbuild-release-read: v1`. The JSON request stays unchanged across deployment and rollback. Older clients receive the original response shape. A missing or unrecognized header withholds the extra evidence. Only the original authorized reader can request it. The server and browser both check the completed edits, verification and push against the approved commit and base. An incomplete history cannot provide an unconfirmed release card with a publication. The check never creates a receipt, changes a turn or starts work.

## Relay checks

The [relay](../../scripts/build/owner-chat-bridge.ts) checks the expected branch before releasing a deployment prompt and again after model setup. A synthetic branch change during prompt release reached the simulated T3 send before the fix. After the fix, the second comparison stopped it. A stopped request can have uncertain delivery status if the server already released the prompt. Never resubmit automatically.

The checks observe separate points in time. They cannot reserve a remote Git reference. The release keeper must still verify the approved commit and apply every canonical release guard. A new scope or failed deployment requires a new approval.

## Verification

The [phone test](../../app/%28main%29/dearbuild/owner-task-relay.browser.test.ts) uses Chrome at 390 px, the private handlers, PostgreSQL, the relay and a temporary Git repository. The test records the approved branch reference inside its own directory. A test executable handles only the expected remote lookup. All other Git commands have network transport disabled.

The journey uses one simulated T3 conversation and five turns. It checks the plan, one local edit, verification, branch confirmation and an explicit deployment request. A simulated release contains the real test commit through a parent link. A second observation returns to the original commit. The task retains publication evidence and shows the previous change outside the current release history. The base checkout stays unchanged. No Build job or Talk starts.

The [phone recovery test](../../app/%28main%29/dearbuild/owner-task-recovery.browser.test.ts) adds a correction before initial approval. The first edit fails its phone label check. The owner cannot push it. **Explain and replan** preserves the first commit and original comparison base. A second approval allows the correction. The verifier checks the full range. One simulated T3 conversation handles all nine turns. Both temporary commits appear in the merged release and remain in [Work history](change-history.md) after rollback. Only the corrected commit shows a passing verification. The fixture checks the markup in a test repository. It does not measure live Platform behavior.

The longer [task journey](../../app/%28main%29/dearbuild/owner-chat-tasks.browser.test.ts) verifies that an open Work row updates without manual navigation or an extra turn. The [browser checks](../../app/%28main%29/dearbuild/owner-chat.browser.test.ts) cover lost replies, replacement turns, manual refresh races, expiry and access loss.

These checks simulate sign-in, T3, the remote branch, release records and rollback. No actual push, release request, production database write or Mac installation took place. Live acceptance requires the updated web application and relay.

At `4c3576956`, all 52 checks passed with zero skips. The runner generated five private Prisma clients. The existing Prisma `SetNull` warning remains. Strict TypeScript passed for 172 changed files and their imports. That check excluded `instrumentation.ts`.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-chat-journey}.browser.test.ts lib/build/owner-chat.db.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

### Recovery and Autonomous mode

The [lost reply case](../../app/%28main%29/dearbuild/owner-task-lost-reply.browser.test.ts) failed before the change. The phone showed uncertain delivery without a release card. The [shared test](../../app/%28main%29/dearbuild/owner-task-relay.test.fixture.ts) now checks all five turns and one release send. It reads a matching publication and a later rollback. The original delivery stays uncertain. A changed head or missing push invalidates the response. A legacy read or duplicate header withholds the additional publication. Revoking membership returns 403 and clears the private view.

The [Autonomous case](../../app/%28main%29/dearbuild/owner-task-autonomous.browser.test.ts) starts from the same mobile request on Home. The checkbox for push starts clear. After explicit selection, the relay advances through implementation, verification and the branch push. Another poll finds no task. The phone still requires a separate approval to request deployment.

At `3ac6db11f` the first combined run passed 53 checks. Chrome stalled at `browser.newContext` before the lost reply case loaded the dashboard. I stopped its isolated browser process. The full rerun on unchanged code passed all 54 checks with zero skips. Strict TypeScript passed for 176 changed files and their imports, excluding `instrumentation.ts`. These checks do not replace the [full application results and limits](full-application.md).

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/owner-chat.db.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

## A separate release before delivery

**Review published change** means the release history already includes the pushed commit. Open the task to see its first observed publication and current inclusion. Check the user outcome separately. A rollback preserves the earlier publication. A new corrective change needs its own review.

The [stale page test](../../app/%28main%29/dearbuild/owner-task-publication.browser.test.ts) reproduced a second deployment request at `51e741d73`. The owner approved a release on an old phone screen after an independent merge. The handler returned 200 and queued the request. At `e7dfa5ffb` the same approval returns 409. The phone checks the task again and shows the release. The conversation still has four turns. A request using the older client protocol also stops after rollback.

The [queued release test](../../app/%28main%29/dearbuild/owner-task-queued-publication.browser.test.ts) publishes the commit after the owner approves. The [handler](../../lib/build/owner-chat-store.ts) checks again when the Mac collects the prompt. The request stops before a fifth T3 send. The blocked turn has no external run or thread. The display requires a complete implementation, verification and push sequence for that exact head. A lost reply still has its own uncertain status.

The second protocol uses `x-dearbuild-release-read: v2`. Earlier clients do not receive the additional publication field on a pushed or blocked turn. The server checks known publication for every client. These checks use the available release history and Git ancestry. Missing history can hide a prior publication. A release can still occur after the last check. The canonical keeper must verify the live branch and the approved commit before any switch.

The checks used synthetic releases, offline Chrome, local Git and disposable PostgreSQL. There was no deployment or real T3 request.

## Follow a release from Home · 22 December 2026

The Mac can report a successful request before the site changes. **Awaiting publication** keeps the task in **Active tasks** on Home and Work. The owner can reopen the same thread after closing the tab. The pending release does not occupy the Mac. Home shows the outcome beside a completed task when it appears in Recent chats.

The browser requests `x-dearbuild-release-read: v3`. The server retains v2 behavior for older clients. It checks publication before it limits an active page to 50 tasks. The open Home or Work screen can follow a request in the conversation list even if it falls outside the first 24 changes. Older tasks remain available from Work. Open a specific task to follow its exact commit.

The duplicate check applies to all client versions. Before the fix a second submission from another window returned HTTP 200 after T3 acknowledged a handoff. The [phone test](../../app/%28main%29/dearbuild/owner-task-relay.test.fixture.ts) now receives HTTP 409 with the original thread. A matching accepted release ends that hold. A later rollback preserves the historical publication. Missing release evidence can keep an outstanding request open.

**Release handoff failed** means T3 returned a failure. DearBuild still checks for the approved commit when the task is open. It requires the complete edit, verification and push sequence. A [separate publication](../../app/%28main%29/dearbuild/owner-task-failed-handoff.browser.test.ts) cannot turn the failed response into a success. The task stays available for attention. Automatic checks never send another request.

### Local checks

Commit `87b29d58f` passed 78 checks across 28 files. The active page returned one older outstanding handoff behind 51 newer published handoffs. The test also verified the earlier client response. Mixed header values received no extra evidence. Invalid commit or verification history could not supply a publication card for a failed request.

Commit `4d900deb8` passed 26 checks across eight files. These overlap the earlier run. The [Home case](../../app/%28main%29/dearbuild/owner-chat.browser.test.ts) simulated a pending request outside the recent feed. The 390 px window kept its draft, stopped polling after publication and closed on access denial. Both runs had zero failures and zero skips. They used offline Chrome, disposable PostgreSQL and simulated T3 and release data. No live task ran.

The scoped TypeScript check used a private Prisma client. It covered 253 changed files since `0eb3d9889` plus imports. It excluded the standalone instrumentation entry point. The earlier full build used a different revision.

```zsh
python3 -B scripts/test-dearbuild-combined.py \
  lib/build/{owner-chat.db,release-ancestry,release-evidence}.test.ts \
  'app/(main)/dearbuild/'{owner-chat*,owner-task*,owner-product-work,owner-dashboard}.browser.test.ts \
  scripts/build/{chat-task-bridge,chat-preflight}.test.ts
```
