# Shared approved Knowledge reader

Ask AI and the companion's approved Knowledge tools use `studio.studio_knowledge_read(location, subject, tool, input, audience)`. Its v2 branch reads approved current Statements. It returns section IDs and revision numbers for citations. Only a registered project learning run can use the companion’s `read_code` tool. It reads a redacted committed snapshot on the paired Mac.

- **Audience.** `owner` returns evidence references and saved citation quotes. `public` returns an empty outline and search, and refuses section and source reads. Public pages serve Website publications.
- **Ask AI.** The subject panel's **Ask** tab calls `studio_ask_knowledge`, which runs the single Knowledge agent on the owner's Mac. The reply cites sections by id, and `studio_read_knowledge_answer` keeps only ids that are approved sections of the subject. **Paste & setup** keeps the earlier conversation for pasting a source, thread learning and setup, so the old Ask AI contract stays until those move to the agent (Phase 4).
- **Video and script research.** `studio_our_business_context` now adds an `outline` read through the owner reader for the authorized Location, next to the Our business summary and brief.
## Connect a coding agent

1. Open a Knowledge subject's **Settings** with your own Location admin account.
2. Select **Coding agent access**, then **Manage access** and **Create grant**.
3. Create a local file owned by your account. Set its permissions to `0600`.
4. Copy the token from the dialog. Paste it into the file as its only line. Keep the file outside the repository.
5. Configure a stdio MCP server in your coding client. Use the script and installed `tsx` from your Estio checkout. Use the HTTPS origin where you created the grant.

For a client that accepts TOML MCP configuration, use this form. Replace the three paths and the origin.

```toml
[mcp_servers.estio_knowledge]
command = "/absolute/Estio/node_modules/.bin/tsx"
args = ["/absolute/Estio/scripts/knowledge-mcp.ts"]

[mcp_servers.estio_knowledge.env]
KNOWLEDGE_READER_ORIGIN = "https://studio.example.com"
KNOWLEDGE_READER_TOKEN_FILE = "/absolute/private/knowledge-reader.token"
```

The client opens the grant file on each tool call. Update that file after rotation. The previous token stops working when rotation succeeds. Revoke the grant from the same settings dialog to stop access. Grants expire after 24 hours. Each subject uses a separate grant. Keep tokens out of prompts, configuration values, command arguments, and URLs.

The four tools are `read_overview`, `read_topic`, `search_decisions`, and `read_citation`. The overview lists child topics and pages of approved Statements across the subject. Topic reads list direct children and Statements. Pass a page's `nextTopicId` or `nextStatementId` back as its corresponding `after` field. Search returns up to eight decisions and reasons from the scoped lexical reader. Open a saved citation with its exact `statementId`, `revision`, and `evidenceId`.

The grant binds your account, current Location membership, app edition, Location, and subject. Every server read checks current admin access and evidence visibility. The reader shares approved Statements supported by Location-visible citations. It uses saved quotes and verified citation positions, including retained quotes whose originals are gone. Your coding client may send the material it reads to its model provider. The MCP client needs no database connection or project checkout access.

## Search evaluation

Run `scripts/knowledge-search-quality.ts phase2` against the seeded disposable database to score grouped lexical queries. This internal command uses `DIRECT_URL`. Agent evaluation uses the same scoped MCP settings above. Set `AGENT_REPLAY` to score an existing event capture without starting a provider or connecting to a database. Both the earlier search event name and the current decision search event name work in replay.
