# Context for conversations started in T3

## Connected Mac

Full access lets DearBuild start T3 tasks. The reverse connection lets Estio project agents read private guidance. It has a separate 30-day grant. Revoking the grant leaves the task connection intact.

1. Open **DearBuild → Work → Context for new T3 chats**.
2. Select **Connect this Mac**. This option appears when the linked Mac reports a prepared reader and there is no active grant.
3. Check the expiry date. Start a fresh T3 conversation in the Estio project. Check for a `dearbuild_context` result with a relevant citation.
4. To stop further reads, select **Revoke Mac access**. If the Mac is offline, the same control reads **Revoke key**. Earlier chat messages remain.

If the Mac changes during setup, refresh the status before connecting. The status shows permission. Only a fresh lookup proves the client works. An existing grant must be revoked or expire before reconnecting.

The reader can still use an active grant when the relay stops sending updates. In that case, Work shows saved status. Open **Context for new T3 chats** to preview or revoke access. Reconnect before you set up new access.

### Check a topic without a model request

For deployment questions, check **Playbook → Release preferences**. Preview **Deployment safety** or **Mac disk cleanup** in each edition. The [shared guidance](../../lib/build/release-preferences.ts) covers the release keeper, live previews, cost and cleanup. It also appears in relevant Ask AI questions and plans. It never grants permission to deploy, spend or remove files. Keep run timings and incident reports in [release evidence](../2027-01-02/release-timing.md).

For a Studio topic, check **Project guidance · Studio navigation** in both editions. A Studio feature match also includes this [shared preference](../ui-design-principles.md). It appears before reported history. It does not count as a signed Product decision or a matching historical outcome.

1. Open **Work → Context for new T3 chats** with an active grant.
2. Select an edition. Enter a short subject such as **Notification routing**. Omit links and personal information.
3. Select **Preview context**. Read the product match, approved guidance and reported history separately.
4. Open **Full response for T3** to inspect exact text, warnings and citations.
5. Change the edition and repeat the check. A source can describe both editions while its read permission covers only one.

The owner preview uses the same server lookup as the project reader. It checks the current grant and never sends the question to a model. It does not test the Mac or confirm that an agent used the result. A new search can return different evidence after a release, rollback or source change. Refresh to detect access changes from another session. A displayed preview clears after five minutes or at grant expiry, whichever comes first.

### Check a tracked T3 conversation

1. Open **Work**. Select a tracked conversation that you started in T3.
2. Expand **DearBuild context**. Check the run number and edition.
3. Select **Check T3 status** to update an older snapshot.

**Context returned** means T3 recorded a response with product or history material. **No match** means the reader returned no subject or related outcomes. **Unconfirmed** means no successful lookup was identifiable in the checked activity. **Not checked** means the snapshot has no check. A response cannot establish that the agent followed it. Revoking the reader blocks new lookups. A previously recorded result can still appear.

During a tracked status read, the Mac checks up to 100 recent activity items with one character of text per item. It can read up to three local DearBuild tool results from the latest run, each limited to 20,000 characters. For each edition it reports the newest recognizable response. Older calls, delegated work and incomplete items can escape the check. It sends only the run number, coverage flag and edition results with the snapshot. The receipt adds no topic, response text or tool ID. This check is separate from thread analysis.

#### Retaining a lookup during a busy run

Work can keep a response from an earlier check of the same run. The owner, account, thread, environment, run number and start time must match. A newer response replaces the earlier result for that edition, including **No match**. A check can reach the end of available activity without seeing a previous lookup. Work marks the combined result as partial when it retains an earlier observation. A missing or ambiguous start time, rollback or new run prevents carryover. The stored record contains no search text or result body.

When a phone and desktop check the same status, the second view reads the latest saved list after a conflict. It never repeats the command. An edit or removal still needs the current revision.

### One-time installation

Deploy the web change and the nullable reader column first. Follow the [Mac upgrade procedure](../2026-12-21-dearbuild/relay-rollout.md) under owner authorization. Use a single private Mac account and a trusted T3 project.

