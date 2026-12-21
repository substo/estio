# Check the Mac relay during a DearBuild upgrade

## What the owner sees

A recent connection can support questions while task controls remain unavailable. **Check connection** reloads the available models and actions. It keeps the draft. It sends no prompt.

A task requires a recent planner heartbeat for protocol 2 with the current task model settings. An old open page cannot use a previous connection to start a new task. A compatible Mac can still provide task models when ordinary chat models are unavailable. A missing model never selects another model automatically.

## Upgrade procedure

1. Confirm the authorized web candidate and the reviewed relay bundle. Keep the existing private directory, project checkout and credentials. Retain the previous launcher and its matching bundle. Do not copy secrets into commands or logs.
2. Coordinate an idle window. Check the existing service and current queue before switching traffic. Keep owners off new submissions during the switch. Resolve unfinished work with the [recovery procedure](relay-restart.md). A cached heartbeat alone cannot establish that the queue is empty.
3. Deploy the web release first through the [canonical release process](../release-workflow.md). Confirm the exact build ID against the release manifest. Check that the [chat input migration](../../prisma/migrations/20261221170000_dearbuild_chat_input/migration.sql) ran. It adds a nullable JSON column to `BuildChatTurn` and uses a five-second lock timeout. The updated dashboard reads this column even for older conversations. An older web service rejects the new protocol. A relay installed first cannot provide a reliable task service.
4. Use the private launcher environment on the Mac. Run the new bundle once with `--preflight BUILD_ID`. Supply the exact Next build ID. Never use `--once` for this check. That mode can claim real work.
5. Check the result. The command verifies the local T3 project and model catalog. It compares the unauthenticated public version and the authenticated private handler build. The handler returns the model intersection, aggregate queue counts and `supportsAskInput`. The updated Mac check requires this field to be true. It cannot reserve a task or publish a heartbeat. The command does not read T3 messages, submit prompts, write credentials or modify recovery records.
6. Stop if the version differs, the check fails, or a request is active. Review expired entries separately. They do not prove that the external operation stopped. Check local recovery records and the queue again before the switch. The check is a snapshot. It cannot lock out new submissions.
7. Replace the idle launcher only under separate authorization. Pin the reviewed bundle digest. Keep a single service instance. Check the new heartbeat and the owner dashboard. Verify a real task only with authorization for that task.

The check assumes the pilot configuration supports chat and all reasoning levels for each configured task model. A partial catalog can work for individual tasks while this operator check fails. The check does not send an AI request or prove a provider can execute a model.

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
