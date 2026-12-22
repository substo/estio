# Ask AI tasks for the private owner pilot

## First use

On Home, describe the outcome. A direct HTTPS link to estio.co or substo.com selects that edition for the current draft.
The workspace edition, an explicit chat selection or a single-edition product takes priority. Check the displayed edition before sending.
With no clear edition, the send button directs you to the required choice. Choosing an edition alone sends nothing.
Ask only uses your saved model, the only available model, or your planning model when allowed. If your saved model is unavailable, choose another. Use **Settings → Default task mode** to save how you want DearBuild to proceed.
Each browser starts with **Ask only** until you change it. You can change the mode for one request on Home.

| Mode | What happens after you send the request |
| --- | --- |
| Ask only | T3 answers or researches in a read-only conversation. |
| Review plan | T3 researches in a new task checkout. On Home or in Chats, select **Approve plan and models** or **Decline plan**. One approval covers all listed edits, local commits and verification. Push requires a separate action. |
| Autonomous | T3 plans, implements, commits locally and verifies. You can authorize a task branch push for this request. The push option resets after each submission. |

## How the planner chooses

The planning prompt includes the requested outcome, edition, selected Product guidance when available, model preferences and available reasoning choices.
T3 proposes one to six ordered steps with a model, effort and reason for each. It chooses direct work or a focused subagent per step.
It also selects the verification model and explains why. The proposed plan cannot authorize a push or deployment.

The same parent conversation handles the plan, actions, checks and report. T3 can ask for permissions on the Mac.
The relay waits for delegated work. It checks the parent model and effort independently. It cannot attest to a child agent’s model or work.

| Phase | Suggested model | Effort |
| --- | --- | --- |
| Planning | Sol 6.2 | Medium |
| Simple change | Sol 6.2 | Low |
| Standard change | Astra 6.3 | Low |
| Complex change | Astra 6.3 | High |
| Verification | Sol 6.2 | High |

The planning preference starts the first turn. The other preferences guide the planner.
For example, the planner can select two different models for two steps of the same difficulty.
The server records the available choices from the Mac and its own policy. It rejects missing or unsupported choices.
The approval must match the saved plan turn, revision, ordered model choices, delegation decisions and verifier.
The owner can decline a pending plan without sending any model request. The declined plan remains visible.

The server continues each successful approved step in the same conversation. It stops on failure or unavailable execution.
No model is silently substituted. Older tasks keep their original approval requirements.
The verifier shares the conversation and can see prior work.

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

The planner update uses the existing workflow JSON column. It requires a matching web release and Mac relay.
Drain current turns before switching. Publish the web release first, then replace the idle relay with the reviewed bundle.
Earlier relays do not advertise planner support. Their polls keep ordinary chat available and withhold task choices.
Refresh old dashboard tabs after the switch. New plan requests require the updated protocol.
The earlier web version cannot read new workflow fields. Preserve recorded plans and use a compatible reader for recovery.


1. Preserve the existing chat policy, relay key, original checkout and receipts. Check for active or uncertain turns before switching.
2. Apply the additive migration `20261220130000_dearbuild_chat_tasks` through the canonical migrate-only release.
   It adds nullable workflow data and an empty list of task routes. It creates no grants or tasks.
3. Keep `DEARBUILD_CHAT_MODELS` unchanged. Set `DEARBUILD_CHAT_TASK_MODELS=gpt-6.2-sol,gpt-6.3-astra` on both hosts for this pilot.
   Enable `DEARBUILD_CHAT_TASKS_ENABLED=1` on the web host and the Mac only with owner authorization.
4. Install the reviewed bundle using the [relay update procedure](owner-dashboard-chat.md). The web release must support the new protocol first.
   Check the bundle digest. Run `--check` before restarting the idle Mac relay. Verify all six choices.
5. For the first authorized trial, use **Review plan** on a new small task. Check the T3 checkout, branch, project and saved plan.
   Confirm that the checkout stays clean until approval. Check the proposed verification model. Check the actual run, receipt and branch before a push.

The T3 configuration API preserves interaction and permission modes. New tasks use default interaction. The Mac selects Supervised unless the owner has [enabled Full access](ask-ai-t3-mcp.md#full-access-for-new-tasks).
The plan instruction forbids writes. The relay checks a clean checkout and unchanged revision after planning.
This detects an unexpected persistent edit after the turn. It cannot provide a read-only sandbox or undo side effects.
Existing task threads keep the permission mode recorded at creation. Ask-only conversations always use Supervised and plan interaction. The task workflow preserves the selected plan, push and release gates in either mode.
A single Mac processes one turn at a time. Long tasks can outlast the availability indicator. Check T3 for permission requests.
A task turn can last up to 90 minutes. An uncertain reply requires reconciliation before further work.
Check the recorded run and branch in T3. Never resubmit the same work to recover a missing receipt.

To stop new tasks, disable the task setting on both hosts. Reconcile outstanding runs in T3.
A released instruction can still finish. Preserve the additive columns and the task checkout.
Do not start a previous server version with pending task rows. Drain the queue and preserve the original conversation policy.

## Checks

The Chrome test uses simulated sign-in, real HTTP handlers and a disposable PostgreSQL database.
It tests one approval across multiple steps, refusal of modified plans, explicit decline, automatic push, failed verification, duplicate receipts, stale release selection and access loss.
The bridge test uses a disposable Git repository and simulated T3 service. It checks sequential commits, model changes and destination mismatch.
The live Mac catalog check reads models only. It does not launch a new task or change a conversation.
Live task checkout creation, agent delegation, push and release handoff require an authorized pilot trial.

## Automatic planning checks

The updated relay reuses the repository, branch and clean checkout checks it already performs for each new plan. The relay supplies newline counts for project guidance and known heading positions. For Platform, Library, Studio navigation, DearBuild, Work release history, T3 and Companion topics it finds known markers in a fixed list of tracked files at the checked commit. The prompt receives file names, counts, marker names and line numbers. It excludes symbolic links, binary files containing NUL, invalid UTF-8 and files larger than 256,000 bytes. No file contents, owner-supplied paths or shell commands enter the scan. The relay preserves the original prompt when there is insufficient space.

These markers guide research. They cannot establish runtime behavior. The relay checks the checkout again before dispatch. Plan approval, other phases and T3 permissions remain unchanged. Other tool requests can still require approval on the Mac.
