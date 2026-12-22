# Ask AI connection to local T3 Code

Run the Ask AI command with `--connect` on the Mac that runs T3 Code. Review the browser consent page. Approve both `orchestration:read` and `orchestration:operate` to connect. Denial or timeout leaves any saved credential in place.

The client reads the origin from the private `~/.t3/userdata/server-runtime.json` file. It accepts a numeric `127.0.0.1` HTTP origin and verifies both OAuth discovery documents. It registers a public OAuth client, uses S256 PKCE, and checks state and issuer on an ephemeral loopback callback. It binds the authorization and token requests to the `/mcp` resource. [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) · [OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252.html)

## Command integration

Pass the same absolute private state directory to `connectT3(directory)` and `openT3(directory)`. The client stores `t3-mcp-oauth.json` in this directory through the worker storage helpers. The directory uses mode 0700 and the credential uses mode 0600. Keep it outside the repository. The file contains a bearer token bound to the discovered origin and an expiry time. It contains no authorization code, PKCE verifier, or browser session credential.

Call `connectT3` from the explicit `--connect` command path. Call `openT3` during normal work. If the origin changes or the token expires or is rejected, run `--connect` again. The authorization server advertises the authorization-code grant only, so the client requires fresh consent for a replacement.

The MCP client initializes a Streamable HTTP session and accepts JSON or server-sent events. It returns only `structuredContent` from successful tool results. Close the connection in a `finally` block. Normal tool calls have a 10-second deadline. `t3_thread_wait` has a 55-second deadline. When a call times out, check the operation's status before retrying. [MCP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

The allowlist contains `t3_project_list`, `t3_thread_list`, `t3_thread_launch`, `t3_thread_read`, `t3_thread_configure`, `t3_thread_send`, `t3_thread_wait`, and `orchestrator_capabilities`. The caller verifies the project and thread for each operation. Authorization for the connection alone grants no permission to send a specific message. Only new [owner tasks](ask-ai-tasks.md) use configuration to select a model and reasoning effort. T3 preserves the existing permission mode.

## Full access for new tasks

[The T3 access policy](https://github.com/pingdotgg/t3code/blob/main/docs/user/outside-agents.md) separates command permission from the DearBuild workflow. Full access lets a T3 agent run Mac commands outside the task checkout. This includes the planning turn. Review plan still requires owner approval for the next implementation turn. The prompt forbids early edits. The clean checkout check detects persistent changes to tracked work. Neither control can prevent all side effects on the Mac.

1. Use the existing service environment and the configured Estio project ID. Run the new relay bundle with `--connect --full-access`. Select **Full access** in T3 on the Mac. Keep the callback address private.
2. The installed T3 service advertises the two base scopes. The local consent screen adds `settings:write` and `source-control:write` when the owner grants Full access. The relay requires exactly these four returned scopes. It stores a separate project-bound credential in `t3-mcp-full-access.json`. An incomplete grant leaves both credentials unchanged. Renew authorization if the grant expires or T3 revokes it.
3. Set `DEARBUILD_CHAT_FULL_ACCESS=1` only for the Mac runner with tasks enabled. Run `--check`. Confirm the project and six routes. Complete [idle preflight](../2026-12-21-dearbuild/relay-rollout.md) before switching. Never switch during a run. Keep the existing private state directory.
4. Only new task reservations request Full access. The relay pins the mode in the reservation, active checkpoint and conversation receipt. Older records default to Supervised. Existing tasks keep their mode across model changes and restart. Ask only stays Supervised. The server and browser cannot grant Mac permissions. The relay withholds the prompt if T3 returns a different mode.
5. For rollback, let active turns finish. Remove the Mac setting and verify the Supervised connection before restarting. Full access tasks require their original mode to continue. Revoke the separate Full access client in T3 if needed. Do not edit receipts or resubmit work to recover a missing result.

## Check task access in DearBuild

Open Settings and select **Check connection**. **New tasks** shows the last Mac report while task routes are available. Home also shows this report when you compose a task. A missing report means the relay has not supplied evidence. It does not imply Supervised access.

Open an existing task in Chats. **This task** shows the mode that the Mac verified for this specific T3 thread. The label can differ from the default for new tasks. Older tasks without a report have no label. Changing a workflow preference cannot change Mac permissions.

Apply [the task access migration](../../prisma/migrations/20261222120000_dearbuild_task_access/migration.sql) before upgrading the web service. It adds two nullable text columns with no backfill or permission grants. The upgrade preflight checks both columns. Keep them during a rollback.

The authenticated Mac sends `x-dearbuild-task-access` on a task-capable poll and on prompt release for a verified task. The server rejects a different or missing mode when the previous turn has a recorded mode. Older relays can still report a heartbeat without the header. Each poll replaces the last report. A read ignores a heartbeat after 45 seconds. An open page shows the last check until it refreshes.

The v3 owner client requests these fields with `x-dearbuild-task-access: v1`. The owner endpoint only uses this header to select response fields. Older clients receive their existing response format. No browser request can authorize a Mac connection.

### Older threads after the Mac switch

The Mac treats a missing permission in an old local receipt as Supervised. It checks the permission again on the T3 thread. The production switch retained these checks. The signed-in owner verified the new default without starting a task.

The [Product selection journey](../../app/%28main%29/dearbuild/owner-product-selection.browser.test.ts) also checks the server independently. An older relay supplied no access report for the approved plan. A simulated relay then requested the next prompt with a Full access report. The handler at `0be6f4144` returned HTTP 200 in the isolated test. The additional server check rejects that request with HTTP 409. It leaves the thread and access columns empty on the pending turn. The same ticket can still release the approved prompt under Supervised access. The test uses disposable PostgreSQL and simulated sign-in.

## Verification

Run the offline fixture with `node --import tsx --test scripts/build/t3-mcp.test.ts`. It uses a disposable loopback service, a simulated browser opener, and a private temporary directory. The installed T3 service check read public discovery metadata only.
