# Manage project work

Open **Work**. Use **List** for the most recent updates or **Board** to group those tasks by status. Search by title, task ID or status. Use the source and status filters together. Select a T3 Code row to open its full thread overview. **Back to Work** restores the list or board and its filters.

## Where the records come from

- **DearBuild** shows tasks and conversations created in the app. A linked T3 status updates the same row. The original task ID identifies each conversation, even if several requests have the same title.
- **T3 Code** shows user-created conversations in the connected project. Open Work once to register the owner. The idle relay checks approximately every minute. A busy or disconnected Mac can delay discovery. Work refreshes while visible. Use **Find older T3 thread** for an older conversation or to restore one you stopped tracking.
- **Build** shows existing build results, proposals and blockers. These have their own records. A shared title alone cannot connect them to a T3 conversation.

New T3 records belong to the project. Changing the edition does not hide shared records. Previously filed editions stay intact. The optional follow-up draft needs an edition because guidance and execution depend on the target app. It starts a separate draft with the next step and thread ID. When the summary is current, the draft also includes a bounded excerpt for review. The owner chooses whether to send it.

## Automatic thread analysis

For imported T3 conversations, open **Work** and select a title. The Mac processes the existing backlog and new completed conversations while idle. The owner does not have to open each conversation. Read the goal, decisions and reasons, reported progress and open questions. Search Work for a decision or its reason. Follow-ups count direct web and mobile owner messages after the first. T3 runs also include automation. The timeline shows up to 12 recent runs after a metadata update.

The relay checks project membership and the current owner. It reads local owner messages and completed assistant responses. It excludes inherited content, tools, agent handoffs and child conversations. It removes common tokens, URLs, email addresses and fenced code. Redaction is best effort. Selected text goes to the ChatGPT subscription through a read-only Codex invocation on the Mac. The relay uses Sol 6.2 low. It sends a structured summary to DearBuild without a transcript. It never writes to the T3 conversation.

The Mac scans up to 20 pages and sends at most 64,000 bytes in a model request. The page labels shortened history. Message numbers refer to T3 positions. The validator checks that each decision cites a supplied owner message. It cannot prove the interpretation correct. An analysis is private reference material. It cannot approve a Playbook rule, confirm a release or close a task.

An unchanged completed run count reuses the saved result. A new completed run replaces the previous summary after validation. If analysis fails, the previous result remains marked as earlier. **Retry analysis** requests a fresh check. Lost replies never start another paid attempt automatically. A long analysis can delay the next relay poll. Rollback or replacement at the same run count may require additional investigation.

**Recent changes** sits below the pipeline. It shows three recent results by default. Choose a thread to see its earlier commits and checks. The history groups work by permanent task ID before pagination. Independent releases remain separate when no verified task link exists. An excluded or restored commit uses the time of the inclusion change.

## Settle one conversation

1. Expand the completed conversation.
2. Select **Close and settle** or **Settle in T3**.
3. Select **Confirm settlement**.
4. Check for **T3 confirmed the change** and **Settled in T3**.

### If another task delivered the same change

1. Open the unconfirmed plan in **Home → Needs you** or **Chats**.
2. Select **Review delivery in Work**. Wait for the status check.
3. Select **Link published replacement** if the option appears. Check the task title and commit in the same edition.
4. Select the change that completed the original request. If none matches, select **Cancel**.
5. Select **Confirm settlement** only when the replacement covers the original request. Check for **Replaced by** and the commit.

Opening the review does not send the plan again. The original delivery stays unconfirmed. If the Mac cannot confirm the thread or the release, keep the plan open.

Use **Reopen in T3** and **Confirm reopen** to return the conversation to T3's open list. A closed implementation stays closed.

## Limits and safety

The relay checks up to 2,000 project entries per scan. Each scan can discover 20 recent eligible roots. Work checks up to 50 external conversations and 30 recent app links in its live scan. The saved history can contain more conversations. Older app chats remain available through Chats. The relay excludes child, archived and read-only conversations. Discovery sends metadata. The separate analysis step processes selected messages as described above. Removing a tracked thread deletes its note and summary. Automatic discovery respects the removal.

