# Check the Mac relay during a DearBuild upgrade

## What the owner sees

A recent connection can support questions while task controls remain unavailable. **Check connection** reloads the available models and actions. It keeps the draft. It sends no prompt.

A task requires a recent planner heartbeat for protocol 2 with the current task model settings. An old open page cannot use a previous connection to start a new task. A compatible Mac can still provide task models when ordinary chat models are unavailable. A missing model never selects another model automatically.

The running relay looks for the T3 interrupt tool with thread, run and request identifiers. An older host can still support pause after a step. Only a fresh heartbeat for an eligible run enables **Stop current run**. Preflight starts no run and cannot certify that the live credential can stop one.

## Astra high for new questions

The pilot Mac lists Sol for ordinary questions. Its task list includes Sol and Astra. A task may already use Astra high for planning. That permission alone cannot authorize an **Ask only** question.

Keep the original `DEARBUILD_CHAT_MODELS` value, order and relay credential. They identify existing conversations. Adding Astra directly to this list changes the history policy and hides earlier records.

For a release that includes the new question option, follow the upgrade procedure below.

1. Keep the existing task model list and task permission mode. Confirm T3 offers Astra 6.3 high.
2. With release authorization, set `DEARBUILD_CHAT_ASTRA_INPUT=1` on the web service. Apply the same setting to the new Mac preflight and launcher. Leave the setting absent on both sides to retain the previous list.
3. Check that the upgraded Mac preflight reports both chat models and all six task routes. It must stop on a mismatch. A previous relay can still serve Sol while the new input option awaits a compatible heartbeat.
4. After the switch, check a new **Ask only** draft and an existing Sol conversation. Saved chat preferences take priority. Verify the planning label independently in **Review plan** and **Autonomous**.

The first request and later replies in the new Astra conversation require high reasoning. The relay checks the thread settings before it collects the text and again before it sends. Ask only stays in supervised plan mode, even when tasks have Full access.

For rollback, drain active work first. Remove the setting on both sides and repeat preflight. The owner can still read earlier conversations. New Astra questions and replies require the permission again. Do not retry an uncertain submission.

## Upgrade procedure

