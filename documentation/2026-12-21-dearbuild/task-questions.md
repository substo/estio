# Answer an Ask AI question in DearBuild

## From a question to a change

Open a completed **Ask only** conversation on Home or in Chats. Expand **Plan from this answer**. Check the original edition, any selected product and the exact research excerpt. Edit **What should change?** and select **Create review plan**. The excerpt contains up to 2,400 Unicode code points from the start of the trimmed reply. Opening the form sends nothing.

The read-only conversation keeps its original permissions. A separate task receives the request and quoted answer. It checks current Product guidance separately. It always starts in **Review plan**, including when the account defaults to **Autonomous**. Review the proposed steps and models in DearBuild before approval. The task then uses the same task thread for approved edits and checks. Push and deployment still need separate approval.

The server checks the latest answered turn twice, at submission and before releasing the prompt. It verifies the owner, membership, account, conversation policy, edition and product revision. It stores a reference and an excerpt digest in the first task turn. It excludes this metadata and previous T3 identifiers from the prompt. Later tasks cannot use a coding result as an Ask-only source. A conflict requires a fresh read of the original.

## Questions in a conversation or task

Open the active task in Home or Chats. **Answer in DearBuild** presents one question form at a time. When the run has several ordinary requests, the next form appears after T3 clears the previous one. Choose one or more options, or enter an answer when the form permits it. Select **Send answer to T3**. Never enter credentials.

An unsent answer stays in memory while you change views in this tab. The draft belongs to this conversation, turn, request and exact form. A replacement request starts empty, even when the words match. Reloading the page discards the draft.

The dashboard distinguishes storage from Mac collection. Collection does not prove that T3 accepted the answer. After a lost browser response, DearBuild reads the conversation once. It never submits the answer again. After a lost T3 response, check the original T3 thread. The relay never retries that response.

See [relay recovery](relay-restart.md) if the Mac restarts during a question. A restart cannot send an attempted answer again.

## Stop a task

On Home or in Chats, select **Stop current run**. Choose **Keep running** to return without sending anything. Escape does the same. **Confirm stop** asks T3 to interrupt that run and pauses later steps. Existing edits and local commits stay in the task checkout. This control does not undo work.

- **Cancel queued step** applies before the Mac claims the step.
- **Pause after this step** lets the current run finish.
- **Stop current run** requires an eligible direct plan, edit or verification. It requires an active Mac update within 45 seconds. A delegated step, independent reviewer, push or release cannot use this control. A native T3 permission stays in T3.
- If the result wins the race, the owner sees the completed result. The task stays paused. A new plan requires approval.
- A confirmed stop ends the task. The original conversation remains in Chats. A new task can use the same wording. A missing confirmation does not establish that T3 stopped. Check the original task before starting other work.

### Stop delivery and recovery

The browser submits the DearBuild conversation and turn identifiers. The server checks the owner, current membership, product, policy, claim and recent heartbeat. It consumes the request once under a row lock for the bound T3 thread and run. It drops uncollected answers. A late request cannot move to another step. A stale grant cannot start a second interrupt.

The relay checks the project, checkout, branch, model, effort, pending work and live run again. It records the attempt before calling T3 with the exact run ID. It never uses a thread-only interrupt. A command acknowledgement alone leaves the result unconfirmed. A terminal wait for the same run must report interrupted or cancelled.

The Mac records that observation in the encrypted active-run file. If the server misses it, the next poll checks authority again and can deliver just that result. A restore or expired claim can require manual reconciliation. The original turn retains its conservative database status. Only the matching stop evidence closes the task as stopped.

## Recover an interrupted session

After a restore, pending replies in both chat modes are cleared. Reconcile the original T3 request before continuing. A database restore cannot prove whether T3 collected an answer. Keep the recovered instance disconnected until an operator verifies access.

### Answer while the agent works

Open **Home → Needs you → Answer in DearBuild** or use the original chat. A question can appear while T3 still shows the agent as running. Answer once. The same question can stay on screen as the agent pauses. Your answer does not approve the plan or start an edit.

The candidate relay checks ordinary questions in Ask only, planning, implementation and verification. It checks the assigned run or one verified delegated implementer or reviewer. The pending count must match the unique question IDs. The relay checks the run again before it sends an answer. A different run, model, checkout or question invalidates the reply. A change from running to waiting alone preserves the question reference.

Command permissions and mixed queues still need T3 Code. A pending count alone can only show a notice. Push and deployment keep their existing controls. The web page receives no private T3 request IDs.

The regression tests reproduced the missed questions for the assigned agent and a delegated agent. A separate test reproduced a stale reply after the run changed. The 390 px Chrome test sent one answer through the owner handler and Mac bridge. It checked the original plan before approving edits. It used simulated T3, simulated sign-in, a local Git repository and disposable PostgreSQL.

Run these checks in zsh from the committed candidate. The original run tested an archive of the staged source with a focused strict TypeScript check. The relay bundle also passed the Node syntax check.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-dashboard,owner-task-relay,owner-chat-tasks,owner-chat-journey,owner-task-autonomous,owner-task-interrupt,owner-task-lost-reply,owner-task-second-review}.browser.test.ts \
  lib/build/owner-chat.db.test.ts \
  scripts/build/{chat-inquiry,chat-task-bridge,chat-delegation,chat-active,chat-preflight,t3-mcp}.test.ts