1. Compile `swiftc -parse-as-library scripts/build/mac-context.swift -o <private-directory>/dearbuild-context` on the Mac. Use a private directory outside the checkout with mode 0700. Keep the executable at mode 0700. Verify the signature and installed digest.
2. Run the installed reader with `--prepare` once. It creates or reuses a random credential in the login Keychain. It prints only the public verifier. Set `DEARBUILD_MAC_CONTEXT_ID` on the Full access relay to that verifier. Never use an OAuth token or the relay secret.
3. Verify the new relay against the live build. Switch only while idle. The relay reports the verifier on authenticated project polls. Each new poll replaces the previous offer. An offer expires after 45 seconds. It gives no read permission on its own.
4. After the owner connects in Work, register the executable as a local stdio MCP server named `dearbuild` for the Estio project only. Use its absolute path with no arguments, environment secrets or HTTP headers. Never register it globally.
5. Check a fresh read as described above. For removal, revoke in Work first. Remove the project registration and disable the offer on the next idle relay update. Reconnecting with the same installation reauthorizes that reader. Replace the Keychain item and verifier before reconnecting if compromise is suspected.

The production binary sends requests only to the Estio context endpoint. It refuses redirects. The operating system account is a trust boundary. Other programs running as this Mac user could invoke the installed reader. The project registration controls where T3 offers the tool. It cannot isolate untrusted local code running under the same account.

The [Mac test](../../app/%28main%29/dearbuild/mac-context.browser.test.ts) compiles a separate fixture with a loopback URL and a synthetic key. It checks stale and replacement offers, phone approval without a clipboard, a cited rule over stdio, redirect refusal and revocation from a fresh desktop session. It does not access the login Keychain.

## Manual setup

1. Deploy the web release and its context migration. No connection starts automatically.
2. Open **DearBuild → Work → Context for new T3 chats**.
3. Review the scope. Select **Enable and copy key** on a trusted device. Avoid shared clipboard history.
4. Register **dearbuild** as an HTTP MCP server for the Estio T3 project only. Use `https://estio.co/api/build/context`. Configure the protected `Authorization` header with the prefix `Bearer ` and the copied secret.
5. Clear the clipboard. Never paste the key into chat, a Git checkout, shell history or a configuration file.
6. Start a fresh conversation in a checkout with the updated [project instructions](../../AGENTS.md). Check for a `dearbuild_context` call and cited evidence before edits.
7. Select **Revoke key** in Work to stop further reads. Remove the T3 registration. Previously returned evidence remains in the receiving conversation.

For manual HTTP registration by an agent, supply the key only through T3's secure secret request. Use the project-scoped MCP server update operation with that secret reference. Never use global registration. If setup is interrupted, refresh the status, revoke the existing key and issue a new one. The owner view cannot recover the original key.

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

### First request from an older checkout

The Mac reader includes a fixed lookup instruction in its MCP initialization response. A client that supports MCP instructions can see when to call the tool even in an older checkout. It must still choose to call the tool. A tool listing alone does not establish that a model read the evidence.

On 26 December, the signed-in phone layout on `f5a6fa65d` showed no active grant. **Work → View outcomes in Product** opened six topics from the account approval thread. The notification topic showed the cited provider replacement. **Pages & backend** led to the notification page, the mail module and the delivery table. These were UI checks only.

In a separate local check, the installed Codex CLI 0.177.3 used an empty home, a blank repository and a loopback model simulator. The original first request included the read tool without a timing instruction. The updated request included the instruction in the DearBuild tool namespace. It contained neither the private rule nor the credential. Two fresh read-only conversations retrieved the test rule through explicit tool calls. Revocation in a second browser session blocked the next call. The [Mac browser test](../../app/%28main%29/dearbuild/mac-context.browser.test.ts) checks the initialization contract. Live T3 behavior and login Keychain access still require a connected Mac.
