# Context for conversations started in T3

## Owner setup

1. Deploy the web release and its context migration. No connection starts automatically.
2. Open **DearBuild → Work → Context for new T3 chats**.
3. Review the scope. Select **Enable and copy key** on a trusted device. Avoid shared clipboard history.
4. Register **dearbuild** as an HTTP MCP server for the Estio T3 project only. Use `https://estio.co/api/build/context`. Configure the protected `Authorization` header with the prefix `Bearer ` and the copied secret.
5. Clear the clipboard. Never paste the key into chat, a Git checkout, shell history or a configuration file.
6. Start a fresh conversation in a checkout with the updated [project instructions](../../AGENTS.md). Check for a `dearbuild_context` call and cited evidence before edits.
7. Select **Revoke key** in Work to stop further reads. Remove the T3 registration. Previously returned evidence remains in the receiving conversation.

If an agent registers the server, supply the key only through T3's secure secret request. Use the project-scoped MCP server update operation with that secret reference. Never use global registration. If setup is interrupted, refresh the status, revoke the existing key and issue a new one. The owner view cannot recover the original key.

## Scope and limits

A grant lasts 30 days. It covers the owner's private Estio pilot project, including shared evidence and both editions. Each request specifies one edition and a short topic. The tool uses the same subject search, filtered rule citations, open work projection and feature outcomes as DearBuild. It cannot retrieve raw conversations, write records, send messages, grant permissions or run a model.

The server checks the current administrator, account version, project membership, membership generation and chat policy on each call. It rejects browser credentials and other hosts. A concurrent revocation aborts the private read. A lost key grants read access until expiry or revocation.

T3 controls which project may call the tool. A remote bearer request cannot establish the exact local checkout, individual thread or initiator. Use only a trusted project with trusted members and agent providers. Do not configure this connector in an independent project. The tool cannot enforce a first-turn hook on a harness that ignores repository instructions. An unconnected agent must preserve existing constraints.

## Check a new conversation

**Work → Context for new T3 chats** shows whether a key is active. An expiry date alone cannot confirm that a coding tool called DearBuild. In the new T3 conversation, inspect the tool result for the correct edition, feature and citations. A question with no matching feature can still return related thread history. Keep existing constraints when a source is missing.

The local follow-up also reports counts for tasks linked to the matched feature and edition. It omits private prompts, task names and thread identifiers. Earlier Product revisions count separately within the totals. A release request alone cannot establish that an edit shipped.

For **Import video**, compare the approved rule with the sample only when the server has a matching signed check. The check must match the current release, feature revision, edition and decision with its original feedback. After rollback, read again. An inapplicable check must disappear while the approved decision remains.

## Verification

The [phone test](../../app/%28main%29/dearbuild/project-context.browser.test.ts) uses offline Chrome, simulated sign-in, a private PostgreSQL database and the MCP SDK client. It exercises owner key creation, role removal and restoration, delayed stale changes, revocation on an open connection, edition filtering and approved decisions. It keeps the synthetic secret off the system clipboard. Production authorization, project-scoped registration and actual model use need separate acceptance.

The [Library integration test](../../lib/build/library-check.db.test.ts) checks a conflict after one open plan. It repeats the same lookup after a release rollback and after revocation. No real client credential or production measurement is required.