```

All 69 checks passed with zero skips. The run did not contact the live relay or submit a model request.

Install the new relay only when idle. Publish the matching Settings help with the web release. Neither change needs a new grant or migration.

## When the answer form is missing

A current T3 request can require native input. DearBuild shows the original task title, such as **DearBuild task · 1234abcd**. Open that task in T3 Code. Check the command or request before you respond. No pilot setup proposal or external work result can authorize that command.

### A running task with pending input · 22 December 2026

The live review exposed a case where T3 reported a running plan and three pending command permissions at the same time. The previous relay checked for input only after an explicit wait. The owner saw **Planning** throughout.

The local relay candidate checks the pending count after each running wait interval. It verifies the project, checkout, branch, model and current run against the original assignment. For delegated work, the relay also checks that the parent awaits exactly one new child and has no competing request. A fresh positive count sends only the existing waiting flag. The relay never opens command details or submits a reply based on that count. The next clear observation removes the notice. Ordinary answer forms still require the separate question checks.

The regression test reproduced the missed notice with three pending requests and then zero. A local replay of the live run metadata also detected the pending input. The tests cover a different checkout, retired run, changed model, stale child and failed observation. A missing or unreadable count cannot establish that the owner needs to act. This check grants no permissions. The installed Mac relay needs a separate idle upgrade.

The local run passed 60 checks with zero skips, focused strict TypeScript and relay bundling. Chrome and disposable PostgreSQL verified the existing notice, its expiry and recovery. T3 replies in the suite were simulated. Run the following in zsh from the candidate checkout.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 12 python3 -B scripts/test-dearbuild-combined.py \
  scripts/build/{chat-inquiry,chat-task-bridge,chat-delegation,chat-active,chat-preflight,chat-result,t3-mcp}.test.ts \
  lib/build/owner-chat.db.test.ts 'app/(main)/dearbuild/'{owner-chat-tasks,owner-chat-journey,owner-chat,owner-chat-plan,owner-chat-pages}.browser.test.ts
```

If the Mac sends no update for 45 seconds, DearBuild removes the question and its native input notice on the next read. **Waiting for a Mac update** means that the latest status is old. Wait for a fresh update. An uncertain delivery still requires checking the original task. Never repeat the instruction to find out if it arrived.

## Boundaries

- The relay uses the existing local authorization. It reads ordinary questions in Ask-only chat or during task planning, implementation or verification. The pending count must match the unique question IDs. The relay selects one request in stable ID order. A mixed permission and question queue, native approvals and unsupported forms stay in T3. The text filter is a precaution. It cannot classify every sensitive question.
- The Mac checks the project, checkout, branch, runtime, thread, model, active run and pending request. It repeats the checks before response. The web service receives display text, choice positions and a digest. The provider field IDs and option values stay local.
- The owner route checks the current membership, account, task and product. One row lock serializes submissions. Only an authenticated heartbeat with the same claim, fields and digest can collect an answer. Changed guidance prevents release. No answer grants a permission or approves a plan.
- A coding task stores the pending reply in the workflow column. An Ask-only conversation uses the separate nullable `askInput` column. A nonempty workflow still identifies a coding task. Dashboard reads omit the reply. Collection removes it in the same transaction. A changed question, end of the wait, finish or stop also clears it. After 45 seconds without a heartbeat the service withholds it. A later poll or heartbeat removes it. Backups and T3 may retain submitted text.
- The active T3 tool excludes permissions. A T3 permission can still need the Mac. No scope or login changed. Drain tasks before upgrading the web app and then the relay. Remove outstanding questions before rolling back to a reader without the new fields.

## Verification

The [ordinary question test](../../app/%28main%29/dearbuild/owner-chat-journey.browser.test.ts) opens one question at 390 and 1366 pixels. It drops the phone acknowledgement, recovers the answer on both screens, refuses a duplicate and collects the answer once. Task execution stays disabled. A native request stays with T3. Account revocation clears the view.

The [review plan test](../../app/%28main%29/dearbuild/owner-chat-plan.browser.test.ts) runs at 390 pixels. It checks the quoted excerpt, an exact retry, edition and product isolation, new source replies and preservation of two drafts. The task reaches **Approve plan and models** without an edit. Both tests use disposable PostgreSQL, local Chrome, simulated authentication and simulated T3 replies.

Run the following command with DEARBUILD_TEST_PG_BIN set to the private PostgreSQL binary directory.

```bash
node --import tsx --test --test-concurrency=1 scripts/build/chat-task-bridge.test.ts lib/build/owner-chat.db.test.ts 'app/(main)/dearbuild/owner-chat-tasks.browser.test.ts' scripts/build/chat-inquiry.test.ts scripts/build/t3-mcp.test.ts 'app/(main)/dearbuild/'{owner-dashboard,owner-chat,owner-chat-journey}.browser.test.ts
```

All 30 checks passed with zero skips. The 390 px Chrome test used real HTTP handlers and disposable PostgreSQL. It returned two choices and a custom answer through the Mac adapter to a simulated T3 service. It dropped the first browser response. One browser write and one collector succeeded. Stale questions, mismatched runs, access loss, missing heartbeats and a lost provider acknowledgement could not cause a second send.

The test used simulated sign-in. No production prompt, deployment or installation ran. A real supervised run is still required for live acceptance.

## Close a planning request

Open the request in **Home** or **Chats**. Select **Close request** to remove it from **Needs you** and active work. Chats keeps the conversation. To try the same idea later, start a new task. Closing sends nothing to T3.

