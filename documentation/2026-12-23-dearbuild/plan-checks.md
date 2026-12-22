# Follow the checks from plan to verification

## Owner workflow

1. In **Review plan**, check **Planned checks** beside the proposed changes and models. Request changes if the checks miss an important outcome.
2. Approve the plan and models. Each implementation step receives the checks for that plan. The verifier receives the same checks and the complete commit range.
3. If verification fails, open **Compare with planned checks**. Use **Explain and replan** to request a correction. The replacement plan covers earlier edits in the same checkout and needs fresh approval.
4. Before a manual push or release request, compare **Planned checks** with **Verification** or **Fresh reviewer**. Check any omissions in the report. The assistant's report alone cannot prove the live outcome.

Autonomous tasks use the same checks. This change does not add a pause to an authorized automatic push. A deployment request still needs separate approval.

## Unreadable verification report

The previous relay raised `Unverified DearBuild task` when a completed verifier returned plain text. The owner could lose the correction action even when T3 confirmed completion and the commit stayed unchanged.

The local candidate records an unsuccessful check only after confirming the run, thread, model selection, checkout and unchanged expected commit. It discards the malformed report. It never uses a claim of success in prose as evidence. A valid negative report still shows the verifier's explanation.

Open **Compare with planned checks**. Use **Explain and replan** to describe the missing checks or changes. The replacement plan keeps the local work and requires new approval. Automatic push stays off. This path does not resend the original verification request.

Missing completion evidence, an unexpected commit and a dirty checkout still stop the handoff. Unreadable edit, push and deployment results have no new retry path. This change cannot repair an earlier uncertain turn.

The regression failed before the relay change. After the change, 29 checks in 11 files passed with zero skips. Strict TypeScript passed on 115 changed inputs and imports. The isolated archive combined the local candidate and the separate Home shortcut in tree `5002c3a092e5484fb9b7b12d65b84aace332234d`. The Prisma SetNull warning remains.

Offline Chrome at 390 pixels used temporary Git repositories, disposable PostgreSQL, the real relay and handlers, and simulated T3 and sign-in. A task with automatic push enabled stopped on its third turn. The owner checked the original plan and requested a correction. The fourth turn waited for fresh approval on the same thread and commit. The rejected text stayed out of the database, page and outgoing prompts.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-task-invalid-verification,owner-task-recovery,owner-task-invalid-plan,owner-task-autonomous,owner-task-stop-verify,owner-task-late-result,owner-task-relay}.browser.test.ts lib/build/{owner-chat.db,chat-task-checks}.test.ts scripts/build/{chat-task-bridge,chat-preflight}.test.ts
```

## What goes to T3

The previous edit prompt included the step title in the instructions. The verifier received a base and head but relied on conversation history for the planned checks. With the new handler, the planner puts concrete acceptance conditions in the existing checks field. The handler quotes the step title and checks as data. It withholds other step titles and previous model conclusions from the new check block. The conversation itself stays in the same T3 thread.

The handler reads the preceding plan and up to six edits under the same owner, project, thread, account, policy, edition and product revision. It checks the remote thread, access, saved answers, models, step order, comparison base, guidance version and last commit before releasing a prompt. An unavailable or incompatible record stops the request. The handler does not try an older plan. The model still receives the current product guidance separately.

For tasks with a model plan, the server also checks the plan with the implementation and verification records before queuing and releasing a push or deployment request. Earlier records keep their original wording. A historical report cannot establish that its verifier saw the planned checks. This change needs no new database column, credential, relay permission or model call.

## Local checks

The [sequence tests](../../lib/build/chat-task-checks.test.ts) exercise a two-step plan, a delegated step, a fresh plan in an existing chat and mismatched records. The [phone journey](../../app/%28main%29/dearbuild/owner-chat-tasks.browser.test.ts) checks the released prompts, a misleading step title, a different T3 thread and a changed plan record. The [relay fixture](../../app/%28main%29/dearbuild/owner-task-relay.test.fixture.ts) compares a failed check to its original plan and the corrected result to the replacement plan.

The original prompt builder at `699130cba` omitted the planned checks from both tested phases. The edit instructions also reproduced a second owner delimiter and an evidence tag from a synthetic step title. The corrected builder supplied the checks to both phases. Neither emitted the extra delimiter or tag.

### Combined rehearsal on 23 December

The initial archive combined `699130cba` and the verified Home shortcut at `a2b2652f4`. Its Git tree was `e0d0b21890b32130b6d5258163767393339aa368`. All 2,151 tests across 281 files passed with no skips or cancellations. This run took 25 minutes and 56 seconds and preceded the changes to the task prompts.

The next archive added the seven source and test files in this change. Its Git tree was `1c9f9152655f5d100515f181ebb7ee3b9926f38a`. All 88 focused tests across 32 files passed with no skips or cancellations. Strict TypeScript passed for the 114 changed TypeScript inputs since `65b51f712` and their imports. The test counts overlap. Neither run establishes repository-wide type correctness. The existing Prisma `SetNull` warning remains.

The tests used disposable PostgreSQL, five private Prisma clients, offline Chrome, temporary Git repositories and simulated authentication, T3 and release evidence. No live chat, production record or service changed.

The [isolated production build](../../scripts/test-dearbuild-built.py) used the second tree. It generated all 103 static pages. The compiled listener passed the planner heartbeat and private access test with zero skips. Next.js skipped type validation as configured. The existing protobuf dynamic dependency warning and Browserslist age notice remain. The build used synthetic configuration and the runner removed the archive.

Run the focused checks from a checkout containing both changes. The local rehearsal used a temporary copy of the combined runner with the chosen Git tree in place of HEAD. The separate type check used the generated current Prisma client and a temporary project extending `tsconfig.json`. It set `strict` and `noEmit` to true and `incremental` to false.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-chat-tasks,owner-task-relay,owner-task-autonomous,owner-task-recovery,owner-task-lost-reply,owner-task-model-setup,owner-task-access,owner-task-availability,owner-task-branch-check,owner-task-branch-mismatch,owner-task-branch-outage,owner-task-expiry,owner-task-failed-handoff,owner-task-interrupt,owner-task-invalid-plan,owner-task-late-result,owner-task-late-stop,owner-task-publication,owner-task-queued-publication,owner-task-stop-access,owner-task-stop-edit,owner-task-stop-verify,owner-task-swapped-stop,owner-task-filing,owner-task-duplicate,owner-chat-plan,owner-chat}.browser.test.ts \
  lib/build/{owner-chat.db,chat-task-checks,release-evidence}.test.ts scripts/build/{chat-task-bridge,chat-preflight}.test.ts
```
