# Ask AI tasks for the private owner pilot

## First use

Open Settings and select the reasoning effort for each phase. Settings stores model choices only in this browser.
Home always starts with **Ask only**. Select an edition, write the request and choose how to proceed.

| Mode | What the owner authorizes |
| --- | --- |
| Ask only | A read-only T3 plan or answer. Existing conversations keep their original binding. |
| Review plan | Research in a new task checkout. Open Chats to approve each step and local commit. Select the review model before verification. Approve a task branch push separately. |
| Autonomous | Research, implementation, local commits and verification for this request. Optionally authorize a task branch push after the checks pass. |

Use **One change** for a small fix. **Step by step** limits each turn to one of at most six steps.
**One subagent per step** asks T3 to delegate one implementation step at a time and wait for completion.
The same parent conversation handles the plan, actions, checks and report. T3 can ask for permissions on the Mac.
The relay waits for delegated work. It does not independently attest to a child agent’s model or work.

| Phase | Suggested model | Effort |
| --- | --- | --- |
| Planning | Sol 6.2 | Medium |
| Simple change | Sol 6.2 | Low |
| Standard change | Astra 6.3 | Low |
| Complex change | Astra 6.3 | High |
| Verification | Sol 6.2 | High |

These are initial preferences. The planner assigns a difficulty to each step.
The server uses the saved model for that difficulty. It does not accept an arbitrary model or an action from the plan.
Each selected model requires a matching server setting, Mac setting and T3 catalog entry. Missing choices stop progression.
To use another model for review, choose it under **Verification**. The reviewer shares the conversation and can see prior work.

This approach uses [task routing and evaluator workflows](https://www.anthropic.com/research/building-effective-agents)
and a [separate release approval](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).
The model choices are pilot defaults. They do not represent benchmark results.

## Review and release

Chats shows each phase and the next available action. A failed review stops automatic work.
**Request deployment** requires a successful verification, a confirmed task branch push and a new owner confirmation for that commit.
The relay checks the remote task ref again. The instruction goes to the same parent conversation.
Only the canonical release keeper can publish. Existing release checks and approval requirements remain in effect.
An accepted handoff does not establish publication. Do not retry an uncertain release.

Work shows **Recent changes**. Open an entry to see why it changed, how it works and what was checked.
The feed uses up to 96 recent task events and displays 24 entries. It orders published changes first, newest first.
It includes two historical acceptance records from 20 December, at 14:32 UTC for the dashboard and 15:17 UTC for Studio navigation.
New task entries require exact current or preceding release evidence for a Published label.
A merge commit or an older release can leave a change at Release requested. No Git ancestry or live behavior is inferred.
The local commit and remote branch checks are independent of the model's report. The reported test results come from T3.

## Activation and recovery

1. Preserve the existing chat policy, relay key, original checkout and receipts. Check for active or uncertain turns before switching.
2. Apply the additive migration `20261220130000_dearbuild_chat_tasks` through the canonical migrate-only release.
   It adds nullable workflow data and an empty list of task routes. It creates no grants or tasks.
3. Keep `DEARBUILD_CHAT_MODELS` unchanged. Set `DEARBUILD_CHAT_TASK_MODELS=gpt-6.2-sol,gpt-6.3-astra` on both hosts for this pilot.
   Enable `DEARBUILD_CHAT_TASKS_ENABLED=1` on the web host and the Mac only with owner authorization.
4. Install the reviewed bundle using the [relay update procedure](owner-dashboard-chat.md). The web release must support the new protocol first.
   Check the bundle digest. Run `--check` before restarting the idle Mac relay. Verify all six choices.
5. For the first authorized trial, use **Review plan** on a new small task. Check the T3 checkout, branch, project and saved plan.
   Confirm that the checkout stays clean until approval. Switch the model for review. Check the actual run, receipt and branch before a push.

The T3 configuration API preserves interaction and permission modes. New tasks use default interaction and approval-required permissions.
The plan instruction forbids writes. The relay checks a clean checkout and unchanged revision after planning.
This detects an unexpected persistent edit after the turn. It cannot provide a read-only sandbox or undo side effects.
Existing plan-mode chats never acquire implementation authority. Do not grant unattended full access to the relay.
A single Mac processes one turn at a time. Long tasks can outlast the availability indicator. Check T3 for permission requests.
A task turn can last up to 90 minutes. An uncertain reply requires reconciliation before further work.
Check the recorded run and branch in T3. Never resubmit the same work to recover a missing receipt.

To stop new tasks, disable the task setting on both hosts. Reconcile outstanding runs in T3.
A released instruction can still finish. Preserve the additive columns and the task checkout.
Do not start a previous server version with pending task rows. Drain the queue and preserve the original conversation policy.

## Checks

The Chrome test uses simulated sign-in, real HTTP handlers and a disposable PostgreSQL database.
It tests owner approval, model overrides, an automatic push receipt, a failed review, duplicate receipts, stale release selection and access loss.
The bridge test uses a disposable Git repository and simulated T3 service. It checks sequential commits, model changes and destination mismatch.
The live Mac catalog check reads models only. It does not launch a new task or change a conversation.
Live task checkout creation, agent delegation, push and release handoff require an authorized pilot trial.