The local candidate offers this action for an undelivered first request after expiry or a definite stop before delivery. It also covers planning failures and unanswered planner clarifications before implementation. Use the existing decline action for held or outdated plans. A live question, uncertain delivery or earlier implementation prevents closure through this action.

The private owner handler locks the selected turn. It checks the current account, membership, policy, last turn and planning history. A returned result must match the saved revision and report. After a lost reply, DearBuild reads the conversation to verify the result. It never repeats the action automatically. No new database field or Mac permission is required.

The [browser test](../../app/%28main%29/dearbuild/owner-task-close.browser.test.ts) reproduced the missing action after queue expiry. It covers expiry, a Mac stop before delivery, clarification, failed automatic planning and uncertain delivery. The test drops the response after the handler commits. It checks the original reply, draft, history, empty relay queue and repeat receipt.

The local candidate with the separate Latest release change passed 45 checks with zero skips. Strict TypeScript passed for 117 changed inputs and their imports. Tests used offline Chrome, disposable PostgreSQL, simulated sign-in and a simulated Mac. No live task ran for these checks.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-task-close,owner-approval-recovery,owner-task-relay,owner-task-expiry,owner-task-invalid-plan,owner-task-model-setup,owner-task-recovery,owner-task-duplicate,owner-chat-pages,owner-chat-tasks,owner-task-recheck,owner-linked-work,owner-chat}.browser.test.ts lib/build/{owner-chat.db,chat-task-checks}.test.ts
```

## Find a task after leaving the phone

Open **Home → Needs you**. The first two Ask AI requests show the action, edition and original request title. Pending chat questions appear first. Tasks that need a decision follow, newest first. Select **Review plan and models** to open the original conversation. Inspect the proposal before you select **Approve plan and models**. Opening the conversation starts no work.

**Product rules** contains proposed project guidance. **Work results and proposals** contains earlier work records. Neither approves an Ask AI plan. An item marked **Check T3 for input** requires a native response.

A dot on **Work** means an Ask AI task on the current active task list needs attention. The description is also available to screen readers. Open **Work** to see the action. Select the task to check its current state. Use **Jump to latest step** in a long task. The shortcut moves keyboard focus to the result. It cannot approve or send anything.

- Home also shows up to two running tasks under Ask AI in the selected edition. Work shows up to 50 active tasks at a time. Use **Older tasks** and **Newer tasks** for the other pages. Home returns to the newest tasks.
- Chats includes both editions. Use **Older chats** for earlier conversations, including finished tasks. Return from the detail to the same page. Each page uses the latest authorized data. A task that changes during browsing can move to a newer page.
- DearBuild checks again when the page becomes visible or the browser returns online. It does not repeat an approval, answer or prompt. A pending send with an unknown receipt still requires an explicit check.
- After an interrupted status read, the dashboard retries after six, twelve and twenty-four seconds within the existing time limit. Client errors stop automatic retries. Use **Check latest update** or **Check for answer** to recover manually. An access denial closes the private workspace.
- The indicator describes the loaded task page. It does not send system notifications. When the dashboard is closed, no browser check runs.

The [phone approval check](../../app/%28main%29/dearbuild/owner-chat-pages.browser.test.ts) opens a plan behind 50 newer chats with Enter. It preserves the draft and checks that opening the conversation creates no turn. The [question check](../../app/%28main%29/dearbuild/owner-chat-journey.browser.test.ts) covers a second device, pending answers, an expired heartbeat and access loss. Both tests reproduced the missing Home shortcut before the change. The focused run passed 40 checks in 15 browser files with zero skips. Strict TypeScript passed for 18 inputs and their imports. The run used offline Chrome, simulated providers and disposable PostgreSQL.

### Reopen on another device · 22 December 2026

The Work indicator also covers an Ask AI question that needs an answer. Open **Work → Pending chats**. Select **Answer in DearBuild** to open that conversation. The owner can also open it from Home. Check the original question before answering. **Answer submitted** means the server recorded the answer. T3 may still need to collect it. A native permission request still requires T3 Code.

An open dashboard checks active conversation summaries every 12 seconds when no detail check is running. After 45 seconds without a Mac update, the server hides the question and its answer controls. The dashboard checks a delayed conversation every 30 seconds. When the Mac reports again, the next check shows the current question or task result. A released turn reaches uncertain status after 15 minutes without a new report. The dashboard never resubmits that turn.

The browser skips checks in a hidden tab. A tap takes priority over a background read. A failed list check backs off twice. Three consecutive failures stop the checks. Use **Check connection** on Home or **Check again** on the Work or Chats list. A denial closes the private workspace. Idle lists do not poll for new work started elsewhere.

### Storage and compatibility

The private owner-chat POST accepts a read-only browse request. It checks the current administrator and project membership before selecting summaries. The SQL applies that membership before grouping turns. It checks the last turn for active work before taking the page. A boundary contains the last update time and thread UUID. It can only narrow an authorized read. It grants no action. Equal update times use the UUID in ascending order. The service reads one extra row to establish whether more results exist.

Older clients keep their existing response shape. Clients using release reads v3 can request `x-dearbuild-chat-activity: v1` for the pending state on each owner-scoped summary. A background list uses `check-v1` without preferences. While a displayed summary is pending, this read skips the release history. The browser keeps the prior history only when a pending conversation matches the earlier snapshot. The final check reads release history again.

A full list triggers a separate browse request. The browser checks the requested page, order, edition and task state before display. The owner must open a task for a current detail read. This change needs no migration or relay installation.

### Phone and relay checks at d0e3f7bfa

```bash
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-chat-journey}.browser.test.ts \
  lib/build/owner-chat.db.test.ts scripts/build/{chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

All 37 tests passed with zero skips. The 390 px test found one older approval behind 51 newer chats. It excluded a previous membership and tested matching timestamps. It then tested another page of active work, one cancellation, the edition filter and retained input. Another test disconnected a status read, recovered the answer, checked an update from another device and cleared the workspace on denial. A separate phone journey checked keyboard focus on the last task result and stopped before push.

Tests used offline Chrome, disposable PostgreSQL and simulated sign-in and T3. They made no production changes. Physical phone behavior, production query performance and live delivery still require verification.

The focused TypeScript check passed for 172 changed TypeScript sources and their imports, with a private generated Prisma client. It excluded instrumentation.ts. See the [full application checks](full-application.md) for the earlier repository diagnostics.

## Several questions and long tasks · 22 December 2026

The original browser stopped checking after 90 seconds. A question at 96 seconds did not appear. The updated browser follows the two-minute queue, then the relay's 12-minute question or 90-minute task window. It allows one more poll interval. Each new stage has its own window. An unchanged heartbeat cannot extend it. A manual read can resume checks.

The [phone journey](../../app/%28main%29/dearbuild/owner-chat-journey.browser.test.ts) verified the late question, navigation with an unsent answer, a lost acknowledgement and two replacements. The [autonomous test](../../app/%28main%29/dearbuild/owner-task-autonomous.browser.test.ts) advanced the browser clock by 50 minutes twice. The phone reached verification without a manual refresh. The [relay tests](../../scripts/build/chat-task-bridge.test.ts) exercised recovery after an interrupted wait. Two requests in the same run received one answer each. A repeated request could not collect the previous answer. The [input checks](../../scripts/build/chat-inquiry.test.ts) covered reordered requests, duplicate IDs and a new native permission.

The combined run on dc6d090cd passed 55 checks. Chrome stalled before opening its first dashboard context. Stopping that isolated browser affected seven checks. All seven passed in a fresh browser on the same sources. Neither run skipped any tests. The targeted TypeScript check passed for 213 files and their imports. These tests used disposable PostgreSQL, local Chrome, simulated sign-in and simulated T3. They included the bundled relay preflight. No live task ran.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-chat*,owner-task*,owner-dashboard}.browser.test.ts \
  lib/build/owner-chat*.test.ts scripts/build/chat-*.test.ts scripts/build/t3-mcp.test.ts
