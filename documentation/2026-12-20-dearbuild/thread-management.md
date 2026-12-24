# Manage T3 conversations in DearBuild

Open **Work → Tasks from T3 Code**. Select the edition and wait for the Mac check.

- Open **Recent T3 conversations**. Choose **Track in Estio** or **Track in Substo**. For an older conversation, paste its T3 link or ID.
- Use **Resume** to open an active DearBuild chat. For a conversation started in T3, use **Open in T3 Code**. **Draft follow-up plan** starts a separate draft from the saved next step and thread ID. It sends nothing.
- Choose **Close and settle** or **Settle in T3** for an eligible result. Choose **Confirm settlement**. Check for **T3 confirmed the change** and **Settled in T3**.
- If an earlier planning request has uncertain delivery, first verify that another published task completed the same request. Choose **Link published replacement**. Select its commit. Confirm settlement. The original delivery stays unconfirmed. DearBuild never resends it.
- Use **Reopen in T3** and **Confirm reopen** to return the conversation to T3's open list. A closed implementation stays closed.

## Limits and safety

The visible panel checks the project about once a minute. It pauses while confirmation is open. Refresh T3 requests a new inventory. Discovery includes up to 20 recent eligible user conversations. The panel checks up to 50 tracked records and the latest 30 linked app conversations. The relay scans at most 2,000 project entries. It sends titles and status metadata to the owner workspace. Messages stay in T3.

A completed run alone proves no release. For tasks enrolled in automatic settlement, the server checks the saved implementation, verification and push receipts. A separate release must contain that exact commit in the current history. Only verified settlement closes the push. Older unenrolled tasks still need manual action.

The Mac rechecks the project, idle state, protection and task binding before changing an individual thread. Manual organization stops if it finds child threads. Use the existing task workflow for delegated work. Pinned, snoozed, busy or changed conversations need review. A lost reply triggers a status check. A new attempt requires a new owner action.

## Release and checks

Apply the additive BuildThreadSync migration before switching the Mac relay. The old relay ignores scan requests. Switch only when idle. A rollback can keep this table. It stores one inventory and pending command per owner generation, plus replacement references. No runtime grants or Library changes are required.

The phone test uses real request handlers and disposable PostgreSQL with simulated T3 metadata. It checks release evidence, revocation, stale versions, and one-use settlement. Relay tests cover protection, lost replies and reopening. The publication test runs a separate release through the existing automatic settlement path.
