# Follow a DearBuild release from a phone

## Owner controls

In Review mode, approve the plan and models first. That starts implementation and verification. **Push task branch** publishes the reviewed task commit to its branch. The separate deployment confirmation authorizes one request to the release keeper. A request alone cannot establish that the release went live.

Keep the task or **Work** open to follow the request. DearBuild checks the current release records once per minute for up to 45 minutes for that view. It skips checks while the page is hidden. It gives explicit actions priority. Pending model work and uncertain sends have their own recovery controls. A new task, edition or release selection can start a new check window.

- The open task checks its thread, last turn and exact approved commit. Work refreshes the visible feed when it contains a pending release. Work preserves an expanded task as its status changes.
- A dropped read can recover automatically. Three consecutive temporary errors, an invalid request or an unexpected turn stop the automatic check. A 401 or 403 closes the private workspace. No automatic check can request another release.
- An observed publication shows the release revision and time. **Refresh task** checks for later changes, including rollback. Historical publication and inclusion in the current Git history describe different facts. Neither establishes that the feature works.
- Work uses the latest successful action time for pending changes. Before the fix a change implemented at 11:00 and handed off at 13:00 showed 11:00 as the request time. The receipt for a matching publication takes precedence.

## If the Mac loses the reply

Open the task in **Chats**. **Release request unconfirmed** means that the relay could not confirm what happened to that request. Leave the task open or choose **Refresh task**. Do not send it again. The release card can still identify the first observed publication of the approved commit and show whether the current release includes it. A different operator could have published that same commit.

The task remains in the attention list. A publication record cannot close the delivery question or change the turn. If no publication appears, expand **If the release stays unconfirmed** to find the original T3 task title. Native permissions may still need a decision there.

The browser adds `x-dearbuild-release-read: v1` on reads only. The JSON request stays unchanged across deployment and rollback. Older clients receive the original response shape. A missing or unrecognized header withholds the extra evidence. Only the original authorized reader can request it. The server and browser both check the completed edits, verification and push against the approved commit and base. An incomplete history cannot provide an unconfirmed release card with a publication. The check never creates a receipt, changes a turn or starts work.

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

The current client uses `x-dearbuild-release-read: v2`. Earlier clients do not receive the additional publication field on a pushed or blocked turn. The server checks known publication for every client. These checks use the available release history and Git ancestry. Missing history can hide a prior publication. A release can still occur after the last check. The canonical keeper must verify the live branch and the approved commit before any switch.

The checks used synthetic releases, offline Chrome, local Git and disposable PostgreSQL. There was no deployment or real T3 request.