```

## Repeated task requests

The same prompt from two devices can use two different thread IDs. Before this change, PostgreSQL accepted both submissions. Two tasks could reach the Mac.

**Open existing task** now appears when another open task matches the initial plan request. This works from Home and from **Plan from this answer**. Opening the existing conversation reads it again. It cannot grant an approval, change the original model plan, restart execution or release a branch. The Home draft stays available.

The match requires the same project, owner, membership generation, edition and selected Product ID and revision. A plan from a reviewed answer also requires the same source turn and excerpt. The server compares the original request after converting CRLF to LF and trimming outer spaces, tabs and line breaks. It preserves case, punctuation and internal spacing. It makes no claim about similar wording. Regular questions and follow-up messages remain independent.

A different model, reasoning level, task mode or automatic push setting cannot create a second copy of this work. Revise the existing plan to change the instructions. Describe a distinct outcome to request a separate task. An explicit decline, confirmed stop or cancellation ends the match. After a successful release request the [duplicate check](release-follow-up.md#follow-a-release-from-home--22-december-2026) stays active until the release history includes the approved commit. An expired first reservation or a stopped first attempt before delivery allows a new start. Uncertain delivery keeps the original task available.

### Concurrency and recovery

The [server](../../lib/build/owner-chat-store.ts) serializes matching new submissions with a transaction advisory lock. The key uses a digest. A separate SQL statement compares the actual scope and wording. An identical request ID can recover the original receipt under the existing checks. A different ID receives a conflict. The v2 response contains only the attempted turn ID, existing DearBuild references, original mode and scope. Earlier clients receive the existing generic conflict. No schema migration or additional model call is necessary.

The lookup locks the matching latest turn before checking expiry. A Mac claim can start just before two minutes and commit after that deadline. Without the row lock, another device could still see the expired queue entry and start a replacement. The [race test](../../app/%28main%29/dearbuild/owner-task-duplicate.browser.test.ts) reproduced both failures. It also checks uncertain delivery, exact retries, independent membership, edition isolation, loss of access, and opening an existing plan from phone and desktop widths. The [research test](../../app/%28main%29/dearbuild/owner-chat-plan.browser.test.ts) verifies the same behavior from an answer.

The browser checks the conflict against the submitted turn and scope. Opening the task requests the original thread under current owner authority. The dashboard checks its first turn, edition, Product revision, original mode and wording before opening the detail. A missing or malformed response cannot authorize an edit. The private site still requires a separate rollout and real-device acceptance.

The [revised plan test](../../app/%28main%29/dearbuild/owner-chat-tasks.browser.test.ts) changes from Review plan to Autonomous after an owner correction. The Mac receives no second prompt. Opening the existing task shows the correction. The owner declines that plan, returns to the saved draft and explicitly starts another task. The [availability test](../../app/%28main%29/dearbuild/owner-task-availability.browser.test.ts) now uses distinct requests for two independent reviewer checks.

The original concurrent submission returned HTTP 200 twice at `3986d98a4`. At `9463ceff2`, the winning submission returned 200. The other submission returned 409 with a link to the original task. See the [combined checks](implementation-progress.md#current-combined-verification) for the final candidate.

## Related work in Ask AI · 22 December 2026

Choose **Guidance used** under an answer or plan. **Other Ask AI tasks** shows how many related tasks the server reported at each stage. The earlier revision count is part of that total. **Product → Next** shows current work for the selected feature and edition.

DearBuild checks related work when the Mac collects the first prompt for a question or plan. It uses the same feature or process as the approved guidance. An advisory match can supply context. It cannot attach the new conversation to Product. Missing counts cannot prove that the owner has no other work.

The [handler](../../lib/build/owner-chat-store.ts) checks project, owner, membership version, account version, edition and stable product ID. It looks at the latest turn of each explicitly linked conversation up to the selected revision. It excludes the current conversation, ordinary questions, cancelled and declined work, confirmed stops and initial attempts blocked before delivery. A handoff leaves the counts after accepted release evidence covers its commit. **Needs review** includes unsuccessful or uncertain results.

The prompt receives counts only. No other question, private reply, task title, remote ID or comparison digest travels in this summary. The earlier Build job check and the exact duplicate check remain independent. Other active work alone cannot establish that two requests are duplicates.

The server checks the original comparison again before sending an answer to a pending question, authorizing a next step and releasing its prompt. It also checks completed results before automatic continuation. A new task can change the comparison even if the totals stay equal. A fresh plan can incorporate the change. Review the revised plan before edits resume. These checks cannot stop a prompt already delivered to T3.

The original dashboard requested the recorded counts through release reads v3 with `x-dearbuild-related-work: v1`. Older clients retain their original JSON shape. The existing evidence and version fields hold the comparison. No migration or new permission is necessary. Drain work before rolling back to an older reader. An older reader cannot verify the new comparison version.

### Verification

The [phone journey](../../app/%28main%29/dearbuild/owner-linked-work.browser.test.ts) swaps two tasks at the same stage. The owner sees the original counts, revises the plan and approves it. A change after the Mac claim prevents release of the implementation prompt. Another run keeps the work unchanged. It reaches the first edit with 301 related tasks from an earlier product revision. The test verifies that the prompt excludes private text and retains its bounded size.

The [Library check](../../lib/build/library-check.db.test.ts) starts with an ordinary question about a repeated video URL. One prompt includes the advisory match, approved rule, measured difference and other task count. The new question keeps its empty Product selection.

All 68 tests across 20 files passed at `9a89e29e7` with zero skips. Strict TypeScript passed for 261 changed files and imports with a private generated client. This check excluded instrumentation.ts. The run used offline Chrome, disposable PostgreSQL and simulated sign-in, releases and T3. The existing Prisma SetNull warning remains. No live prompt ran.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-linked-work,owner-product-work,owner-chat-plan,owner-chat-journey,owner-chat-tasks,owner-chat,owner-task-relay,owner-task-autonomous,owner-task-recovery,owner-task-duplicate,owner-task-filing,owner-task-expiry}.browser.test.ts lib/build/{library-check.db,agent-briefing.db,owner-chat.db}.test.ts scripts/build/{chat-inquiry,chat-task-bridge,chat-delegation,chat-active,chat-result}.test.ts
```

