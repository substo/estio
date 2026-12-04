# Knowledge agent pasted-text pilot

Phase 1 ran on the paired Mac using the installed Codex CLI 0.172.0 and Claude Code 2.1.334 subscription logins. The disposable PostgreSQL 17 fixture used a fictional Orchard Guide subject with approved takeaways in Frost alerts, Calendar subscriptions and Account access. Soil tests started empty. The fixture seeded the Ask AI tool handoff, exercised the production companion handler and authenticated command parser, and checked the stored Updates with both real CLIs. Its transport stayed in the local test process.

## Acceptance

| Provider | Case | Proposal | Input tokens | Cache-read tokens | Output tokens | Wall time |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Codex | Duplicate | No change. Exact match. | 105,650 | 94,720 | 517 | 22.1 s |
| Codex | Correction | Revise Frost alerts. 2°C → 3°C. | 124,285 | 102,784 | 701 | 27.2 s |
| Codex | New fact | Insert 24-hour mute in Frost alerts. | 147,202 | 118,144 | 778 | 28.8 s |
| Codex | Empty branch | Insert soil pH comparison in Soil tests. | 117,045 | 107,392 | 662 | 25.3 s |
| Claude | Duplicate | Corroborate Frost alerts. Text unchanged. | 63,095 | 51,756 | 2,966 | 19.9 s |
| Claude | Correction | Revise Frost alerts. 2°C → 3°C. | 51,369 | 45,934 | 2,217 | 14.9 s |
| Claude | New fact | Insert 24-hour mute in Frost alerts. | 54,268 | 48,028 | 2,690 | 18.3 s |
| Claude | Empty branch | Insert soil pH comparison in Soil tests. | 49,386 | 44,840 | 1,938 | 14.0 s |

Input and cache-read counts are cumulative across each session's model turns. Wall time includes native readiness and the tool round trips, up to return from the companion job handler. These counts describe the provider run and do not estimate billing.

PostgreSQL assertions verified the empty-branch count, subject-wide search, a cross-Location denial, stale base rejection, the unchanged replay returning the original job and Library record, and atomic publication only by a valid lease. A Keep command applied the precise fixture revision. The existing reading-level suite verifies the sequential cascade. The live subscription cases did not exercise every structural operation or publish derived levels.

The desktop and mobile captures render the in-place component with the successful Codex fixture's revision and insertion. The fixture is fictional and the screenshots contain sample data only.

![In-place revision and insertion on desktop](images/knowledge-agent-pilot/review-cards.png)

![In-place revision and insertion on mobile](images/knowledge-agent-pilot/review-cards-mobile.png)

## CLI isolation

Both adapters use a fresh, empty working directory and the existing credential-free child environment allowlist with native subscription login. The stdio shim gets a private Unix socket path. The companion broker retains the device token and lease-bound run capability. The registry declares only `list_outline`, `search_knowledge`, `read_section`, `read_source_chunk`, `propose_change` and `complete_intake`. The MCP server advertises no resources, prompts or other services. An installed CLI version outside the verified pair is ineligible for this pilot. The bundled procedure is [skill.md](../lib/studio/knowledge-agent/skill.md).

**Claude Code 2.1.334.** `-p --output-format stream-json --verbose --restricted --tools "" --allowedTools <six fully qualified MCP tool names> --permission-mode dontAsk --permission-prompts none --strict-mcp-config --mcp-config <only Knowledge> --setting-sources "" --no-session-persistence --disable-slash-commands --no-chrome --settings '{"disableAllHooks":true,"autoMemoryEnabled":false}' --system-prompt <versioned skill>`. Every successful fixture's init event showed exactly those six tools, one connected dynamic Knowledge server and zero skills. The native runtime reports built-in plugins, which supplied no tools in these runs. The adapter rejects extra or missing tools, skills, or servers before committing the run.

**Codex CLI 0.172.0.** `exec --ignore-user-config --ignore-rules --ephemeral --skip-git-repo-check --sandbox read-only --json`, with OpenAI as the model provider, forced ChatGPT login, `approval_policy="never"`, `web_search="disabled"` and the skill as `developer_instructions`. The adapter turns off `shell_tool`, `unified_exec`, `shell_snapshot`, `view_image`, `image_generation`, `apps`, `plugins`, `hooks`, `multi_agent`, `multi_agent_v2`, `code_mode`, `skill_search`, `skill_mcp_dependency_install`, `sleep_tool` and `goals`, and turns on `skip_host_skill_discovery`. Its sole configured MCP server is required, with `enabled_tools` set to the six registered names and `default_tools_approval_mode="approve"` scoped to that server. A loopback model-request capture with the same tool profile showed the Knowledge namespace, three native MCP resource wrappers and the native input-request stub. The broker supplies no resources or templates, and `exec` has no interactive approval or input host. The request contained no shell, image-read, web, local-file or other MCP namespace. The live event checks reject unexpected tool item types and non-Knowledge tool calls.

## Verification

Run the SQL suite with `PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8 bash scripts/test-studio-ai-routing.sh`. Set `STUDIO_KB_AGENT_LIVE=1` for the real subscription cases. The focused TypeScript check found no diagnostics in touched files and reported existing diagnostics in imported modules. Signed-in production acceptance belongs to the release orchestrator.
