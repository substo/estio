# Answer a task question in DearBuild

Open the active task in Home or Chats. **Answer in DearBuild** means that the assigned T3 run has one supported question form. Choose one or more options, or enter an answer when the form permits it. Select **Send answer to T3**. Never enter credentials.

The dashboard distinguishes storage from Mac collection. Collection does not prove that T3 accepted the answer. After a lost browser response, DearBuild reads the conversation once. It never submits the answer again. After a lost T3 response, check the original T3 thread. The relay never retries that response.

## When the answer form is missing

A current T3 request can require native input. DearBuild shows the original task title, such as **DearBuild task · 1234abcd**. Open that task in T3 Code. Check the command or request before you respond. No pilot setup proposal or external work result can authorize that command.

If the Mac sends no update for 45 seconds, DearBuild removes the question and its native input notice on the next read. **Waiting for a Mac update** means that the latest status is old. Wait for a fresh update. An uncertain delivery still requires checking the original task. Never repeat the instruction to find out if it arrived.

## Boundaries

- The relay uses the existing local authorization. It reads a single ordinary question during planning, implementation or verification. Native approvals, unsupported forms and multiple requests stay in T3. The text filter is a precaution. It cannot classify every sensitive question.
- The Mac checks the project, checkout, branch, runtime, thread, model, active run and pending request. It repeats the checks before response. The web service receives display text, choice positions and a digest. The provider field IDs and option values stay local.
- The owner route checks the current membership, account, task and product. One row lock serializes submissions. Only an authenticated heartbeat with the same claim, fields and digest can collect an answer. Changed guidance prevents release. No answer grants a permission or approves a plan.
- The queue stores the reply in the existing workflow column. Dashboard reads omit the reply. Collection removes it in the same transaction. A changed question, end of the wait, finish or stop also clears it. After 45 seconds without a heartbeat the service withholds it. A later poll or heartbeat removes it. Backups and T3 may retain submitted text.
- The active T3 tool excludes permissions. A T3 permission can still need the Mac. No scope or login changed. Drain tasks before upgrading the web app and then the relay. Remove outstanding questions before rolling back to a reader without the new fields.

## Verification

Run the following command with DEARBUILD_TEST_PG_BIN set to the private PostgreSQL binary directory.

```bash
node --import tsx --test --test-concurrency=1 scripts/build/chat-task-bridge.test.ts lib/build/owner-chat.db.test.ts 'app/(main)/dearbuild/owner-chat-tasks.browser.test.ts' scripts/build/chat-inquiry.test.ts scripts/build/t3-mcp.test.ts 'app/(main)/dearbuild/'{owner-dashboard,owner-chat,owner-chat-journey}.browser.test.ts
```

All 30 checks passed with zero skips. The 390 px Chrome test used real HTTP handlers and disposable PostgreSQL. It returned two choices and a custom answer through the Mac adapter to a simulated T3 service. It dropped the first browser response. One browser write and one collector succeeded. Stale questions, mismatched runs, access loss, missing heartbeats and a lost provider acknowledgement could not cause a second send.

The test used simulated sign-in. No production prompt, deployment or installation ran. A real supervised run is still required for live acceptance.
