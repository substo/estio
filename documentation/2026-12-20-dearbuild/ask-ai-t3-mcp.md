# Ask AI connection to local T3 Code

Run the Ask AI command with `--connect` on the Mac that runs T3 Code. Review the browser consent page. Approve both `orchestration:read` and `orchestration:operate` to connect. Denial or timeout leaves any saved credential in place.

The client reads the origin from the private `~/.t3/userdata/server-runtime.json` file. It accepts a numeric `127.0.0.1` HTTP origin and verifies both OAuth discovery documents. It registers a public OAuth client, uses S256 PKCE, and checks state and issuer on an ephemeral loopback callback. It binds the authorization and token requests to the `/mcp` resource. [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) · [OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252.html)

## Command integration

Pass the same absolute private state directory to `connectT3(directory)` and `openT3(directory)`. The client stores `t3-mcp-oauth.json` in this directory through the worker storage helpers. The directory uses mode 0700 and the credential uses mode 0600. Keep it outside the repository. The file contains a bearer token bound to the discovered origin and an expiry time. It contains no authorization code, PKCE verifier, or browser session credential.

Call `connectT3` from the explicit `--connect` command path. Call `openT3` during normal work. If the origin changes or the token expires or is rejected, run `--connect` again. The authorization server advertises the authorization-code grant only, so the client requires fresh consent for a replacement.

The MCP client initializes a Streamable HTTP session and accepts JSON or server-sent events. It returns only `structuredContent` from successful tool results. Close the connection in a `finally` block. Normal tool calls have a 10-second deadline. `t3_thread_wait` has a 55-second deadline. When a call times out, check the operation's status before retrying. [MCP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

The allowlist contains `t3_project_list`, `t3_thread_list`, `t3_thread_launch`, `t3_thread_read`, `t3_thread_configure`, `t3_thread_send`, `t3_thread_wait`, and `orchestrator_capabilities`. The caller verifies the project and thread for each operation. Authorization for the connection alone grants no permission to send a specific message. Only new [owner tasks](ask-ai-tasks.md) use configuration to select a model and reasoning effort. T3 preserves the existing permission mode.

## Verification

Run the offline fixture with `node --import tsx --test scripts/build/t3-mcp.test.ts`. It uses a disposable loopback service, a simulated browser opener, and a private temporary directory. The installed T3 service check read public discovery metadata only.
