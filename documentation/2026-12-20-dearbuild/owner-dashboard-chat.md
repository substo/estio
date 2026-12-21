# DearBuild owner dashboard and Ask AI

See [Ask AI tasks](ask-ai-tasks.md) for the separate task workflow and its activation requirements. The sections below describe the original Ask only connection.

## Owner controls

Home groups the current catalog by area. Choose Estio or Substo to filter it. Open Product for the full map, accepted guidance, citations and original feedback. Use **Ask AI about this** to take the exact feature and current question to Home. Removing the feature chip makes the next question independent. **Preview guidance** stays local to the application and never starts a T3 run.

Choose a model and edition before **Send question**. Chats reopens saved conversations. Each reply keeps the original edition, product revision and model. Settings saves the default model in this browser. Home, Work, Playbook and Settings read saved project data as described in [owner panels](owner-panels.md). Catalog setup and decision approval keep their separate permission checks.

## Deployment and configuration

Ship the reviewed candidate through the canonical Estio release process. The additive migration `20261220120000_dearbuild_owner_chat` creates two tables. It creates no grants, memberships or conversations. Keep the existing owner lookup gate enabled. The chat gate defaults to off. The legacy Build worker and automatic execution are unnecessary.

| Where | Setting | Required value |
|---|---|---|
| Web | `DEARBUILD_OWNER_LOOKUP_ONLY` | `1` |
| Web | `DEARBUILD_OWNER_CHAT_ENABLED` | `1` after provisioning |
| Web and Mac | `DEARBUILD_CHAT_MODELS` | One to sixteen distinct Codex model IDs separated by commas without spaces |
| Web and Mac | `DEARBUILD_CHAT_RELAY_SECRET` | The same independent 32 random bytes encoded as 64 lowercase hex characters |
| Mac | `DEARBUILD_T3_PROJECT` | The exact registered Estio project ID in T3 Code |
| Mac | `DEARBUILD_T3_ROOT` | Absolute registered Estio repository root |
| Mac | `DEARBUILD_CHAT_CHECKOUT` | Absolute clean, dedicated worktree outside the project root on a `build/ask-*` branch |

Use the private service environment for the relay secret. Keep it out of Git, browser inputs, prompts, command arguments and logs. Preserve the dedicated checkout, its branch and its revision for follow-up messages. Both checkouts must share the same Git directory and Estio origin.

Run these commands separately from the dashboard checkout on the pilot Mac.

1. Run `npm run dearbuild:chat -- --connect`. Choose **Supervised**. Approve the [local T3 OAuth request](ask-ai-t3-mcp.md) in the Mac browser within three minutes. Keep the callback URL in that browser. The client accepts only the two conversation scopes. T3 can list an authorized grant even when the Mac rejects and discards its credential.
2. Run `npm run dearbuild:chat -- --check`. This checks the checkout, registered project and available models. It sends no prompt and makes no web relay request.
3. Run `npm run dearbuild:chat -- --run` for one foreground relay. The alternative `--once` processes at most one waiting question and can send it to T3.
4. Open Settings in DearBuild. Check the connection and choose a model. After authorization for a live test, send one non-sensitive question. Reopen it from Chats and send one follow-up. Verify a single T3 conversation, two answers and no new Build jobs.

## Delivery and recovery

The browser posts to `/api/build/owner-chat`. Only the enrolled Estio platform administrator with current OWNER membership can use it. Server storage includes the question, selected guidance at submission, answer and delivery identifiers. A selected feature receives a bounded briefing with paired citations when available. Independent questions send no inferred product record. Recheck time-sensitive guidance in Product.

The Mac polls `/api/build/chat-relay` over HTTPS. Polling discloses a reservation without question text. For a first question the bridge creates an empty conversation. It checks the destination before prompt release and again before sending. Existing conversations require matching private local receipts. T3 uses plan mode with approval required. This integration provides no Build job, merge or deployment action. The checks cannot recall a released prompt or make the final remote check and send atomic.