## Review an updated product

Open the original task on Home or in Chats. Select **Refresh Product** after a rename. This reads the latest catalog. It does not change the task or the unsent question.

1. Open **Review updated product**. Compare the earlier and current names and revision numbers. Check the edition and area.
2. Answer any outstanding planning question. Select **Replan with revision** and the displayed number.
3. Review the new steps and model choices. Choose **Approve plan and models** only if the revised scope is correct.

The plan stays in the same conversation and checkout. The server requires the same confirmed product ID, a newer revision, the same edition, owner, account and policy, and a conversation containing planning turns only. It reads current guidance again. The original turn and its evidence remain intact. A replacement always needs review, even if the earlier request used automatic implementation and push.

An outdated clarification can also be declined without an answer. A decline cannot stop a later turn. A competing plan for the new revision or a further rename can invalidate the submission. Check Chats and refresh Product before trying again. After work has started, inspect the original record before requesting separate work.

### Product revision checks on 22 December 2026

At `a6ebd0273` the [phone test](../../app/%28main%29/dearbuild/owner-product-revision.browser.test.ts) started an automatic plan with push enabled. The planner asked a question. After a rename the owner supplied an answer and explicitly requested a replacement plan. The simulated Mac received the original thread and previous run, a new product label and review mode with push off. The test verified that the original database row stayed identical. Only a separate approval started implementation. The verifier followed the approved edit. A second rename after the edit could not transfer the task to another revision.

The server also rejected an incorrect name, area, ID or revision, a missing answer and a competing request. A second outdated clarification closed without an answer. The [desktop test](../../app/%28main%29/dearbuild/owner-approval-recovery.browser.test.ts) opened the comparison without losing the owner's unsent question, then declined the earlier plan and recovered the lost response.

All 94 checks in 29 files passed with zero skips. Strict TypeScript passed for 295 changed files plus imports, excluding the root instrumentation entry. Tests used offline Chrome, disposable PostgreSQL, simulated sign-in and simulated T3. This test did not run a live Mac task or publish a release.

## When a plan changes before approval · 22 December 2026