1. Confirm the authorized web candidate and the reviewed relay bundle. Keep the existing private directory, project checkout and credentials. Retain the previous launcher and its matching bundle. Do not copy secrets into commands or logs.
2. Coordinate an idle window. Check the existing service and current queue before switching traffic. Keep owners off new submissions during the switch. Resolve unfinished work with the [recovery procedure](relay-restart.md). A cached heartbeat alone cannot establish that the queue is empty.
3. Deploy the web release first through the [canonical release process](../release-workflow.md). Confirm the exact build ID against the release manifest. Check that the [chat input migration](../../prisma/migrations/20261221170000_dearbuild_chat_input/migration.sql) ran. It adds a nullable JSON column to `BuildChatTurn` and uses a five-second lock timeout. The updated dashboard reads this column even for older conversations. An older web service rejects the new protocol. A relay installed first cannot provide a reliable task service.
4. Confirm the [task access migration](../../prisma/migrations/20261222120000_dearbuild_task_access/migration.sql) ran. Verify the [Mac permission mode](../2026-12-20-dearbuild/ask-ai-t3-mcp.md#check-task-access-in-dearbuild) for this upgrade. Use the private launcher environment on the Mac. Run the new bundle once with `--preflight BUILD_ID`. Supply the exact Next build ID. Never use `--once` for this check. That mode can claim real work.
5. Check the result. The command verifies the local T3 project and model catalog. It compares the unauthenticated public version and the authenticated private handler build. The handler returns the model intersection, aggregate queue counts and `supportsAskInput`. The updated Mac check requires this field to be true. It also requires `taskEvidenceVersion` 2. This version covers the delegation poll, direct planning, model receipts and exact-run stop requests. Version 1 cannot accept the new heartbeat. Install the web handler first. Drain tasks before a downgrade. The preflight check cannot reserve a task or publish a heartbeat. The command does not read T3 messages, submit prompts, write credentials or modify recovery records.
6. Stop if the version differs, the check fails, or a request is active. Review expired entries separately. They do not prove that the external operation stopped. Check local recovery records and the queue again before the switch. The check is a snapshot. It cannot lock out new submissions.
7. Replace the idle launcher only under separate authorization. Pin the reviewed bundle digest. Keep a single service instance. Check the new heartbeat and the owner dashboard. Verify a real task only with authorization for that task.

The check assumes the pilot configuration supports chat and all reasoning levels for each configured task model. A partial catalog can work for individual tasks while this operator check fails. The check does not send an AI request or prove a provider can execute a model.

## Start the T3 timer when the owner is ready

The [Mac setup window](../../scripts/dearbuild-relay-setup.py) is an optional local front end for a reviewed relay installer. It cannot grant permissions. Use it only for an authorized switch. Keep one setup window open. Do not start a second installer from Finder.

1. Complete the upgrade checks above. Use the private installer at `~/.config/estio/dearbuild-chat/Enable-DearBuild-REVISION.command`. The installer must work with Python 3.11 in isolated mode on standard input. It must check the pinned files, exact release, T3 grant and idle queue before switching. It must verify the new heartbeat after restart.
2. Obtain the short commit ID and installer SHA-256 from the reviewed handoff. Run `python3 -IB scripts/dearbuild-relay-setup.py REVISION INSTALLER_SHA256` on the Mac. The setup window checks the owner, mode and digest. A changed installer cancels setup.
3. Select **Open T3** when ready. **Later**, Escape and the one-hour timeout close the window. None starts T3 authorization. If a valid grant exists, the installer can use it after checking the project. Otherwise the three-minute T3 window starts only after the owner starts setup and the installer passes preflight.
4. Choose **Full access** for **DearBuild tasks (Full access)** in T3. Keep the callback address private. The setup window displays only known results. Check the service manually if the result is unclear. Never infer success from a closed browser tab.
5. Open **DearBuild → Settings → Check connection**. Verify **New tasks · Full access**. Existing tasks keep their original permissions. Ask only stays supervised.

Run `python3 -IB scripts/test-dearbuild-relay-setup.py` for the offline dialog and installer checks. They use a temporary installer and send no prompts.

## Rollback

Drain both sides before a rollback. Include unanswered Ask-only forms and queued plans with research references. Older releases cannot resolve these references. A previous launcher cannot recover new active task records. Reconcile uncertain work before changing the service. Preserve the private records and migration history. Restore a matching web release and launcher. Wait for a fresh heartbeat. A previous web release ignores a protocol 2 heartbeat because the task policy digest changed.

## Implementation

The [handler](../../app/api/build/chat-relay/route.ts) checks the existing dedicated bearer before it parses a request. The [store](../../lib/build/owner-chat-store.ts) uses separate policy digests for conversation history and planner availability. The latter includes the task protocol and configured task models. A compatible poll remains the only source of task readiness. The [Mac check](../../scripts/build/chat-preflight.ts) rejects a partial result, an unexpected field and a local recovery file. The command checks for local files before and after the network requests. It never removes them.

The earlier application stored all six routes under the conversation policy. A test reproduced those six choices immediately after the web upgrade. It now verifies empty task choices, working questions, draft recovery at 390 px, changed model settings and rollback to the older relay. The database test checks unchanged rows with queued, expired and active work.

## Verification

The [built listener](full-application.md#repeat-with-the-mac-compatibility-check) passed on `ef1a402e8`. The combined check passed 89 tests with zero skips. The [bundled command test](../../scripts/build/t3-mcp.test.ts) used a temporary home, an isolated Git repository and a local T3 protocol fixture. The command called only the project list and model catalog. The test intercepted both web requests. The [database check](../../lib/build/owner-chat.db.test.ts) compared complete relay and turn rows before and after the private read. No production prompt, deployment or installation ran.

```zsh
python3 -B scripts/test-dearbuild-built.py
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-recovery,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry}.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-preflight,chat-active,chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

The final fixture explicitly sets the subprocess test environment and UTF-8 output. The ten overlapping MCP and preflight checks passed again. Strict TypeScript passed for 187 changed files and their imports with a private generated client. This check excluded instrumentation.ts. See the [earlier full typecheck limits](full-application.md#separate-typescript-results).

## Subagents and remaining models

The [Mac relay](../../scripts/build/owner-chat-bridge.ts) checks both the T3 host and its Codex provider. The host must advertise `features.appOwnedSubagents`. The provider must advertise `canRunChildTask`. A missing or negative answer on the short list or an exact model search leaves only direct work available. Both local checks print the catalog result. A metadata-only check on 22 December returned both flags and the configured Sol and Astra reasoning options. This did not launch a task or prove that a child could run.

A positive poll selects a separate heartbeat policy. An older protocol 2 poll can still offer direct tasks. An earlier relay can serve questions. The browser cannot supply the flags. Changing the relay catalog does not change conversation ownership. No migration or new grant is required.

* With a fresh reviewer selected, **Review plan** and **Autonomous** wait for subagent support. **Ask only** still works when the chat model is online. **Check connection** retains the question. Settings keeps the reviewer preference.
* Without a mandatory reviewer, the relay can request a direct plan if the project thread list is incomplete. The server pins this restriction to the planning turn. A later connection change cannot relax it. A model that proposes a subagent anyway receives no approval. The relay records a failed plan for revision in the same conversation.
* The server checks every remaining model and effort before it queues and assigns an edit. The Mac repeats the checks before prompt release and after model discovery. Losing the planned verifier stops new edits. An earlier completed step does not need its original model to stay online.
* Before work that needs a child, the Mac checks the project inventory. A changing total, missing thread, repeated ID or incomplete page stops the step. The relay records a fresh baseline immediately before delegated work. Child evidence still requires the correct parent, checkout, model and completed run.
* A lost capability cannot silently remove a required reviewer. If a valid result arrives during the loss, DearBuild keeps the result. It cannot queue the dependent edit. Reconnecting does not retry a blocked send.

T3 can change after the last check. The catalog cannot guarantee provider availability or prove actual child reasoning effort. T3 still controls native command permissions. The supervised runtime and the separate deployment approval stay in effect.

The [phone test](../../app/%28main%29/dearbuild/owner-task-availability.browser.test.ts) uses the real private POST handlers, isolated PostgreSQL and simulated sign-in. It checks the owner's draft, reviewer preference, permission loss between reads, a changed model catalog, an invalid proposal and an interrupted automatic transition. The [relay tests](../../scripts/build/chat-task-bridge.test.ts) use temporary local repositories and simulated T3. The [autonomous test](../../app/%28main%29/dearbuild/owner-task-autonomous.browser.test.ts) checks a short inventory with optional delegation. No live task, push or release runs in these tests.

## Evidence for each task phase

Open the model information under a completed phase. **T3 reported the requested model** means the latest completed parent run matched the requested model on every page of the result. **Requested model only** means that the record has no such confirmation. Earlier records keep this label. The displayed reasoning level is a setting. T3 does not independently attest to the actual reasoning effort.

The Mac checks the project, checkout, thread, run and provider before recording the result. Any conflicting model name stops delivery of that result. The authenticated handler checks the reported ID against the stored request. It stores one optional confirmation flag on that phase. A duplicate receipt cannot add or remove the flag. New phases start without a confirmation. Claims about a separate reviewer still need separate child evidence.

Upgrade the web service before the relay. The previous owner browser receives neither the internal planning restriction nor the new model confirmation. This response compatibility does not certify rollback of the server binary. Before rollback, pause the relay and test the fallback reader against a restored copy with current task records. Preserve all history.

### Reproduce the 22 December checks

The task suite passed 110 checks on `9827e2223`. The updated preflight contract on `138e4116b` passed the 11 overlapping checks in the second command. Both runs had zero skips. They used local Chrome, a simulated T3 service and disposable PostgreSQL. The final preflight test used the bundled Mac command and a synthetic web response. The private handler test verified actual response fields against the isolated database. The [compiled listener](full-application.md#task-evidence-and-delegation--22-december-2026) also verified the preflight field and both relay modes.

```bash
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-task-availability,owner-task-expiry,owner-chat-plan,owner-change-history,owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-recovery,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/{owner-lookup.db,library-check.db,owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry}.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-result,chat-preflight,chat-active,chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py lib/build/owner-chat.db.test.ts scripts/build/{chat-preflight,t3-mcp}.test.ts
```

## T3 model changes on the Mac · 22 December 2026

The first live Full access plan succeeded. After the owner selected a Product, T3 acknowledged a model setting with a sequence number alone. The relay expected a complete configuration. It stopped before sending the revised prompt. The dashboard correctly withheld approval because the server had already released the prompt to the Mac. Refresh did not start a second run. The T3 thread still had one completed planning run and no pending request. The Mac had a receipt for that run only. The checkout still matched the release. Preserve that conversation as an uncertain delivery. Do not retry its turn or edit the database status.

The change in `3b5350792` accepts a sequence-only acknowledgement for a configuration write. It then reads the same thread once, without another settings write. The relay still checks the exact thread, provider, model, reasoning effort, command permissions and interaction mode. A second sequence number cannot satisfy the read. An unexpected response stops the handoff. The normal thread and checkout checks still run before delivery.

The new test failed on the previous reader. The corrected relay passed 22 checks across `chat-task-bridge.test.ts` and `t3-mcp.test.ts`. Strict TypeScript passed on the 13 changed inputs and imports. The original bundle reproduced byte for byte. Only the model acknowledgement and readback changed in the new bundle. The local installer rechecked the live build, existing T3 grant, Mac project, idle queue and recent heartbeat before replacing the launcher. It retained the previous launcher and bundle. No web release or permission change was required.

### Full access verification

The owner authorized one replacement task. We selected the DearBuild dashboard in Product before requesting a Review plan. We approved only the **Latest release** shortcut and its tests in DearBuild. T3 recorded three completed runs in the same Full access thread. Sol 6.2 medium planned the change, Astra 6.3 low implemented it and Sol 6.2 high verified it. No Mac command approval interrupted the runs.

The verifier reported 58 passing checks and zero skips for local commit `a2b2652f4` on `65b51f712`. At 390 and 1440 pixels the shortcut opened **Work → Recent changes**, focused the heading and kept the edition and draft. The shortcut stayed hidden without publication evidence for that edition. The PostgreSQL checks used a client generated from the task commit on rerun.

Signed-in Work showed **Local commit** and **Verification → Passed**. The chat stopped at **Push task branch**. T3 reported no pending request. The relay reported no queued or active work. The web build stayed at `vbw14fJa2_IvLC0omkt26`. No push or deployment ran.

A separate temporary combination of `40cc47f32` and `a2b2652f4` passed focused strict TypeScript and 66 checks with zero skips. These checks overlap the task suite. The two branches remain separate.

### Completed result compatibility

For the local [recovery change](relay-restart.md#completed-results-after-mac-sleep), upgrade the web handler first. The new Mac preflight requires `lateReceipt: true` for saved results and `completedRead: true` for [completed runs without a saved result](relay-restart.md#read-a-completed-run-after-a-disconnect). The handler returns each field only to a client that requests it. Earlier clients keep their existing response. No new database migration or permission is required for this change.

Before any downgrade, resolve active runs and pending results on the compatible web and Mac versions. Older relays cannot read an active record with `completedOnly`. An older Mac can delete a result after 15 minutes. An older web handler cannot check its claim. Do not remove pending files to pass preflight.

### Model check compatibility · local candidate

Deploy the updated web handler first. The current Mac can continue using it. New task polls and preflight requests include `modelCheck: true`. The earlier handler rejects these requests before claiming work. The updated preflight requires explicit confirmation. An earlier client receives its original response shape.

Drain the queue and finish active turns before replacing the relay. Keep the existing private directory and credentials. Before a web rollback, restore the compatible Mac relay while idle. Preserve all receipts. An older Mac can refuse to continue an interrupted settings change if the selected model differs from the completed run. See [model setup recovery](relay-restart.md#model-setup-before-delivery--local-candidate). No schema change or new T3 permission is required.

The [phone regression](../../app/%28main%29/dearbuild/owner-task-model-setup.browser.test.ts) reproduced a prompt release on the old relay when the model acknowledgement was lost. On the candidate, no prompt left the server for that step. The test rejected absent and changed permissions, a different thread, a different run and an extra model field. The model check left the stored turn unchanged. The owner requested a new plan by keyboard and approved it separately. The same T3 fixture thread ran the new plan, one edit and verification. It stopped before push.

The local candidate passed 36 checks across 14 files with zero skips. Focused strict TypeScript passed on 25 inputs and imports. The run used offline Chrome, disposable PostgreSQL, the actual private HTTP handlers and simulated authentication, T3 and publication. The existing Prisma SetNull warning remains. No live relay change or model request ran.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-chat-tasks,owner-task-model-setup,owner-task-relay,owner-task-recovery,owner-task-autonomous,owner-task-lost-reply,owner-task-access,owner-task-stop-edit,owner-task-availability,owner-task-stop-verify}.browser.test.ts lib/build/owner-chat.db.test.ts scripts/build/{chat-preflight,chat-task-bridge,t3-mcp}.test.ts
```