The connection indicator requires a poll in the last 45 seconds. The relay handles one turn at a time. A long reply can interrupt that indicator. Unclaimed questions expire after two minutes. The browser polls for 90 seconds, then offers a manual check. The Mac waits up to 12 minutes. Unconfirmed deliveries display as uncertain after 15 minutes. A chat supports 50 turns. The list shows up to 50 chats.

If delivery is uncertain, check the existing T3 conversation and private receipts first. The bridge retries a lost answer acknowledgement once. It never automatically repeats a T3 send. Preserve the private `ask-ai` directory under the scoped worker checkpoint directory. A checkout change, credential rotation or policy change can prevent continuation. Use a new chat after reconciling outstanding turns.

For shutdown, stop the Mac process and disable the web chat gate. Preserve both tables for recovery. Check outstanding turns before restoring a database or restarting the service. Separate T3 authorization can be revoked in T3 Code.

## Verification

The combined local suite passed 73 tests with no skips. Chrome covered populated and empty views, keyboard use, mobile and desktop layouts, restored guidance, request recovery and denial. A browser journey used actual handlers and disposable PostgreSQL with simulated sign-in. A separate transport fixture exercised thread creation, continuation, lost acknowledgement, destination mismatch and revoked membership. The MCP client tests used local OAuth and transport fixtures. Focused TypeScript and Prisma schema validation passed. Prisma retained the existing SetNull warning.

A separate supervised OAuth check verified the Estio project and the configured Codex model against the installed T3 MCP server.

The suite does not establish signed-in production behavior, live message delivery or deployment.

## Supervised Mac acceptance

The owner authorized one live T3 conversation on 20 December 2026. The operator ran the dashboard from commit `f9d8dd233` with the dedicated `build/ask-owner` checkout. The installed T3 MCP service verified the Estio project and `gpt-6.2-sol`. This check used the real Supervised authorization and plan mode.

Chrome sent one harmless test question from Home. The relay opened one empty T3 conversation, verified it, sent the question once and received the completed reply “DearBuild connected.” Chrome showed the answer again in Chats after reload. The fixture counted zero Build jobs. An independent T3 read confirmed the completed run and its answer.

The browser used simulated Clerk access, the real local request handlers and disposable PostgreSQL. The operator removed the one-use test harness. Automated regression tests continue to use a simulated T3 service. Production still requires the canonical release, migration, dedicated relay secret, web settings and a running Mac relay. The Mac credential expires on 19 January 2027 unless revoked sooner.

## Studio navigation trial, 20 December 2026

The signed-in pilot sent one research request about the Studio breadcrumb and left inset. T3 stored an opening assistant message and a later completed proposed plan. The first relay version returned the opening message. The corrected relay checks the latest local assistant message or proposed plan from the exact verified run and thread. It rejects a truncated result. The original turn remains unchanged.

After a supervised relay restart, one follow-up in the same live chat returned the 1,740-character plan. Reloading DearBuild and opening Chats showed both questions. The saved second answer matched the T3 plan exactly. No Build task or automatic deployment was requested from the chat. The Studio change proceeded separately with owner approval.

To update the relay without invalidating existing conversation bindings, keep the dedicated project checkout pinned. Build the runner from a reviewed commit with esbuild (`scripts/build/owner-chat.ts --bundle --platform=node --format=cjs`). Store the bundle in the private relay directory. Verify the bundle digest in the launcher and keep the original checkout and identity checks. Run the new bundle with `--check` under the service environment before switching an idle relay. Preserve the prior launcher for recovery. The original acceptance used c3540d7e7. The December 21 inspection found the installed bundle pinned to 0eb3d9889. Use the [new preflight procedure](../2026-12-21-dearbuild/relay-rollout.md) for a protocol 2 upgrade. Updating the project snapshot remains a separate operation.

At 1280 px the original left edges were 240 px for Library and Content, 264 px for Jobs, Discovery, Schedules and Bin, and 296 px for Knowledge. At 390 px the measured insets were 12 or 16 px. The shared project preference is in Playbook and the Studio navigation section of the UI design principles. The server includes it in Ask AI prompts without adding any Product approval. The browser rechecks availability once when a completed answer beats the Mac's next heartbeat.