**Update plan** keeps the original request in the same conversation. It checks current guidance and work again. The owner must approve the new plan and models before edits start. This also applies after an automatic plan stops. An update never restores automatic push. Use **Request changes** to add instructions. If the planner needs clarification, answer that question first.

Home and Chats check for an earlier Product revision. An owner can still inspect the conversation. After a rename, choose **Refresh Product**. Open the current feature to select it for your draft. Refresh alone cannot attach the new revision. DearBuild does not transfer the old approval. **Decline outdated plan** closes a plan that no longer applies. In automatic mode, the server must confirm a change in the plan context. A pause alone cannot establish this. This preserves the conversation and any earlier commits. A decline cannot stop a later step that another device already started.

The latest read can identify a changed Build work record, a guidance comparison or different counts of related Ask AI tasks. The counts show the stages at planning time and at the latest check. A replacement can keep every count the same. In that case the server blocks approval and shows a general warning. The automatic warning alone cannot prove that a particular decision changed. A new journal entry or new test evidence can also change the comparison.

The dashboard uses release read v3 with `x-dearbuild-related-work: v2`. Version 1 still receives the original stage counts. Earlier clients receive neither extension. The current comparison is a read of the latest step. It changes no stored workflow, original evidence or task permission.

**Check task status** repeats a read after a lost response. It never repeats the approval. If another device approved first, the owner sees the current step. If a decline reply is lost, the dashboard checks the same turn and commit before it reports success.

### Recovery checks

The [two-device test](../../app/%28main%29/dearbuild/owner-approval-recovery.browser.test.ts) changes a Product revision after a plan appears. It checks the original draft and the status of the earlier plan. A second task receives an approval from the phone first. The desktop misses the first status reply. Its next check recovers the phone's step without another write.

The [linked work test](../../app/%28main%29/dearbuild/owner-linked-work.browser.test.ts) closes one related plan while a different plan is on screen. Chrome shows the planning count fall from one to zero. Updating the plan keeps the original conversation. The relay receives no edit until the owner approves again.

The original phone test reproduced a missing explanation. The server refused approval, but the owner could not see which counts changed. The new comparison and same-chat update passed at `bbca0383f`. At `70cdb7958`, 76 checks in 22 files passed with zero skips. They included an automatic plan that only became eligible for decline after another task changed. The [desktop and phone test](../../app/%28main%29/dearbuild/owner-approval-recovery.browser.test.ts) also dropped a decline receipt after commit. One read recovered it.

