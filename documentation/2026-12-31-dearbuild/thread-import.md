# Independent T3 conversations in DearBuild

## Reproduction on 31 December

The signed-in owner searched Work with All editions, All statuses, All sources and Latest first. The exact navigation title returned zero matches. The owner list lacked the record. Recent changes had a publication from the source graph. The original implementation commit b88d2a788 is an ancestor of a8580d521. The [navigation checks](../2026-12-31-platform/navigation.md) describe that work.

T3 listed two independent conversations with an agent creator, MCP launch source and no parent. The released scanner skipped both. The parser and request schema rejected both links. Changing the Work filter alone would leave the records absent. External reports require a different permission. Changing the UUID keys in place would break existing readers and revision references.

## Design and review

The T3 list and read contracts supply the source ID, environment link, project, message positions and paging cursors. Keep the existing internal UUID. A separate nullable launch ID uses an owner-scoped unique index. PostgreSQL [unique indexes](https://www.postgresql.org/docs/17/indexes-unique.html) allow existing null values. Replays use [ON CONFLICT](https://www.postgresql.org/docs/17/sql-insert.html). Removing a record removes its private pages and knowledge revisions. Ignore subsequent automatic discovery until explicit addition.

Independent review identified late app binding, full tracking slots, legacy readers, privacy, fragment boundaries and stale titles. The scanner checks independent roots. The server checks app ownership across the project outside its recent chat window. New Mac and browser clients advertise launch support separately. Import and discovery grant no organization permission. The existing app task controls retain their original checks. A project can track 50 live launches per owner plus 10 manual slots independently of the 50 legacy slots. Settled history still requires the existing owner grant.

## Owner workflow

Open Home → Recent T3 work or Work. Search the exact title. Latest first uses T3 activity time. Work links use the real T3 ID in a fragment. Opening a link cannot create a record. Choose **Find or import a thread** on Home to open Work. Use **Refresh T3** to reload saved outcomes and check the Mac. Search for a title, link or ID. Choose **Import T3 thread** for missing work. A link in the search field fills the import form. **Import and open** reuses the saved record. It does not import private messages. The Mac verifies the environment on pasted links. File project work under a single edition only when the evidence supports it.

1. Open Message history and select Import message history. The owner authorizes a private snapshot at one source revision. The relay follows message cursors and joins truncated fragments before redaction. Source changes or oversized messages interrupt import. Retry after refreshing the source. Stop tracking removes the copy. Open in T3 Code for the original.
2. Check the message counts, omissions, first and last pages and source positions. Tool activity and inherited or child records stay in T3. Redaction removes code blocks and common sensitive patterns. It cannot guarantee removal of all personal information. Only the private detail operation returns messages. Work lists, Product, context and model input do not read this archive.
3. For independent agent threads, open **Agent thread outcomes** in Work. Choose **Enable automatic outcomes** once for this owner and project. The Mac uses the existing Sol subscription for selected messages from completed runs. It also checks existing eligible threads. Historical jobs require the separate settled history setting. Pause stops future automatic jobs after current work finishes. Without a project choice, **Analyze outcomes** starts analysis for an individual thread and future runs. During a pause it checks that run only. Changing the account resets the project choice. The bounded prompt can omit details. The launch brief supplies the goal. Only local owner messages can supply decisions. Agent messages never grant approval.
4. Check the reported results in Product. The separate owner link operation accepts an exact commit and references to existing accepted decisions. It checks the release trail and the current journals again on read. A link associates evidence with the record. It creates no rule, task, execution permission or publication.

## Linked conversations and settlement

Home, Work and Chats hide settled conversations by default. Choose **Show settled** to include them. Searching Work or T3 threads also includes settled conversations. Direct links still open them. A finished run can remain open in T3.

Work shows the T3 outcome counts for the selected edition, including linked history. Select **Waiting** to see completed runs awaiting analysis. **Processing** requires a claimed job. **Checking T3** covers metadata checks. Active, paused, manual and failed work have separate filters. **Processed** means the current run has an outcome analysis. The result can contain zero findings. Private message imports have their own status.

Open a record and choose **View in Chats** or **View in Work**. Use **Copy chat link** or **Copy work link** to share a private address. The recipient still needs access. Each conversation uses the same ID in both views.

| Source | Chats | Work |
| --- | --- | --- |
| DearBuild | `#!chats/<chat-id>` | `#!work/chat/<chat-id>` |
| Independent T3 | `#!chats/t3/<t3-id>` | `#!work/<t3-id>` |

DearBuild can create a chat before T3 assigns a launch ID. An independent thread has no writable DearBuild conversation. The separate routes prevent a UUID from opening the wrong record. Open **Chats → T3 threads** to read imported messages. Manage private history in Work. A direct link cannot create a chat or authorize an import.

For a finished independent launch, select **Settle in T3** in Work. Confirm the named thread separately. The owner request binds the inventory version and the saved record revision. The relay checks the project, environment, current run and descendants. Unfinished children, protected work, changed details and incomplete scans stop settlement. The relay never changes a child. A one-use check precedes the action. The relay reads the result again. Check T3 manually if confirmation fails. Reopen an independent launch in T3 Code.

The web service and Mac relay must both support launch settlement. An older relay cannot receive this instruction. The follow-up needs no new database migration. Keep existing task settlement and publication checks in force.

## Release and verification

Apply the additive migration through the canonical web release. Follow the [idle Mac upgrade](../2026-12-21-dearbuild/relay-rollout.md). Keep the previous launcher. Confirm the accepted build, verified grant, queue, bundle digest, fresh HTTP heartbeat and both signed-in records. Do not roll back to a reader that treats launch rows as user UUIDs.

Focused tests cover real PostgreSQL and browser sessions with synthetic data. See [the import journey](../../app/%28main%29/dearbuild/thread-import.browser.test.ts), [the relay checks](../../scripts/build/thread-import.test.ts), [settled history](../../app/%28main%29/dearbuild/thread-history.browser.test.ts) and [Product delivery](../../app/%28main%29/dearbuild/outcome-delivery.browser.test.ts). No private messages, launch IDs or owner records belong in this document.


## Production recovery and follow-up

The accepted web build 2d3c85af7 applied the launch import migration. The first signed-in scan after the relay upgrade still missed both navigation and import work. The T3 tool returned a Markdown link with literal colons. The desktop project listing used an HTTPS link with percent-encoded colons. The corrected relay recognizes only those two encoded separators on an otherwise valid launch ID. The [desktop link test](../../scripts/build/thread-import.test.ts) checks discovery and detail reads and rejects nested encoding, path suffixes and foreign hosts.

The corrected relay passed idle preflight against the accepted build. The bundle differed only in link parsing. A fresh heartbeat and a signed-in scan confirmed both titles. Home and Work used source activity order. With All editions, All statuses, All sources and Latest first, each title returned one record. After refresh and a second scan, the original still opened under its exact title. The initial import matched 57 source positions and roles across three pages with zero omissions. The private snapshot covered the original run through position 653. After the handoff reply, a new snapshot matched all 59 positions and roles through position 656. Subsequent messages require a new snapshot.

Work showed two existing revision 2 approvals and independent publication evidence for b88d2a788 in a8580d521. Product linked both navigation reports to message 567. The analysis used partial evidence. The source archive remained private. The improvement thread linked its own change d186811aa to 2d3c85af7.

The follow-up migration adds a nullable owner setting. Old clients retain their original response. New clients use the v2 Work sync header. The relay continues to use the same v1 protocol. Verify a new project choice, pause, replay and owner boundaries before turning on automatic outcomes. Never enable private message import through this setting.

## Review one conversation in Work

Open a T3 record in Work. The page shows the current task, the next action, message counts, analysis progress, Product coverage and follow-ups. Older reports can lack a total. A new T3 run can make the last report stale.

### Finish and leave the page

Choose **Finish & settle** for a finished independent T3 conversation. Confirm the title and the analysis allowance. Wait for the request to reach DearBuild. You can then leave the page. The Mac verifies the selected run, project, thread family and current T3 state. If T3 confirms settlement, Work hides the record from active lists. Search and the original link still find it. Background analysis can then run without an open browser.

* **Settle only** skips the new analysis allowance. Existing automatic settings stay unchanged. A completed report does not require another analysis.
* **Process next** gives this conversation priority over routine analysis. The current call can finish. You can process the thread without settling it. Use the pause action to prevent further sections. A running section can still finish.
* **Refresh T3** includes the selected tracked conversation in the next scan, even outside the first 50. It cannot settle a conversation or grant model access. Check the Mac connection if live updates are unavailable.
* **Analyze one section** offers a single call instead. Select **Check full conversation** there to start checking an older report. The latest section runs first. Continue earlier sections with **Analyze next section** or authorize a background pass.

The Mac uses Sol through the owner's subscription. Background processing can use up to eight calls per confirmation. It can stop earlier after completion, a changed source or an error. Each section needs a separate claim. A lost model response cannot trigger an automatic retry. A paused or incomplete result stays visible in Work. Select **Process next** again if more sections remain. Settlement can change the source timestamp and require a fresh pass. Product uses the final validated report. An analysis cannot approve guidance, verify a release or save a private archive.

### Read the result

* **Conversation** counts local messages in one conversation. The count includes replies and progress updates, incoming agent messages and system entries. T3 activity positions include tools and can have gaps. They are not message counts. Child and inherited conversations are outside this record.
* **Analysis** shows how many eligible messages reached the model and how many sections finished. The Mac joins fragments before redaction. The model receives the launch brief, eligible owner messages and assistant replies. Incoming notices can identify possible release references locally. They cannot establish owner intent or authorize actions.
* **Product** checks the same private, edition-scoped reports that Product reads. Select **Source** to check a citation or open the topic in Product. A report can be current, combined with another, kept in history, awaiting another analysis or unavailable. A matching topic alone cannot prove that Product used this report. An idea or plan is not delivered work.
* **Next steps** contains possible missing work. Mark an item resolved, dismiss it or restore it. A changed suggestion reappears. Create a follow-up to edit an unsent draft. Independent T3 conversations stay read-only in Chats.
* **Release history** groups edits by publication. Check each release against the current deployment. Confirm a suggested revision or enter an exact implementation commit to link it. A message mentioning deployment is insufficient. Approved decisions retain their existing identities and require a current journal entry.
* **Message history** remains optional and private. Expanding it requests only the selected page of the saved archive. A new T3 run can make a previous copy stale. The Product projection never reads the archive.

### What the counts mean

A completed count measures input coverage. It cannot certify that a model found every fact. Work shows missing source messages separately from a shortened summary. The summary can show 12 decisions, 10 milestones and six open items. Filling any of these lists does not mean outcomes are missing. Older reports used one warning for all these cases. Select **Process next** to recheck one of those reports without settling it.

Each section has a 64,000-byte prompt, a 64,000-byte response budget and room for up to 128 structured outcomes. The server combines validated sections in one owner-scoped record. It keeps earlier outcomes and their source dates when another section arrives. A later call receives the checkpoint without the earlier outcome text. It cannot displace earlier reports to fit the relay response. A rejected or interrupted pass must not look complete. Product withholds an unfinished revision until its final section passes validation.

Work checks each report against its exact Product citation or history entry. Work counts matching reports that need review and identifies them separately. Conflicts and pending corrections do not become confirmed facts. In Product, **Earlier reports** shows topics that an earlier completed analysis identified and the latest one omitted. These are historical sources only. A change to the selected edition or the owner's access still restricts the results.

### Deployment and checks

Apply the thread review, background and outcome sections migrations with the web release. After acceptance, update the idle Mac relay. The relay negotiates coverage, background analysis and v2 settlement separately. A legacy relay cannot receive a combined finish request. Legacy clients cannot resume a section. A continuation requires a current owner, revision, source fingerprint and section number. No raw messages go into a checkpoint.

The [review journey](../../app/%28main%29/dearbuild/thread-review.browser.test.ts) exercises a legacy upgrade, a lost result, an interrupted section, replay, a changed fingerprint, a 240-outcome Product read spanning two sections, resolution, dismissal and a changed suggestion. The [release journey](../../app/%28main%29/dearbuild/thread-releases.browser.test.ts) checks rollback, private history and duplicate links. The [relay tests](../../scripts/build/thread-knowledge.test.ts) inspect synthetic outbound prompts and split messages. These tests use no live conversation or model allowance.


The [finish test](../../app/%28main%29/dearbuild/thread-finish.browser.test.ts) checks both thread ID formats, stale confirmations, older relays, a full scan window and completion after closing the phone page. The [background test](../../app/%28main%29/dearbuild/thread-background.browser.test.ts) checks priority, revocation, pausing, a lost response, the call limit and final Product visibility. These checks use synthetic conversations and model receipts.
