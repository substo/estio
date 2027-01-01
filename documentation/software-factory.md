# DearBuild software factory

Open [independent T3 conversations](2026-12-31-dearbuild/thread-import.md) from Home or Work. Check private message history, reported outcomes, approved guidance and publication separately.

Use **Work** to review a task, push, request deployment and check the result. For a completed independent
T3 conversation, select **Review deployment** after testing and pushing. Check the exact revision and approve once.
See the [shared release queue](release-queue.md) for retry, acceptance and settlement rules.

Finish coding tasks in DearBuild. Choose [Finish after push](2026-12-21-dearbuild/release-follow-up.md#finish-after-push) to keep the branch and close a task without requesting deployment. The [Mac relay](2026-12-23-dearbuild/thread-settlement.md) settles the verified T3 threads after closure or confirmed publication. The local [T3 follow-up filter](2026-12-23-dearbuild/thread-settlement.md#find-closed-tasks-in-chats) lists closed tasks without a confirmed settlement receipt. For an earlier task, open it in **Chats** and select **Settle in T3**. Settling directly in T3 leaves the DearBuild job open and can block its next step. The [local recovery control](2026-12-23-dearbuild/thread-settlement.md#reopen-a-thread-from-dearbuild) lets the owner reopen the same thread. The owner selects the next step separately.

The owner dashboard puts Ask AI questions and decisions first in **Home → Needs you**. Select **Review plan and models** beside the matching request to open the original chat. Check the edition, steps and models there. Approve the proposal or [change individual models for this plan](2026-12-23-dearbuild/one-plan-models.md) before approving it. Edits require explicit approval in Review plan mode. **Work** lists more tasks. External reports and Product rules stay separate from task approval.

To keep a second review available, leave automatic push off. After verification passes, choose **Get a second opinion before push**. A fresh reviewer checks the same commit. A failed review blocks push. Opening the model selector starts no work. The [23 December release](2026-12-23-dearbuild/plan-release.md) includes both controls.

Select **Answer in DearBuild** under **Needs you** or open the original chat. The [updated Mac relay](2026-12-21-dearbuild/task-questions.md#answer-while-the-agent-works) can show an ordinary question while the agent continues working. Answering does not approve the plan. Only T3 Code can accept command permissions.

The one place to read before working on Estio's software factory. It explains what it is, how it works, what the system decides, and where it is heading. DearBuild shows a short version under Settings › How DearBuild works, from `lib/build/factory-guide.ts`; keep the two in step. Operational setup, safety fences and test evidence are in [Build workspace](build-workspace.md). Current release state is in [current status](current-status.md).

The private pilot uses [Ask AI tasks](2026-12-20-dearbuild/ask-ai-tasks.md) for new owner-authorized tasks. The task setting defaults to off. Original Ask only chats stay in plan mode. This workflow has its own isolated checkout and never enqueues a duplicate Build job. The [owner question flow](2026-12-21-dearbuild/task-questions.md) supports choices and text in the active conversation. T3 keeps permission requests. The [relay upgrade check](2026-12-21-dearbuild/relay-rollout.md) compares the web release and the Mac without reserving work. The [relay restart procedure](2026-12-21-dearbuild/relay-restart.md) lets the Mac monitor an acknowledged run after an interruption. The [account defaults](2026-12-21-dearbuild/implementation-progress.md#account-defaults) apply to new sessions. Only an explicit task request can start work. A delegated step stops when T3 cannot confirm the fresh subagent and its model.

In pilot Settings, open **How DearBuild works** for the difference between task approval, an external report and a Product rule. In Work, open [Recent changes](2026-12-21-dearbuild/change-history.md) to check publication and current inclusion. Older changes can lead back to the original task. A request to release still needs publication evidence.

For one confirmed feature or process, choose its edition in Product. Open [Linked chats and changes](2026-12-21-dearbuild/change-history.md#product-history) to review earlier conversations and checks. The permanent Product ID links work across renames. Only an explicit selection links a chat. **Open in Product** returns to the current record in that edition.

A repeated plan request can show **Open existing task** in Home or **Plan from this answer**. The server checks the original wording, selected product revision, edition, owner membership and any source answer. A different model or mode preserves the first task and its approval state. Reopening it performs a new owner read. Ordinary questions and intentional revisions stay separate. See [task recovery](2026-12-21-dearbuild/task-questions.md#repeated-task-requests).

## Agreed execution direction — 2026-11-07

Owner correction: **all work goes through the same linked T3 conversation**, from questionnaire/research and planning through implementation, questions, requested changes, merge/conflict resolution and deployment. Dashboard actions are contextual instructions to that thread, not independent Git/deploy dispatchers. This applies to clean merges as well as conflicts. The thread must receive the approved action, execute with the existing context, and report evidence and the next state back to its task card. No duplicate execution/conflict thread by default. A necessary model handoff must preserve context and remain visible.

Implemented in the conversation workflow change: Start continues the planning thread; Merge and Deploy enqueue explicit instructions to its linked execution thread. Legacy direct merge polling is disabled. Dashboard controls show action status, open the conversation, check an interrupted outcome without resending, and send scoped feedback for an explicitly approved retry. Deploy pins the current release revision and requires a separate confirmation. Older tasks retain their existing execution thread rather than silently migrating their history. This does not retrospectively copy an older split conversation into another thread. Existing scoped approvals, stopped-writer checks, model policy, diff checks and the canonical owned release/lease safeguards remain mandatory; running through a conversation does not bypass them. Deployment still needs explicit owner authorization.

## What it is

A way for the owner to move Estio/Substo forward with as little effort and attention as possible. The system notices what could be better, proposes it, does the approved work, and shows the result. The owner gives feedback and keeps a few gates. The long-term goal is an autonomous loop.

Choose **Development → DearBuild** in the Estio Platform menu or open `/dearbuild` directly. **Workspace** and **Design** (`/dearbuild/design`) use their own Form navigation. **Platform** returns to `/platform` for Locations, health, backups and other operations. DearBuild needs no active Location.

The pilot requires an Estio application host and a signed-in Estio `PLATFORM_ADMIN`. Impersonation, Location roles, tenant websites and Substo cannot grant access. Both pages, both old links and the operator API check access independently. The operator API keeps its same-origin write check. The worker and external endpoints keep their separate bearer authentication.

The old `/admin/platform/build` and `/admin/platform/build/design` URLs redirect after authorization. They keep the query and browser fragment. A record link such as `/dearbuild#external-t3:…` opens the same work in Product, including hidden Done items. Design section links work the same way. The Build tables, worker identity, T3 thread names and `/api/build` contracts stay in place.

- **DearBuild Workspace** (`/dearbuild`) is one page, top to bottom: **Talk** (one "Talk to DearBuild" line; conversations open in a side sheet), **Needs you** (only what waits on the owner, with the decision inline), **Product** (one list of what the product is: features, pages with work, background processes and technologies, each once, with a status of Ideas, Doing now or Done; see The product list), **The app** (section › page › features, names only), and **Playbook** (collapsed: the agents' instructions, editable, plus the repository's guidance and skills, read-only). Models, autopilot and the daily review sit behind **Settings**.
- **The Mac worker** (`scripts/build-worker.ts`, LaunchAgent `co.estio.build-worker`) connects outbound to Build, scans the repository and runs approved work.
- **T3 Code is the executor.** An assignment continues its linked planning conversation and `build/…` worktree, so research, execution and feedback stay together. An assignment without a prior conversation starts one. Starting a thread is a local `t3` command, not a model turn. This plays the role Archon plays in Cole Medin's factory.
- **The fence** (`lib/build/delivery.ts`) checks every result: only the approved files changed, no commits, no symlinks or secrets.

## Execution queue and worker status

The Workspace header shows **Execution queue enabled** or **Execution queue paused**. Pausing blocks new claims. The server requests a stop at the next task heartbeat. Check the linked T3 thread to confirm it stopped. Conversations and approved merge or deploy actions can continue. Resume allows the worker to claim eligible approved work.

**Settings** shows the Mac worker heartbeat and repository inventory as separate readings. The heartbeat uses `lastSeenAt`. Contact in the last two minutes only confirms a recent request to DearBuild. T3 readiness and task progress require separate evidence. Inventory shows the last saved update time (`scannedAt`) and revision (`head`). A new revision or a changed map refreshes the time. Unchanged scans keep the saved time. DearBuild marks the saved update as old at 24 hours. Inventory reads source and updates the app map. Work needs its own approval.

An unsuccessful refresh leaves the previous workspace data visible and marks the queue and worker readings unconfirmed. DearBuild reads the queue state again after a pause or resume request. **Needs you** calls out a paused queue or missing worker contact when it affects pending work. Before restarting the Mac worker, review pending work, approvals and expired leases using the worker recovery procedure.

## Principles

1. **The system decides; the owner gives feedback.** Before adding any control for the owner, check whether the system can decide it with a rule. Decided by the system today: task difficulty, model choice, fallback when a subscription limit is hit, and which screens a code change affects.
2. **Low-token mode.** Preserve subscription limits. Prefer deterministic, zero-token rules for dispatch, routing, scanning and scheduling. There is no independent second reviewer, and no agent polls while idle.
3. **Attention is the budget** (borrowed from DeepSeek's super agent). Every message, setting and screen element must be worth the owner's attention. Show only items that need a person, speak only when a result, decision or blocker exists, and ask one question at a time.
4. **Gates stay with the owner** for irreversible or outward actions: merge, deploy, spending, and approving a new model. Everything else should become policy over time.
5. **Honest evidence.** Results are local branches with verified diffs. Failures are reported as failures, and nothing is claimed as released until it is deployed.

## Talk

The owner says what they want on the DearBuild page (or in T3). The Mac worker relays each message to one T3 thread per conversation, titled "Talk: …", in its own worktree at the latest scanned code. The thread plans until it receives an explicit scoped approval; implementation then continues in that thread. The worker syncs the thread's messages back every few seconds while it runs, so the conversation can continue in T3 and still show on the page. A reply takes a few seconds longer than in T3 because the Mac relays it.

The agent brainstorms, asks at most three short questions at a time and reads the code. When the owner agrees, it ends a message with a `{"plan":[…]}` block. The page shows it as task cards with one **Start**. Start approves every task (server-decided difficulty and model, tied to mapped files where they exist), and resumes a paused queue. The approved task continues in this same T3 thread and worktree, with the fence and results under Needs you. Work is serial, not parallel within a conversation. "Ask or change something here" on a screen, and "Ask for a change to this file" on a guidance document, open a new conversation with that context. Code: `lib/build/talk.ts` (server), `talkTurn` in `lib/build/t3.ts` (worker), `app/(main)/dearbuild/talk.tsx` (page). Conversations are stored in `BuildTalk`.


**On the page (2026-11-07).** Talk stays out of the way: one "Talk to DearBuild" line, the open conversations as small chips under it, and **Past conversations** beside it. A conversation opens in a side sheet over the page (Close, Escape, or tap outside), so the Product list never moves. **Done with this conversation** archives it; archived ones are listed under Past conversations, readable and reopenable. A conversation **archives itself** when its whole plan was started and every task it started is finished (done, that is accepted or merged, or dropped; at least one done; no merge in flight), not while the agent is replying or asking, and not again after the owner reopens it until a new plan is started. It is checked whenever the Build page loads. When and why is recorded on the conversation's plan JSON (`plan.archived`: at, by owner or auto, reason; no new column). **Linked both ways:** the plan in a conversation lists each started task with its live status and **Open in Product**, which closes the sheet and opens that work item in its feature; a work item that came from a conversation says **From conversation: …** and opens it. The link is the task key (`talk-<conversation>-…`) or `checkpoint.talkId` (`lib/build/conversations.ts`). Needs you shows a conversation with a plan to start or a question waiting in T3. "Ask or change something" anywhere opens a new conversation with the subject filled in. Conversations continued in T3 can still be opened and archived here.
**Execution conversations from work cards.** Open a piece of Work inside a feature, then **Open conversation** to read its execution thread on mobile, with its current task status, **Back to task**, **Planning conversation** and **Open in T3**. The [local E1 change](2026-12-19-dearbuild/external-history.md) keeps outside reports visible and withholds their execution history. Before execution opens a thread, the planning conversation stays available. The Mac relays messages without starting a model turn. A read-only mirror reuses BuildTalk (`state: execution`, `plan.executionJobId`); execution output never creates proposals, changes memory or approves work. Mirrors stay out of the open planning chips and archive list. Returned results (review/failed) allow a reply, explicitly queued as a fresh approval of the same scope through the existing Redo action; running and completed tasks remain readable with an Open in T3 link. The relay fetches 60 recent messages first; **Load earlier messages** expands in batches to 1,000. Responses are capped at 3 MB and 20,000 characters per message; older or shortened content is clearly identified and available in T3. This is the user/assistant conversation, not a copy of tool logs or internal reasoning. Archived planning conversations must be reopened to fetch older history.

## Playbook

The instructions Build sends are shown on the page and editable: **Talking with you**, **Doing a task** and **Daily review** (`lib/build/playbook.ts` has the defaults; edits are stored on BuildControl with the previous version kept). New threads use the current text. The formats Build parses (plan and proposal json, screen drafts) are appended separately, so an edit can't break them. Repository guidance (`AGENTS.md`, this page, `build-workspace.md`, `video-editor/AGENTS.md`) and skills (`.agents/skills/*/SKILL.md`) are reported by the Mac when they change and shown read-only; changing them is a task, so it lands on a branch.

## Work stories

The owner reads Build on an iPad, so each piece of work reads as a short story in plain language, not as code, commit hashes or build IDs: the **concept** (what it is and why), what was **achieved**, **how it works** (what a user sees and does) and what's **next** in that area, plus the product **area** (for example Business data, Onboarding, Studio Library, Build), which places the work in the Product list. Opening a feature shows its story; each piece of work under it opens to its own story (when different), outcome and status, with branches, threads, reports and evidence under **Technical details**, collapsed.

- **Where it lives:** `checkpoint.story` on the BuildJob (`lib/build/story.ts`, zod-validated: area up to 60 characters, concept up to 600, at most 12 achieved, 12 how-it-works and 8 next bullets of up to 280 characters; backticks and commit hashes are stripped). Not the spec: the spec is the approved, immutable scope, and a story is description that changes as work moves on. No new table. Setting a story never bumps the record's revision, so approvals and external revisions stay valid. The server keeps the story whenever the worker or an external report rewrites the checkpoint.
- **From tasks:** the "Doing a task" playbook asks every report to end with a "Story:" section (Area, Concept, Achieved, How it works, Next) before "Decisions:". On completion the server parses it (`storyOf`) into the record, keeping the previous area if the report gives none. Long reports keep their start and end, so the story survives truncation.
- **From anywhere else:** the owner action `{"action":"story","id","story"}` on `/api/build`, and the same command on `/api/build/external` with the separate reporting credential (client: `scripts/build-external.ts`, also with `--database`). External reports can carry `story` too, and an optional `key` so one T3 thread can report several pieces of work (`external-t3:<thread>:<key>`).
- **Seeding:** `scripts/build/seed-stories.ts` (dry run by default, `--apply` to write) writes the stories for Business data consolidation, Business onboarding, Studio Library and Build, registering the missing ones as external work.

## The product list

One list, organised by what the product is rather than by work state, so it stays readable with hundreds of entries. It is derived on every load from the existing tables (`lib/build/features.ts`, no model call, no new table, no stored mapping) and shows each thing once:

- **Entries.** Product shows stored features, assigned processes, pages with work, inferred processes and technologies. **Work by story** groups jobs by story area when the work has no established feature or process link.
- **Work belongs to one entry.** A single feature or assigned process in `nodeIds` takes precedence. Missing IDs or conflicting subjects leave the job on its own. Otherwise, a story can match one inferred process or technology by name and file evidence. Other stories keep a separate group. Without a story area, Product uses the named page, an importing page or the job title. Product omits dropped work.
- **Status.** Open work takes precedence over finished work, then ideas. A confirmed feature or assigned process without work in the current snapshot starts in **Ideas**. Ordinary inventory keeps its existing defaults. A story group shows the status of its jobs. Its name cannot confirm a feature, approve work or prove delivery. **Show done** reveals finished entries.
- **Technologies** are recognised from file paths only (`technologies` in `features.ts`: AI, WhatsApp, Google, Microsoft, Puppeteer, Web scraping, Old CRM, GoHighLevel, SMS, Mac companion, Clerk, Cloudflare). An entry uses a technology when one of its files matches: scope files for work, linked files for feature records, a page or process and what it imports two steps deep. Add a technology by adding a line there.
- **Area and app** are separate. Estio and Substo both offer CRM and Studio. Explicit edition scope takes priority. Otherwise the Product list uses host route policy and direct work evidence. Shared entries appear under either edition. Unknown entries remain searchable with no edition selected. Filtering preserves names and work links. These labels do not grant Location access.
- **Opened**, an entry shows its story (from the record covering the most of it), the technologies it uses (tap to filter), and collapsible **Work**, related features, pages, background processes, what uses it (for a process or technology) and files. Addresses, file paths and record IDs appear only there. `#<record id>` links (returned by the external-work API) open the entry holding that record.
- **Merged work** shows **Commit matches the recorded release** only when the full commit ID matches the revision in the release record. The server reads `current-release.json` or the path in `BUILD_RELEASE_MANIFEST`. Other revisions and missing records show **Release inclusion unknown**. Publication time cannot prove inclusion. **Deploy action completed** describes an earlier action. An unknown result creates no deployment reminder. See the [rollback checks](2026-12-19-dearbuild/phase-4.md#repeat-after-the-fix).

## Usage, merge and memory

- **Usage.** The Mac worker reads optional Codex allowance through the native app-server account RPC, without generation. Claude allowance is unreported. Existing profile routing uses fresh readings when available, treats 3% or less as exhausted, and holds daily review and autopilot below 15% or when allowance is unknown. Confirmed limit stops require a newer fresh reading with allowance or an explicit capacity recheck. The provider enforces runtime limits.
- **Which model talks.** A new conversation uses Auto (an allowed Hard model with the most allowance left) unless the owner picks one from the "Model" chip; the conversation shows "Talking with …". A thread keeps its model. Same-thread execution requires that model to remain approved with the required tools; unavailable models block with context preserved. CLI model switching is unsupported and does not silently create a replacement thread.
- **Merge and deploy from the page.** Accept and merge sends an explicit approval into the existing conversation. The thread invokes `scripts/build-thread-merge.ts` with a private approval receipt, reviews the merge, resolves conflicts, runs checks and commits. The helper verifies reviewed content, exact merge parents, scope and clean state before pushing; it is a tool invoked inside that conversation, not a background merge dispatcher. The worker only relays instructions and checks evidence. A moved release or broader conflict resolution blocks safely rather than resetting branches or widening approval. Deploy current release has its own confirmation, pins the worker-reported canonical revision (including all work merged into that revision), and instructs the same thread to run the owned migrate-only deploy from the canonical checkout. Its result is verified against public health/version and the serving manifest. No automatic deployment follows Merge. Queued/running/blocked/done action state lives in `checkpoint.workflow`; no new table. Unknown writer stop blocks new work. Check conversation status is read-only and never re-sends an uncertain command. Once stopped, Send and retry explicitly authorizes another attempt, preserving the original merge receipt. Native T3 questions/permissions must still be answered in T3; the dashboard links to that conversation. A model that is disabled, changed or out of capacity blocks rather than silently switching context. Deployment failure requires a fresh owner-approved retry.
- **Product memory.** A living record kept by Build with no model call: what was accepted, merged and redone (with the note), what was decided in conversations (agents add `{"remember":[…]}` when the owner states a lasting preference), and the owner's own notes. New conversations get up to 4,000 characters of it, tasks up to 1,500: pinned notes first, then the latest. Shown under Playbook › Product memory, where the owner can add, pin and remove entries (`lib/build/memory.ts`).

## The loop

```
notice ──► propose ──► approve ──► implement ──► review ──► feedback
(daily     (Build      (owner;     (T3 thread,   (owner     (next attempt /
 review,    card)       later       fenced        looks at    new proposal)
 owner)                 policy)     worktree)     the branch)
```

- **Talk:** the owner's own ideas start as a conversation (see Talk) and become started tasks.
- **Notice:** the opt-in daily read-only review checks one stale screen per day (a screen linked to an updated watch-list item goes first). Every review ends with up to three structured proposals, which become **unapproved cards** automatically. A daily review is then marked done, because its cards are the output. The owner can also add ideas.
- **Propose:** a card with outcome, reason, scope files and acceptance criteria. On creation the server assesses difficulty (`assessDifficulty` in `lib/build/contract.ts`) and picks the model.
- **Approve:** one click by the owner, or **policy auto-approval** (see Capabilities). Autopilot is Off / Watching (record only) / On, set in Settings. Watching marks each new card "Policy would approve" or "needs you (reasons)" without acting.
- **Implement:** the worker claims the card and starts a T3 thread at the approved commit. When the thread is idle, the fence verifies the result.
- **Review and feedback:** the card shows the result. The owner either **accepts** or presses **Redo…** and writes what should change. A redo is a fresh approval of the same scope. The worker sends only the note to the **same T3 thread** in the same worktree, so the model keeps its context, tokens stay low, and the whole conversation is visible in T3. Failed results can be redone the same way. Merge and deploy remain manual (`deploy-local-build.sh`).

## Capabilities

The local [pilot project boundary](2026-12-19-dearbuild/project-access.md) scopes external reports, readable stories and Design. Existing callers send no project selector.

| Capability | Status | What the system decides | What you decide | On the page |
|---|---|---|---|---|
| [Owner lookup](2026-12-20-dearbuild/owner-lookup.md) | Local, off | Checks active pilot ownership and limits reads to confirmed Product records and guidance | [Choose a matching name](2026-12-20-dearbuild/owner-name-search.md) and check the decision and feedback for each edition | [Product and Preview guidance](2026-12-20-dearbuild/owner-lookup-ui.md) |
| Private workspace and Design | Local candidate | Checks host, account and role before access | Open a record or inspect Form | DearBuild navigation |
| [Assigned task guidance](2026-12-19-dearbuild/briefing-pull.md) | Offline test only | Checks the current assignment and approved guidance at startup and before an edit | Keep edit approval separate | No live caller |
| [First question](2026-12-19-dearbuild/new-conversation-briefing.md) | Offline test only | Checks the enrolled run and the owner's permission before any task exists | Confirm the subject, edition and destination | No live caller |
| [Library routing evidence](2026-12-20-dearbuild/association-routing.md) | Offline test only | Checks the latest saved feature choice against discussions and linked work | Keep delivery and work approval separate | No live caller |
| [Discussion purposes](2026-12-20-dearbuild/routing-outcome-choice.md) | Offline test only | Compares two verified purposes for the same feature | Clarify which result you want when both fit | No live caller |
| [Discussion inspection](2026-12-20-dearbuild/routing-inspection.md) | Offline test only | Checks one filed request and the assigned planning discussion without reading messages | Hold on a question or missing proof | No live caller |
| Talk | Live | Model for the conversation; difficulty and model per task; resumes the queue on Start; archives a conversation when all its work is done | What you want; Start; Done with this conversation | Talk to DearBuild (side sheet) |
| External progress | Local candidate | Keeps reports and existing planning links visible. Blocks reported threads as history sources. | Review the report | Product → Work |
| Needs you | Live | Collects results, questions, failures, stuck tasks, suggestions, screen drafts, watch updates and queue or worker blockers for pending work | The decision shown inline | Needs you |
| Experience map | Live | Screens from routes; stale marking on code changes | Nothing; ask in Talk to change a screen | The app |
| [Publication map](2026-12-20-dearbuild/publication-map.md) | Offline test only | Traces a source change through two independently observed Product maps | Verify behavior separately | No application caller |
| Daily review | Live (opt-in) | Which screen; its model; up to three suggestions | Turn it on | Settings |
| Findings become suggestions | Live | Validation, difficulty, model; closes the daily review | Start or Not now | Needs you |
| Difficulty and model choice | Live | Everything | Nothing | Technical details of each work item |
| Autopilot (policy auto-approval) | Off by default | Judges each new suggestion: implementation, Routine, 3 files or fewer, no sensitive area, 5 criteria or fewer, an allowed model available, 3 a day | Off / Watching / On | Settings |
| T3 execution | Live | Starts, watches and stops threads | Watch, steer or answer if you like | T3 sidebar |
| Safety fence | Live | Verifies every result | Nothing | Result details |
| Feedback and redo | Live | Re-approves the same scope and continues the thread | Accept, or Redo with a note | Needs you |
| Allowed models | Live | Keeps the catalog current | Allow models once (everyday or hard tasks) | Settings |
| Watching for ideas | Live | Daily GitHub update checks that feed the daily review | Add a link and why; mark adopted or not for us | The app › Watching for ideas |
| Screen descriptions | Live | Drafts purpose, journey and up to 5 features in the daily review's own run; undescribed screens go first | Yes or No | Needs you |
| Playbook | Live | Appends the formats it parses | Edit the instructions; read guidance and skills | Playbook |
| Product list | Live | One entry per feature, page with work, background process and technology; attaches every work record to exactly one entry; derives status (Ideas / Doing now / Done) and technologies; hides Done until asked | Filter by area, app, kind, technology, status, or search | Product |
| [Work by story](2026-12-20-dearbuild/story-grouping.md) | Local candidate | Keeps jobs without explicit feature links separate through confirmation and rename | Check the work under its story name | Product |
| Work stories | Live | Reads the "Story:" section of every task report into the record; keeps it when the record is updated | Nothing; sessions outside Build set stories through the API | Product |
| Usage gauges and usage-aware routing | Live | Reads allowance every 5 minutes; routes to the subscription with most left; holds background work when low | Nothing | Header |
| Merge assist | Live | Verifies, commits, merges and pushes; an agent resolves conflicts, checked before push | Press Merge | Needs you, Product |
| Product memory | Live | Records accepted, merged, redone and decided work; gives it to new conversations and tasks | Add, pin or remove notes | Playbook |
| [Saved Studio Library comments](2026-12-19-dearbuild/review-history-view.md) | Local candidate | Checks current owner access and returns recent comment references | Open Saved comments, then select one original | Workspace header |
| [Open a reserved Library tab](2026-12-20-dearbuild/reserved-browser.md) | Offline test only | Verifies the tab and the original Library document before starting a session | Use the keyboard or pointer in the fixture | No application caller |
| [Save a reserved Library comment](2026-12-20-dearbuild/reserved-picker-journey.md) | Offline browser test only | Checks the tab, session, publication and selection before saving | Select **Add source**. Enter a comment and optional goal. Choose **Save comment**. | Test Library only |
| [Comments filed under a feature](2026-12-20-dearbuild/feature-comments-view.md) | Local candidate, disabled by default | Checks the original author, filing and feature revision | Open a confirmed Studio feature. For shared features, choose Estio in the App filter. | Product → Filed comments |
| [Library feature corrections](2026-12-20-dearbuild/association-owner-view.md) | Local candidate, disabled by default | Checks the original owner and current features. Keeps each change. | Select a feature or remove its assignment. Classify the comment and confirm. | Saved comments → Review filing |
| [Comment delivery](2026-12-20-dearbuild/owner-delivery-view.md) | Local candidate, disabled by default | Shows the latest assignment and identifies the change that the reported delivery concerns | Select a comment and check delivery. Refresh after a correction. | Saved comments → Check delivery |
| [Library proposal consent](2026-12-20-dearbuild/guidance-service.md) | Offline service only | Saves project feedback, a pending proposal and private consent together | Separate approval is required | No connected action |
| Deploy | Stays with you | Never deploys | Deploy | `deploy-local-build.sh` |

Auto-approved cards carry `approval.actor = "policy"` and `approval.auto = true`. They bind the same revisions as an owner approval and show "Approved by policy". The policy is `autoApprovable` and `autoApprovePolicy` in `lib/build/contract.ts`. It is evaluated on every new proposal (owner or review) by `autoDecide` in `lib/build/store.ts`. Widen it only after Watching shows good judgement.

## App architecture

Open **Product → App architecture** for the [interactive source map](2026-12-23-dearbuild/app-architecture.md). Select a feature or search by path. Open **API routes and data** to [trace a path to a route or table](2026-12-23-dearbuild/app-architecture.md#find-a-route-or-table). Follow **Uses** to a dependency. Follow **Used by** to a consumer. Under **Linked features**, select **Show path** to [trace a feature to this file or table](2026-12-23-dearbuild/app-architecture.md#trace-a-linked-feature). The source map identifies possible connections. It cannot confirm which branch ran in production.

## The experience map

The product as users see it, not as files: **section › area › screen › feature**.

- **Sections:** CRM (`/admin`), Studio (`/studio`), Public website (`/[domain]`, `/sites`, `/widget`), Platform admin (`/platform`), DearBuild (`/dearbuild`), Account & onboarding (everything else). Platform admin and DearBuild are private to Estio.
- **Screens** are derived from every Next.js `page.tsx` route by `lib/build/experience.ts`, with no model call. For example `/admin/conversations/[id]` becomes "CRM › Conversations › Detail". On 2026-11-03 this produced 142 screens in 61 areas.
- **Features and journeys** sit under screens. The daily review drafts them as it reviews each screen, in the same run with no extra model turn, and screens with no description go first. A draft is kept separately (`draft`) and is never approved intent. **Confirm** makes it the screen's description and approved intent and adds its features as feature records (`contains` links). **Discard** removes it. The owner can still add or edit features by hand.
- **Code files** stay attached as evidence and are not shown. Import links let a change to shared code mark every screen that uses it stale.
- On the page The app is a list of sections; a section opens to its pages (names only, never addresses), a page opens to its description, its features (each opens in the Product list), work touching it, rules and watched links, with its address shown there. Changes go through Talk. Owner renames are kept (`naming: "owner"`). The worker re-scans whenever the repository changes, even while the queue is paused, because scanning is read-only and costs no tokens.

## Models

- The worker reports T3's current model catalog on every poll, read from T3's own model manifest. New releases and newly enabled providers appear automatically as **Not allowed**.
- The owner allows models once in Settings, each for everyday (Routine) or hard tasks. Guidance notes in `lib/build/model-guidance.ts` suggest a level. Only approved models ever run.
- Routing picks an approved model at the task's assessed difficulty, then any other approved model. When a subscription limit is hit, it falls back to the other provider.
- Effort is T3's default for each model, because the T3 command line cannot set it.

## How to work on the factory

- **Propose a change** in Talk on the DearBuild page, or in conversation. Say what friction it removes and whether the system could decide it instead of the owner.
- **Agree before building.** The owner approves direction (see the roadmap). Record each decision in the decision log below and, where relevant, in `how-the-app-works.md`.
- **Keep it small and reusable.** Reuse Build's tables (BuildNode, BuildEdge, BuildJob, BuildControl) before adding new ones. Keep one name per concept.
- **Keep the page simple.** No new tabs or forms; anything the owner should understand goes here, and the page stays conversation-first. Every factory change updates this page (Capabilities, roadmap, decision log) and, if the loop changes, `lib/build/factory-guide.ts`.
- **Verify, then deploy.** Run the focused tests (`npx tsx --test lib/build/*.test.ts`). Deploy with the owned workflow from the isolated release checkout (see current status), and update [Build workspace](build-workspace.md) with the evidence.

## Roadmap

The [release history rehearsal](2026-12-20-dearbuild/publication-map-storage.md) preserved the earlier feature name, later rename and missing links across a database restart. A restore of only the public and Studio schemas omits this history. Restore the private schema from the same backup before relying on earlier comparisons. Keep the original verification keys available separately. No live capture runs yet.

Before a shared trial, repeat the [owner checks](2026-12-20-dearbuild/owner-trial-audit.md) with a compatible fallback and verified access. The story grouping rehearsal covers local fixtures only.

In the local trial, choose an edition and ask a question without selecting a feature. [Read the suggested decision and its original feedback](2026-12-20-dearbuild/owner-advisory-choice.md). To use that feature, choose **Select suggested product**. Choose **Preview guidance** again to check the answer for that feature.

The [lookup interface](2026-12-20-dearbuild/owner-lookup-ui.md) passed a [restored Library check](2026-12-20-dearbuild/owner-lookup-journey.md) through the actual handlers. The [local proxy checks](2026-12-20-dearbuild/owner-lookup-runtime.md) ran separately. Both used simulated sign-in. Verify live authentication, worker shutdown and the intended rollback build before any shared trial.

Task 2.6c1 tested a read for one assigned task. A local adapter still needs independent authentication of the calling harness and its current run.

Task 2.6c3a separates the first question from task approval. Live use still requires verified enrollment and revocable owner permission for each disclosure.

In the local pilot, open **Saved comments** and select a Library comment. Compare the features and their Product overviews. Use [Review filing](2026-12-20-dearbuild/association-owner-view.md) to record an idea, request or undecided comment. The [filing API](2026-12-20-dearbuild/association-owner-api.md) checks the original owner and the full comparison again. A rename can require a new selection. The owner can review earlier changes or remove the assignment without deleting the original comment.

If the reply is lost, **Retry same change** resubmits the original request. A successful retry can return a receipt for an earlier change. Check **Current filing** for the latest choice. Keep the workspace open during recovery. Reloading clears unsent drafts and pending requests.

Filing stays disabled without a separate server key. The [local proxy checks](2026-12-20-dearbuild/saved-comments-proxy.md) verified the public port for filing and Product memory. The [candidate proxy rule](2026-12-20-dearbuild/review-proxy-rules.md) also covers the exact Review and Library POSTs. It leaves Library GETs unchanged. The forwarded port cannot authorize a reviewer. Live forwarding and signed-in acceptance remain open.

The [sharing service](2026-12-20-dearbuild/guidance-service.md) links the new feedback and proposal to the original filing in a [private consent record](2026-12-20-dearbuild/guidance-consent-storage.md). A failed transaction leaves no partial submission. The [ordinary writer](2026-12-20-dearbuild/guidance-write-guard.md) blocks linked approvals, edits and reuse of linked feedback. The [database guard](2026-12-20-dearbuild/guidance-storage-guard.md) also blocks older writers on the migrated test database. It leaves previously accepted decisions unchanged.

The [offline owner review](2026-12-20-dearbuild/guidance-owner-review.md) previews one pending rule and the feedback it cites. The original owner separately confirms acceptance or dismissal with a project-visible reason. The [database operation](2026-12-20-dearbuild/guidance-review-storage.md) checks the original owner and current filing. Only acceptance adds guidance to Estio briefings. A later filing correction preserves that decision. No application endpoint offers this review yet.

The [approval test](2026-12-20-dearbuild/guidance-admission.md) holds a release lock until the decision commits. After a release change, start a fresh preview for a pending decision. If the reply was lost, check for the original receipt first. The approval account cannot switch releases.

Before enabling sharing, check linked approvals against trusted owner records. Repeat this check after a restore. Verify the actual application and rollback privileges. Keep sharing disabled until the private owner review path passes these checks.

The [Library launch service](2026-12-20-dearbuild/launch-reservation.md) preserves used and canceled reservations in PostgreSQL. The [Review handler](2026-12-20-dearbuild/launch-http.md) can issue and collect a reservation in tests. It requires independent server evidence. The application supplies none. Drain old grants and sessions before any protocol change.

The [reserved browser client](2026-12-20-dearbuild/reserved-browser.md) starts and ends a session in the local test. An interrupted launch can leave a reservation until cancellation or expiry. The browser can repeat the request even when the application sends it once. Reject duplicates and require a new user action after a failed launch.

In the [offline Library test](2026-12-20-dearbuild/reserved-picker-journey.md), a lost reply left the comment and goal in the editor. **Try again** sent the same submission after access checks. **Done** ended Review and restored the Library controls. The original owner could still read the comment. Saving alone created no task, decision or delivery.

The [two-slot browser test](2026-12-20-dearbuild/browser-proxy-journey.md) verified that repeated Save requests produced one original note per database. Normal Library visits received no Review code or proof in this test. The separate [pin view](2026-12-20-dearbuild/reopen-placement.md) can locate a visible control after a label change. It withholds the marker when placement is uncertain.

The [reopening test](2026-12-20-dearbuild/capture-reopen.md) followed one new comment from **Add source** to the same control after a rename. The production workspace still hides **Locate in Library**.

In the [authorized test view](2026-12-20-dearbuild/locate-saved-view.md), open **Saved comments** and select an original. Choose **Locate in Library**. Check the new tab for the marker. A successful transfer does not confirm that the control is visible. The [Library tab](2026-12-20-dearbuild/locate-saved-pin.md) receives only the placement. The comment, goal and unsent filing edits stay in DearBuild.

A page comment applies to the whole page. A region describes the area at capture time. A missing or ambiguous control requires reattachment. The original stays available in DearBuild. Close the Library view to return to the draft.

The [reserved note handler](2026-12-20-dearbuild/reserved-note-http.md) accepts an exact retry while the original session and capture remain valid. A receipt confirms storage only. The owner can read the original after ending Review. Keep live saves disabled until the server can verify capture evidence and hold the deployment lock through commit.

In the [two-slot release test](2026-12-20-dearbuild/serving-review-runtime.md), each local web slot verified the serving files and held the [release lock](2026-12-20-dearbuild/publication-admission.md) during Save. A rollback invalidated earlier tabs, even when the files matched again. The live application and deployment script do not use this check yet.

The [offline Save test](2026-12-20-dearbuild/capture-boundary.md) showed that closing a Library tab can leave a submitted comment in **Saved comments**. Closing the tab does not cancel a request already sent. In the same active editor, use **Try again** to recover a missing receipt. After exit or a release change, check **Saved comments** for the original before entering the comment again.

The test used a browser report for the selection. The server verified the session and release. It could not verify what was visible on screen. The current Review handler rejects this report. Live saves remain disabled.

To find a comment by feature, open **Product → Filed comments** for a confirmed Estio Studio feature. Choose a row to read the original comment and goal. Open **Delivery evidence** to check which filing a receipt concerns. Choose **Back to filed comments** to return to the same row. Use [Older comments and Newer comments](2026-12-20-dearbuild/feature-comments-paging-view.md) to browse up to 20 references per page. An empty page can still have older entries. A warning identifies missing evidence. Choose **Refresh filed comments** to return to the newest page. A changed filing requires a new selection.

In the offline pilot, open **Saved comments** and select an original comment. Choose **Check delivery**, then [**Preview routing**](2026-12-20-dearbuild/routing-owner-preview-view.md). **Routing advice** explains what needs attention. **Delivery evidence** shows any earlier attempt or receipt. The preview sends no message and starts no work.

The [comparison test](2026-12-20-dearbuild/routing-outcome-choice.md) distinguishes keeping notes from warning about duplicate imports. The [clarification test](2026-12-20-dearbuild/routing-owner-clarification.md) checks a choice against the complete set of confirmed purposes. If the chosen discussion is busy, the owner must wait. A different discussion cannot take its place. The current harness cannot independently verify the destination without reading messages. These choices remain offline.

In the [offline choice screen](2026-12-20-dearbuild/routing-owner-clarification-view.md), choose **Check delivery**, then **Preview routing**. Read the confirmed purposes. Choose the result you want or leave the question unanswered. The choice requests advice only. A change to the filing requires a new comparison. The normal Workspace still uses the existing preview.

For example, a comment can move from **Import video** to **Search sources** while a reply is missing. The earlier attempt still concerns **Import video**. Choose **Refresh delivery** after a correction. Choose **Preview routing** again to check the new filing. Closing the check preserves the filing draft and recovery details.

In the [offline owner view](2026-12-20-dearbuild/guidance-view.md), open **Saved comments → Project guidance**. Choose **Write project submission**. The four fields start empty. The project can read the feedback, proposed rule and both reasons after sharing. Keep private details out of those fields and the review reason.

Choose **Preview submission** to check the audience, feature and wording. Choose **Share with project** to create a proposal. Review it separately before acceptance or dismissal. Only accepted guidance enters the [briefing](2026-12-20-dearbuild/review-guidance.md). If a reply is missing, choose **Check receipt** before reloading. A reload clears the local draft and recovery request. The application page keeps this feature hidden.

The [single-comment test](2026-12-20-dearbuild/one-library-story.md) followed one **Add source** pin through a rename to **Import video**. Before approval, the question about duplicate URLs had no accepted answer. After approval, the Estio briefing recommended reusing the source and keeping human notes. The owner could open the original project feedback from its citation. The agent briefing contained the citation and omitted the feedback text, private comment and goal. This example used a disposable database.

The [private guidance API](2026-12-20-dearbuild/guidance-entry.md) separates sharing from approval. Both actions remain disabled in the application. In the [owner review test](2026-12-20-dearbuild/guidance-evidence.md), the owner had ten minutes to confirm a decision. After a lost reply, a receipt check recovered the original decision without submitting it again. A failed decision required a fresh preview.

The [guidance proxy checks](2026-12-20-dearbuild/guidance-proxy.md) cover both local web slots. The disabled routes returned a private 404 to an authorized owner before reading the submission. A 500 during a Clerk rewrite needs investigation. Check the Next listener name and the original request evidence. Keep the public host and origin checks in place.

Follow the [operator rehearsal](2026-12-20-dearbuild/publication-rehearsal.md) before any release integration. A filtered restore can omit private evidence and reopen restricted functions to other database users. Keep access closed until the records, permissions and release checks agree.

The [restart test](2026-12-20-dearbuild/routing-restart.md) stopped the delivery process before dispatch, after dispatch and after acceptance. Recovery sent nothing. An unresolved attempt stays on hold until the original destination can confirm the outcome. A correction does not authorize another send.

For example, the owner moved a request from **Import video** to **Search sources** after the simulated destination accepted it. The [delivery status](2026-12-20-dearbuild/routing-owner-status.md) linked the late confirmation to the earlier filing. **Search sources** remained the current filing. A delivery receipt confirms that the destination accepted a reference. It does not show whether an agent read it or started work. Live delivery remains disabled.

The [4.2b inspection](2026-12-20-dearbuild/routing-inspection.md) supplies one destination status for the read-only preview. The current CLI cannot provide the required metadata without gaps or message access.

Done: T3 executor; catalog-driven model approval; system-decided difficulty, model and fallback; experience map from routes; opt-in daily review; watch list; feedback on results; review findings become proposals; policy auto-approval (record-only first); screen descriptions drafted by the daily review; conversation-first redesign (Talk, one page, Playbook) replacing the tabs and forms; usage gauges and usage-aware routing; merge assist with agent conflict resolution; product memory.

The [DearBuild plan](dearbuild-implementation-plan.md) sets the current order. Task 1.2 moves the private entry. Task 1.4 separates queue, heartbeat and inventory status in the workspace. Task 2.1b1 covers the first project-scoped operations. Task 2.6b3 still needs independent verification of thread ownership, worker destination and delivery receipts. The remaining reads, claims and worker paths still need isolation. Earlier ideas follow.

1. **Learning from feedback** ("prompts over settings", from DeepSeek): recurring redo and accept notes become standing guidance added to future prompts, which the owner can review.
2. **Widen auto-approval** once Record only has shown good calls, for example to small reviews or a larger daily budget.
3. **Screenshots on results:** each task attaches screenshots of the screen it changed, so results can be judged from the iPad.
4. **Notifications** (deferred by the owner, 2026-11-04): a single phone notification when something new appears under Needs you.

## Inspiration and watch list

External references and what we take from them. **Live in Build → The app › Watching for ideas** (built 2026-11-03):
- Add any link (GitHub, YouTube, any site) with why it's interesting. Each item shows why it's here and which screens it could improve. Suggested references can be added in one click.
- Each item is a BuildNode with `kind: "reference"` and `inspires` links to screens, with status watching / adopted / not for us.
- GitHub repos are checked once a day by the Mac worker (`checkGithub` in `lib/build/watch.ts`: plain API calls, no model, no credentials). The first check is the baseline, and later changes show as "Updated" until marked as seen.
- If the daily review is enabled, a changed reference with a linked screen takes priority. That review gets the change and the owner's note, and says what, if anything, the screen should adopt. Each change is queued once.
- Videos and other sites are one-off links, not checked.

| Reference | What it is | Taken / to consider |
|---|---|---|
| [coleam00/ai-software-factory](https://github.com/coleam00/ai-software-factory) | Thin layer over Archon: GitHub Issues as the queue, builder plus two reviewers, runtime check, merge gate, protected paths, holdout scenarios | Taken: separate executor (T3 instead of Archon), protected or sensitive paths, halt/pause. Rejected: dual reviewers (low-token mode) and GitHub Issues as the queue (Build's ledger instead) |
| [coleam00/factory-mission-control](https://github.com/coleam00/factory-mission-control) | Live dashboard of each factory's plan, issues and laps | Taken: Build is our mission control |
| [deepseek-ai/dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype) (MIT research prototype; video "NEW DeepSeek Harness – Super Agent") | A proactive repository agent: events from GitHub or chat become authorized tickets, each with its own session, and results go back to the conversation. A panel shows only what needs a person | To consider: attention budget (adopted as a principle); act only on request or written rule; record-only proactivity before widening; ask one question at a time; a panel that puts what needs a person first; "prompts over settings", where feedback tunes prompts instead of adding options; a ticket that resumes when the owner replies on its thread |
| Grok research notes (2026-11-03, see `project-coordinator-prompts.md`) | Coordinator, specialists, durable ledger, routines, evidence, approval gates | Taken: ledger, evidence before done, owner gates, start small |

## Decision log

- 2026-12-20. Keep the time of each Product observation separate from publication time. A later map cannot establish earlier links.
- 2026-12-20. Use current names to sort the visible Product list. Let the owner choose between matching records. Resolve only approved aliases and permanent links automatically.
- 2026-12-20. Use explicit job references for stored subjects before and after confirmation. A matching story name alone cannot assign work.
- 2026-12-20. Require active pilot ownership for the optional lookup trial. Suppress operator writes and automatic archiving, even with conflicting switches. Select the view from the server response. Require a reload if the response mode changes.

- 2026-12-20. Compare the requested result with the purpose of each discussion. A common page or title cannot decide where a comment belongs.
- 2026-12-20. Keep discussion inspection separate from history and delivery. A verified idle discussion grants no permission to send.

- 2026-12-20. Require the generation from the original reserved Library opening for both saves and retries. A rollback must start a fresh generation.

- 2026-12-20. Keep Library provenance private. Bind consent to the exact owner-written project messages and reasons. Require separate approval for a decision.

- 2026-12-20. Keep the original Library observation and each owner correction. An unfiled note remains valid. A request starts no work. A recovered receipt cannot replace a later correction.

- 2026-12-19. Show original Library observations through one workspace action. Keep the saved placement and release separate from current Product status.

- 2026-12-19. Keep a new conversation unassigned after search. Require separate owner confirmation before returning guidance for the enrolled destination.

- 2026-12-19. Keep the assigned task read disabled without independent caller and assignment checks. Keep browser authority and worker credentials separate.

- 2026-12-19. Keep reported thread IDs out of Talk history. Preserve older mirrors for recovery. A second copy of the report supplies no independent evidence.

- 2026-12-19. Bind worker HTTP access to the pilot repository and configured worker ID. Use a separate reporting credential. Keep startup admission and owner authority separate.

- 2026-12-19. Keep the pilot pinned to `estio-pilot` after existing authority checks. Do not infer membership or select a project from a request.

- 2026-12-19. Give DearBuild a separate entry and navigation. Keep the existing ledger and the Estio administrator gate. Preserve old bookmarks with authenticated HTTP redirects. See [local checks](2026-12-19/dearbuild-1-2.md).

- 2026-11-03: Build is the ledger and dashboard; T3 Code threads execute the work.
- 2026-11-03: No independent second reviewer (low-token mode).
- 2026-11-03: The owner approves models from T3's live catalog; no typing; only approved models run.
- 2026-11-03: The system decides difficulty and model; no owner difficulty or model choice on tasks.
- 2026-11-03: The product map follows the user experience (section › area › screen), derived from routes; files are evidence.
- 2026-11-03: Direction: remove friction, move toward autonomy; the owner gives feedback.
- 2026-11-03: Feedback on results: accept, or redo with a note that continues the same T3 thread.
- 2026-11-03: Watch list built: external references linked to screens; zero-token GitHub checks feed the daily review.
- 2026-11-04: Review findings become unapproved, auto-routed proposal cards; daily reviews close themselves.
- 2026-11-04: Policy auto-approval (Off / Record only / On), narrow deterministic rule, 3 a day; How it works tab mirrors this page.
- 2026-11-04: Screen descriptions (purpose, journey, features) drafted inside the daily review run; owner confirms or discards.
- 2026-11-04: For you is Build's default view: only what needs the owner, one at a time, with Later.
- 2026-11-04: Owner rejected the tabbed, form-based page as over-engineered. Build is conversation-first: Talk replaces forms, one page replaces six tabs (Needs you, The app, Progress, Playbook), settings move behind one button, and explanations live here rather than in the page. The agents' instructions are editable on the page; repository guidance and skills are shown read-only.
- 2026-11-04: Usage from QuotaCell's helper drives routing (no cost estimates). The conversation model is Auto with an optional choice per new conversation. Merge from the page: Build merges and pushes to the release branch; an agent resolves conflicts and Build checks its result before pushing; deploy stays manual. A product memory kept by Build and conversations goes into new threads. Notifications deferred; the worker stays on the local Mac.
- 2026-11-04: No file-count limit on tasks: scope lists files or folders and the fence enforces it; size only affects difficulty and autopilot. Plans contain independent tasks only; dependent steps are planned after a merge.
- 2026-11-06: Progress cards read as stories (concept, achieved, how it works, next, area), with technical evidence collapsed. Stored on the record's checkpoint, not the spec or a new table; parsed from a "Story:" section in every task report; settable by owner or worker for any record, including external work. Cards show area and status; difficulty and model moved into Technical details. No grouping by area beyond the area label, to keep the page simple.
- 2026-11-07: The Progress board (Next · Now · Done) is replaced by one Product list organised by what the product is: features, pages with work, background processes and technologies, each shown once with a status (Ideas grey, Doing now amber, Done green, hidden by default). Derived from existing records with no new table or stored mapping; work attaches to exactly one entry; technologies come from file paths. The app lists section › page › features without addresses. Merged work only says "not deployed" when the live release manifest shows it. The header drops the autopilot and model-count pills (both live in Settings) and Playbook is collapsed.
- 2026-11-07: Talk moves out of the way: a single "Talk to DearBuild" line, conversations in a side sheet with Close and "Done with this conversation", archived ones under Past conversations (reopenable). Conversations archive themselves when every task they started is finished, recorded on the plan JSON. Conversations and Product work link both ways.
- 2026-11-04: Results show the agent's own decisions ("check before merging") and every changed file, readable on the page. Agreed architecture decisions are kept as pinned product memory.


- 2026-11-07: Work subcards open their linked execution conversation through the existing Mac relay; returned-result replies use the same scoped Redo approval, and the planning conversation remains linked.

## Externally executing T3 work

Owner-authorized work already running in T3 can be recorded without dispatching another implementation. `lib/build/external.ts` writes the existing BuildJob ledger under `external-t3:<thread UUID>` (or `external-t3:<thread UUID>:<key>` when one thread reports several pieces of work), with immutable scope, revision-checked updates and bounded status/evidence history. External states never enter the worker claim/lease lifecycle, auto-approval or merge flow. The Product list shows these as reported external work; reports are not independent verification or release evidence. Stale reports retain their timestamp rather than pretending a live heartbeat.

An operator posts JSON to `/api/build/external`, with a private [reporting credential](2026-12-19-dearbuild/worker-identity.md). Keep this credential outside the worker environment. `node --env-file=.env.build-external.local --import tsx scripts/build-external.ts < command.json` is the client. For registration before the endpoint is deployed, an operator with existing database authority can use `node --env-file=.env.prod --import tsx scripts/build-external.ts --database < command.json`. Never copy credentials into commands or reports. Neither path queues work or authorizes merge/deploy.

Registration requires `threadId`, `spec` (the existing jobSpec), `status` and `note`, and may add `key` and a plain-language `story` (see Work stories). Updates require `threadId`, the last returned `revision`, `status`, `note`, and optionally `evidence` (required for `review` or `done`); omit `spec`. Status is working / blocked / review / done / failed. The returned ID and dashboard fragment are stable. External done means the executor reports completion, not owner acceptance, merge or deployment.

## Canonical integration and deployment

Build still merges reviewed task worktrees into `release/studio-go-live` with fast-forward pushes. A dirty shared checkout is preserved. Deployment uses the clean dedicated canonical checkout, never a task/sibling branch; production ancestry and current remote tip must both survive. The owned script enforces immutable inputs, a server-held lease, drift checks, rollback and a post-soak release manifest. [Release workflow](release-workflow.md) owns the procedure. No second dispatcher or CI platform is introduced.

## Conversation sync and plan cards (2026-11-07)

Open idle/waiting conversations are read from T3 alongside active turns: at most five of each per poll, oldest synced first, with the existing worker in-flight guard. Archived conversations stay untouched. This uses no model calls. A concrete scoped plan creates stable proposed BuildJobs; Product and the conversation show the same records. Exact initial `About "Name" (feature):` context attaches to one existing feature; directory scopes resolve existing source records. A replacement plan drops only earlier unstarted proposals and preserves started work.

Start on a task or plan uses the existing approval/dispatch path. A new provenance-bearing T3 user message exactly `Start` or `Start it` can approve an already saved preceding concrete plan once, including while its reply is still running. The most recent concrete plan must match the saved tasks; interim assistant text is never a plan. Historical messages are baselined, and Start before plan creation never grants later approval. The reported Onboarding conversation therefore remains Ready to start; this fix does not implement onboarding.

Acceptance: regression checks cover idle/waiting selection and the preceding-plan/user/provenance/replay boundary. Manual acceptance still requires signed-in Product/task linkage and desktop/mobile/keyboard checks; no production tasks were started during implementation.

### Preserved result recovery (2026-11-07)

A completed T3 turn can still be blocked by delivery verification. This is a verification failure, not a question for the owner. Needs you shows the execution conversation, exact verification errors and explicit Request changes / Restart attempt actions. Request changes sends the owner's note as another scoped implementation attempt; it is not a passive comment. Merge is shown only for a verified result; deployment remains a separate canonical release step.

Ignored untracked `.next/` output and `tsconfig.tsbuildinfo` are compiler artifacts, not delivery source. Tracked changes, non-ignored files and other ignored files remain fenced. `scripts/build-recheck.ts JOB_ID` previews re-verifying a failed preserved completed T3 result without another model turn. After exact repair approval, `--apply` changes only that unchanged task to review, retains prior failure evidence, and attaches a fresh diff and readable files. It does not approve a merge or deploy. Failed/active/question-waiting T3 turns cannot use this recovery.

### Conversation action implementation evidence

The [2.1b5b2 candidate](2026-12-19-dearbuild/action-attempts.md) keeps the action ID across checks and owner retries. Each claim gets a private attempt ID. An earlier report cannot advance a later claim, even on the same Mac. Upgrade both ends of the relay before use. Check an interrupted action through **Check conversation status**. Only an explicit retry permits another send.

Code: `lib/build/thread-action.ts`, `thread-merge.ts`, `scripts/build-thread-merge.ts`, worker action relay and the existing store/UI. Actions are claimed once under the Build lock and fence implementation dispatch. Interrupted running actions stay visible for explicit read-only reconciliation. Old `merge-poll` returns no work. No real provider, merge or deployment is exercised by verification; Git fixtures use disposable local remotes, and queue tests use disposable PostgreSQL. This is not a per-command security sandbox: T3 retains its configured permissions, while prompts, private receipts, pre-push verification and release guards constrain the supported workflow.