The final navigation run at `c3097e2b9` passed 39 checks in four files with zero skips. The sets overlap. Strict TypeScript passed for 262 changed files and their imports, excluding instrumentation.ts. Both runs used isolated PostgreSQL, offline Chrome, simulated sign-in and simulated T3. The existing Prisma SetNull warning remains. No release, live task, database migration or relay update was part of these changes.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-approval-recovery,owner-linked-work,owner-dashboard,owner-product-work,owner-chat-plan,owner-chat-journey,owner-chat-tasks,owner-chat,owner-task-relay,owner-task-autonomous,owner-task-recovery,owner-task-duplicate,owner-task-filing,owner-task-expiry}.browser.test.ts lib/build/{library-check.db,agent-briefing.db,owner-chat.db}.test.ts scripts/build/{chat-inquiry,chat-task-bridge,chat-delegation,chat-active,chat-result}.test.ts
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-approval-recovery,owner-product-work,owner-dashboard,owner-lookup}.browser.test.ts
```

## Compare approved rules before replanning

When a changed task is on hold, select **Compare approved rules** in Home or Chats. DearBuild checks the product and edition again. It shows new or revised decisions and goals since planning. Open the earlier decision, the latest acceptance or its original feedback for details. Select **Check rules again** for a fresh read. The baseline stays with the plan. A suggested product stays a suggestion.

Each rule belongs to one scope and record. A newer revision can change the reason alone. A duplicate, an omitted rule, a missing earlier record or a contradictory revision prevents comparison. A different product revision requires a new selection. If only related work changed, the approved rules can still match. The owner read cannot establish which guidance a future AI request can use.

The [phone and desktop test](../../app/%28main%29/dearbuild/owner-plan-rules.browser.test.ts) changes an approved decision before approval, checks supersession and original feedback, then replans in the same thread. A second correction changes the reason alone. A late access denial closes the private workspace. The [comparison tests](../../app/%28main%29/dearbuild/plan-rule-comparison.test.ts) cover incomplete journals and separate scopes.

The run at `e0a2bc02e` passed 196 checks with zero skips. Strict TypeScript passed for 277 changed files plus imports, excluding instrumentation.ts. Tests used local PostgreSQL, Chrome, simulated sign-in and simulated T3. No new permission, migration or relay change is required for comparison.

## Review shared and edition rules together

A plan can stop even when the owner selected the right feature. This happens when both journals have approved rules. DearBuild gives neither journal priority.

1. Open the held task in **Home** or **Chats**. If the guidance changed, select **Update plan** to read it again.
2. Expand **Review both sets of rules**. Check the edition, product revision, rule texts and reasons. Use **Guidance used** for the original sources.
3. Leave the task on hold if any rules conflict. **Decline held plan** closes this plan. A decline cannot undo earlier work.
4. If all the rules can apply together, answer any question and confirm compatibility. Select **Replan with both sets**.
5. Check the new plan and models. Approve only if it meets all the rules. Automatic push stays off.

This confirmation applies once to one conversation and plan. It cannot change a rule, establish precedence, select a suggested feature or approve edits. The owner message instructs the planner to stop if it finds a conflict. The service verifies the evidence and owner action. It cannot establish that the rule meanings agree.

The new action requires the existing authenticated owner task workflow, a compatible browser and `DEARBUILD_OWNER_SCOPE_REVIEW_ENABLED=1`. Leave this separate setting off until authorized. Turning it off prevents new confirmations. It does not recall an already submitted plan. The browser requests the comparison with `x-dearbuild-scope-review: v1` on the existing v3 chat handler.

The [server check](../../lib/build/owner-scope-review.ts) requires explicit selection and two complete journals. It excludes incomplete work evidence, active Library samples, changed context, suggestions, missing citations and duplicate decision IDs in one journal. The comparison covers the original turn, head, context version and exact evidence. The server compares a fresh briefing with the earlier evidence under the task lock. It also checks the current journals and linked work. It rejects a different question, task, edition or version. Ordinary revisions still pause when both journals contain guidance.

The [Chrome test](../../app/%28main%29/dearbuild/owner-scope-review.browser.test.ts) starts with an automatic plan that permits a branch push. Another rule invalidates the first comparison. The owner refreshes on a phone and reviews three rules. Only a separate approval starts implementation. Verification ends without a push. A second task still needs its own review. The owner declines that task without starting an edit.

At `29b604091`, 85 checks passed in 26 files with zero skips. They used five isolated Prisma clients, private PostgreSQL, Chrome, simulated sign-in and a simulated relay. The checks cover task controls, related work, release holds, stale confirmations, repeated requests and permission loss. This change requires no new database migration.

## Replan with a long request

Ask AI checks the complete owner message, up to 8,000 UTF-16 code units. The earlier search stopped at 512. The standalone Product preview and new conversation briefing still use 512. A search result remains advisory. Selecting a product still requires an explicit choice.

For an older held plan, open the conversation in **Chats**. Select **Replan with full request** if it appears. This sends the original message to the planner again. DearBuild checks current guidance and work in the same conversation. Review the new plan and models before approving any edits. Automatic push stays off. Opening the conversation alone sends nothing to T3.

The private owner read offers this action only on the first answered planning turn. It requires a long unlinked request and saved evidence of an unresolved identity. A genuine tie, a search limit, a changed context or a question from the planner needs separate review. An older browser does not request the `x-dearbuild-full-request: v1` response field. The action uses the ordinary plan revision command. No existing task receives new permissions.

The [owner journey](../../app/%28main%29/dearbuild/owner-long-request.browser.test.ts) tests the two search boundaries, an oversized word and a product name at the end of the request. The phone test restores a historical hold and verifies one new plan in the original conversation. It stops before approval. A separate local replay reproduced the earlier hold with the 638-character Work investigation. With the new reader, the same wording reached plan review on the disposable catalog. The test used simulated sign-in and T3 replies. It did not resubmit the live request.

The regression run covered 226 checks with zero skips. Strict TypeScript passed for the 13 changed source and test files plus imports. The run covered the 512, 513, 8,000 and 8,001 boundaries, a real tie between Companies and Deals, scope checks, earlier plans, relay permissions and recovery. No database migration or permission change is needed for this correction.

## Choose a product for an unclear plan

On Home or in Chats, open **Choose a product for this task**. This option appears when an unlinked plan needs product guidance or asks a question without a match. Only planning turns can precede this choice.

1. Search by name, area or ID. The list includes the task edition and shared products.
2. Select one feature or process. Check its ID and revision. Even a single result needs a selection.
3. Answer the planner's question if one appears.
4. Choose **Replan with selected product**. Check **Guidance used** when approved sources are available.
5. Review the revised steps and models. Approve only when ready for edits.

An ordinary text answer remains available. It can suggest guidance without linking the task. The explicit choice links the task from the revised plan onward. The original turn keeps its question and evidence. The new plan uses review mode and turns off automatic push. Another selection cannot replace the first. A different product needs a separate request.

The private handler checks the active owner, account, task history, edition, ID, kind, area, name and revision. It uses the original wording and research reference to check for duplicate tasks. The server reads the current product briefing before saving a plan. The relay checks context again before releasing the prompt. An older client can read the thread. An older server rejects the new selection field.

The [offline journey](../../app/%28main%29/dearbuild/owner-product-selection.browser.test.ts) tests Home at 1440 pixels and Chats at 390 pixels. Two devices race different products. Only one choice succeeds. Another case blocks a competing request, rejects a stale choice, then checks the linked plan in Product and reopens it from an unlinked request. The test checks the original conversation, both citations and the first authorized edit prompt. Chrome uses real handlers and disposable PostgreSQL. Sign-in and T3 replies are simulated.

### Selection and approval checks

At `e922c8242`, the selection regression run passed 88 tests. At `fa1050ee2`, the follow-up run passed 15 tests, including repeated cases. Neither run skipped any tests. Strict TypeScript passed for 284 changed files and imports with a private generated client. This check excludes the root instrumentation entry. Live sign-in, delivery and release remain unverified.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-product-selection,owner-scope-review,owner-chat-pages,owner-plan-rules,owner-product-rules,owner-approval-recovery,owner-linked-work,owner-dashboard,owner-product-work,owner-chat-plan,owner-chat-journey,owner-chat-tasks,owner-chat,owner-task-relay,owner-task-autonomous,owner-task-recovery,owner-task-duplicate,owner-task-filing,owner-task-expiry}.browser.test.ts lib/build/{library-check.db,agent-briefing.db,owner-chat.db}.test.ts scripts/build/{chat-inquiry,chat-task-bridge,chat-delegation,chat-active,chat-result}.test.ts 'app/(main)/dearbuild/plan-rule-comparison.test.ts'
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-plan-rules,owner-product-selection,owner-task-duplicate,owner-product-rules,owner-scope-review,owner-chat-plan,owner-approval-recovery,owner-linked-work,owner-product-work}.browser.test.ts
```

