# Manage project work

Open **Work**. Use **List** for the most recent updates or **Board** to group those tasks by status. Search by title, task ID or status. Use the source and status filters together. Expand a row to see the actions for that conversation.

## Where the records come from

- **DearBuild** shows tasks and conversations created in the app. A linked T3 status updates the same row. The original task ID identifies each conversation, even if several requests have the same title.
- **T3 Code** shows user-created conversations in the connected project. Open Work once to register the owner. The idle relay checks approximately every minute. A busy or disconnected Mac can delay discovery. Work refreshes while visible. Use **Find older T3 thread** for an older conversation or to restore one you stopped tracking.
- **Build** shows existing build results, proposals and blockers. These have their own records. A shared title alone cannot connect them to a T3 conversation.

New T3 records belong to the project. Changing the edition does not hide shared records. Previously filed editions stay intact. The optional follow-up draft needs an edition because guidance and execution depend on the target app. It starts a separate draft and carries only the saved next step and thread ID. No prompt is sent by discovery or settlement.

**Recent changes** sits below the pipeline. It shows three recent results by default. Choose a thread to see its earlier commits and checks. The history groups work by permanent task ID before pagination. Independent releases remain separate when no verified task link exists. An excluded or restored commit uses the time of the inclusion change.

## Settle one conversation

1. Expand the completed conversation.
2. Select **Close and settle** or **Settle in T3**.
3. Select **Confirm settlement**.
4. Check for **T3 confirmed the change** and **Settled in T3**.

For an uncertain plan that another published task completed, select **Link published replacement**. Select the matching commit. Confirm settlement. The original delivery stays unconfirmed. DearBuild never resends it.

Use **Reopen in T3** and **Confirm reopen** to return the conversation to T3's open list. A closed implementation stays closed.

## Limits and safety

The relay checks up to 2,000 project entries per scan. Each scan can discover 20 recent eligible roots. Work holds up to 50 externally tracked conversations and checks up to 30 recent app links. Older app chats remain available through Chats. The relay excludes child, archived and read-only conversations. It sends metadata to the owner workspace. Messages stay in T3. Removing a tracked thread deletes its note. Automatic discovery respects the removal.

A completed run alone proves no release. Automatic settlement requires enrollment, matching edit, verification and push receipts, and current publication evidence for a separate release. The Mac rechecks identity, idle state and protection. Manual organization stops if it finds child threads. Use the task workflow for delegated work. A lost reply triggers a status check. A new attempt requires a new owner action.

## Rollout

Apply the project thread migration after BuildThreadSync. It permits project scope on tracked rows and stores ignored IDs. No additional Mac installation is needed for a relay that supports thread sync. Keep the project-aware reader on rollback once shared rows exist. An older edition-only reader cannot parse project rows. Preserve notes and removal preferences.

The phone and desktop fixtures use real handlers with disposable PostgreSQL and simulated authorization. The earlier live settlement test used the signed-in Work panel before the layout change.