A completed run alone proves no release. Automatic settlement requires enrollment, matching edit, verification and push receipts, and current publication evidence for a separate release. The Mac rechecks identity, idle state and protection. Manual organization stops if it finds child threads. Use the task workflow for delegated work. A lost reply triggers a status check. A new attempt requires a new owner action.

## Rollout

Apply `20261224180000_dearbuild_thread_knowledge` after the project thread migration. It adds two nullable columns. Install the matching relay after the web release. Verify subscription readiness under the service environment. Only relays advertising analysis support and an admitted Sol low route can claim summaries. Older relays continue metadata checks. On rollback restore the previous relay first and keep both columns.

Apply the project thread migration after BuildThreadSync. It permits project scope on tracked rows and stores ignored IDs. No additional Mac installation is needed for a relay that supports thread sync. Keep the project-aware reader on rollback once shared rows exist. An older edition-only reader cannot parse project rows. Preserve notes and removal preferences.

The phone and desktop fixtures use real handlers with disposable PostgreSQL and simulated authorization. The earlier live settlement test used the signed-in Work panel before the layout change.

## Find past decisions in Product and Ask AI

Search **Product** for a topic, provider or decision. You can also select **Find related decisions in Product** in Work. An exact title search includes the thread's goal, decisions, reasons and progress. Matching titles do not merge records. Each result links to the original conversation and gives the message position. These private results leave the confirmed catalog and approved Playbook unchanged.

Start a question or plan in DearBuild. Expand **Related thread history** to inspect possible sources. Search and preview run locally on the owner's eligible summaries. The draft stays in the browser until you send it. At delivery, the server checks the owner, account, project and edition again. It selects relevant evidence from the latest completed analysis. No additional model runs for retrieval.

- For summaries without a feature outcome, DearBuild keeps later decisions and progress with each matching excerpt. It groups citations from up to six threads within 3,200 characters. If related evidence is unsafe or too large, the reader gets a warning instead of a partial decision. Older long summaries still need feature analysis.
- Approved guidance and the owner request take priority. Delivery can omit preview items if the evidence changes or space runs out.
- Matches use words, common variants and selected feature names. Details omitted during analysis cannot be found through this search. Progress describes a report. It does not confirm deployment.
- Project summaries can appear in either edition. Edition-specific records stay in that edition. Pending checks, incomplete runs and failed analyses cannot supply context. Removing a tracked thread removes it from future reads. Earlier delivered prompts remain in T3.
- This covers analyzed T3 imports and new requests through DearBuild. Starting directly in T3 bypasses DearBuild's first prompt. Follow-ups keep their existing conversation. Reopen Product for a fresh read after a new analysis.

## Which decision is current?

An analysis date tells you when the Mac processed the conversation. It gives no priority to the result. Search ranks matching excerpts by relevance. For equal scores, it uses the source message update time when available. Older summaries use the recorded thread update time. Product labels this fallback. A later edit to a conversation can be unrelated to the decision.

Each tracked conversation has its own summary. A newer completed run can replace that summary. A lower run count or an earlier source snapshot cannot replace it. A rollback with fewer runs needs investigation. The original conversation remains in T3. Search never overwrites an approved rule or a different conversation.

The Mac gets dates from T3 for newly analyzed messages. It asks the model to preserve explicit replacements and report unresolved conflicts. Ask AI must check the scope and ask before acting on unresolved conflicts. Neither search rank nor a later timestamp proves that the owner changed a rule.

Discovery looks for up to 20 untracked, unsettled user conversations per scan. Each owner has 50 live tracking slots per project. With [settled history enabled](../2026-12-26-dearbuild/feature-outcomes.md#history-limits-and-operation), a completed project conversation can move to history when new work needs a slot. The move preserves the saved analysis without running the model again.