## Questions from an approved subagent

In **Home** or **Chats**, open **Answer in DearBuild**. The first line identifies a question from the implementation subagent or the independent reviewer. Send only the product clarification. The answer cannot grant a command permission, approve a plan or request a release.

The [relay](../../scripts/build/owner-chat-bridge.ts) can observe a question while T3 still reports the main run as running. It needs all of the following evidence.

- The approved step requires one implementation subagent or an independent reviewer. The main conversation is still on the same run in the task checkout.
- The [parent observation](../../scripts/build/chat-delegation.ts) shows one explicitly awaited child and no competing owner request. A complete inventory contains exactly one new direct child since the Mac sent this step.
- The child belongs to the same project, model, branch and checkout. Its Mac access matches the parent. Its first run is waiting. The start times match the active parent run.
- All pending requests on that child are ordinary questions. The relay withholds the form when a permission, unsupported field, secret request or read-only child is present.

The [response check](../../scripts/build/chat-inquiry.ts) repeats the parent, inventory, child and form checks before responding. It checks the original assignment and question reference. The reference covers both runs and the question. No private T3 identifiers or option values are needed by the browser. The answer must reach the send check within 45 seconds of requesting the receipt and before the original run deadline. The relay records the attempt before sending. Losing the response does not trigger a repeat. The main task still needs separate completion evidence.

If there is no supported form, **Copy thread title** copies the DearBuild conversation title only. Search for that title in T3 Code. A native permission stays in T3 Code. The Mac cannot approve a permission on the owner's behalf. A host that omits the awaited child or current run evidence cannot offer the child question. A wait alone does not establish that a permission is pending.

The change uses the current heartbeat format and the existing pending-question operation. Install the updated relay only after the [web and Mac checks](relay-rollout.md). Keep the original credentials and approved access mode. No extra scopes or migrations are required for these questions.

### Check the approved subagent settings

The local relay candidate reads the assigned thread settings before it reads a question, sends an answer or accepts a result. It calls `t3_thread_configure` with the thread ID alone. It never changes the child's configuration. It checks the provider, model, reasoning level, interaction mode and Mac access against the saved assignment. The project list must show one new direct child and no further delegation by that child. A nested thread can appear on an earlier page.

If these checks fail, the relay withholds the question or answer. An unconfirmed result stops automatic progress, including a push after independent verification. Review the work already done before requesting a fresh plan.

T3 reports the selected reasoning level and the model that ran. These observations cannot establish the actual reasoning effort or exclude work outside the project inventory. No live child ran during this test. Earlier receipts retain their original meaning.

Four tests reproduced the previous behavior. The corrected candidate passed all 65 checks in 21 files with zero skips. Tests used offline Chrome, disposable PostgreSQL and simulated T3 responses. They covered restart under both Mac access modes, a changed reasoning level before a reply, nested work across pages and the automatic push stop. Strict TypeScript passed on 122 inputs and their imports. The relay bundle built successfully. The private test copy included the separate Home shortcut at `a2b2652f4`.

### Local verification

At `96c468ac3`, 68 checks passed in 19 files. The 390 px test used the real handlers, disposable PostgreSQL and a simulated T3 client. It delivered one clarification to the implementation subagent. It verified that the browser received no internal identifiers. A separate unsupported request exposed only the conversation title for copying. The test intercepted clipboard writes. The relay test resumed an earlier parent run, collected the child question during a timeout and continued through verification.

At `3b91107e3`, 35 overlapping checks passed, including a new test for pending answers after a relay upgrade. It compares question references with the earlier relay for both Ask only and tasks. A different property order in a restarted relay must not create another reference. Neither run skipped any tests.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-chat-tasks,owner-chat-journey}.browser.test.ts lib/build/owner-chat.db.test.ts \
  scripts/build/{chat-inquiry,chat-task-bridge,chat-delegation,chat-active,chat-preflight,t3-mcp}.test.ts
```

Live T3 support for the required parent metadata and a pending question on a writable child remains unverified. No live task ran.

Strict TypeScript passed for 291 changed files and imports with a private Prisma client. The root instrumentation entry was excluded. Git whitespace checks passed. The existing Prisma SetNull warning remains.

## Recover an unusable plan · 22 December 2026

A completed planning turn could return prose or invalid step and model details. The relay then treated the result as uncertain. The owner could not ask for a replacement in DearBuild.

The local candidate records a refusal only after the relay verifies the finished run, thread, model, clean checkout and unchanged revision. It discards the rejected reply. Changed revisions and malformed results outside planning still stop the relay for investigation.

Choose **Request a new plan** to continue the original request in the same chat. The replacement requires review, even after an autonomous request. Automatic push stays off. A retry never approves a plan.

The isolated Chrome journey started with an invalid autonomous reply. It checked one T3 launch, two turns in the same thread, no raw reply in storage or on screen, an unchanged commit and an explicit approval button. All 42 focused tests passed without skips. Strict TypeScript passed for five files and their imports. The run used simulated T3 and disposable PostgreSQL. This change needs a dashboard release and a matching Mac relay update.
