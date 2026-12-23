# DearBuild owner workflow · 21 December 2026

This record follows the [owner audit](implementation-audit.md). On 22 December the release keeper accepted `4f6b123f7` and the operator updated the idle Mac relay. The subsequent [release history fix](change-history.md#prebuilt-release-evidence-on-22-december) passed signed-in verification on `a83487859`. The local checks below do not grant production access.

The [conversation workflow](task-questions.md) presents ordinary T3 questions one at a time. An unsent answer survives navigation in the same tab. The dashboard follows each task stage separately. **Plan from this answer** carries reviewed research into a separate task. Edits require approval. Native command permissions still belong to T3.

An owner can [select the exact product](task-questions.md#choose-a-product-for-an-unclear-plan) for a held plan before edits. The revised plan stays in the original chat. [Saving a rule during review](../2026-12-22-dearbuild/product-rules.md#save-a-rule-during-plan-review) requires the existing owner rule permission. Approval of a new rule invalidates the plan.

The [Mac upgrade check](relay-rollout.md) compares both web build IDs, available models and unfinished work. A previous relay can still serve questions. New tasks need a compatible planner heartbeat.

The [relay restart rehearsal](relay-restart.md) interrupts a real relay process after a simulated T3 send. The replacement recovers the original run without a second send. A late plan can arrive after the 15-minute timeout. The owner can check the original result and request a new plan. Expired tasks cannot restart automatic edits. Upgrade the web handler before the Mac relay.

An [unmatched Library request](conditional-routing.md#plan-an-unmatched-request) can now open a separate Review plan. The owner writes a new request. An expired offer can be checked again without losing that draft. This requires an enrolled planning policy. The live pilot has no such enrollment.

[Routing feedback](../2026-12-22-dearbuild/routing-feedback.md) keeps owner reports and corrections separate from delivery receipts. Its independent switch stays off. The [pin correction pilot](../2026-12-22-dearbuild/pin-correction.md) preserves the original and keeps a separate placement history. The candidate now has six additive migrations after the last pilot release.

The [busy discussion queue](conditional-routing.md#queue-one-reference-when-free) stores an explicit instruction for one discussion for up to ten minutes. The owner can check or cancel it after closing the tab. The queue requires a compatible PostgreSQL receiver and an independent active-session check. The standard T3 connection has no such queue.

The [discussion receiver](conditional-routing.md#postgresql-discussion-host--22-december-2026) records one reference and a signed receipt in one transaction on a compatible PostgreSQL host. **Find receipt** is available immediately after a queued request or lost reply. The standard T3 connection cannot perform the required conditional append. Live delivery remains off.

The [Library difference on Home](library-check.md#find-a-difference-on-home--22-december-2026) points to a fresh comparison. A shortcut can appear only for a dated test and its matching approved rule. The owner can check the result without sending a question or starting work.

The [release check on Home](release-follow-up.md#follow-a-release-from-home--22-december-2026) follows an accepted handoff until publication. It prevents another window from starting the same task during that interval. The [owner change history](change-history.md) covers edition filtering, older releases, original tasks and repeat publications. Settings includes a short guide to plan approval, external reports and Product rules.

The [full application rehearsal](full-application.md#task-evidence-and-delegation--22-december-2026) built all 103 static pages. The compiled application checked the preflight version and accepted both direct and delegation-capable relay heartbeats. It rejected anonymous chat access. See the listener limitation before changing how Next starts.

## What the owner can do on this candidate

1. Describe the outcome in Ask AI. Choose Review plan or Autonomous. Settings can limit the plan to one through six steps and request a fresh reviewer. The planner selects each step, model, effort and delegation within the allowed choices.
2. Open the approved guidance under a reply. Inspect either the decision or its original feedback. Check the [other tasks by stage](task-questions.md#related-work-in-ask-ai--22-december-2026) that informed the plan. A name match is advisory. Ambiguous scope requires clarification. Private comments and pending proposals stay outside the briefing.
3. Answer a question or request a revision in the same conversation. The new plan needs fresh approval. Revisions retain the original checkout and comparison base. They clear automatic push.
4. Cancel a queued step before the Mac claims it. Pause a running sequence after the current step. Use **Stop current run** to interrupt an eligible direct step. Reopen pending tasks from Home or Work. Use **Explain and replan** after a failed check.
5. Check Work → Recent changes. A task branch push, a release request, a published commit and current inclusion have different meanings. The open feed checks pending publication requests. Refresh the feed after an external release. Check behavior separately.
6. Choose a feature and edition in Product. Open a task under [Next](change-history.md#open-tasks-on-product--22-december-2026). Use **Linked chats and changes** for the full conversation history. Use **Open in Product** from a conversation to see the current feature. An unsent question stays in the tab.
7. On Platform, use the directory at phone width. Use an exact email to locate memberships in the selected edition. The action checks administrator access. The email stays out of URLs and response data.

Product, unsent preview and Ask AI show the [Library check](library-check.md) with its approved rule. **Compare rule and result** separates duplicate sources, human notes and retries. The server requires the current publication and exact approved citations. A difference returns an automatic plan to review. Production has no issuer set up by this work.

The [first coding prompt](first-question-evidence.md) can include that same signed check and a separately authorized list of open work. It checks both sources again before installation. The local supervisor records each one-use grant across restarts. A real destination and independent enrollment issuer still require verification.

The [same request from two devices](task-questions.md#repeated-task-requests) opens one task. Changing the mode cannot grant more authority to the first plan. The [release checks](release-follow-up.md#a-separate-release-before-delivery) also stop deployment requests for a known published commit. The server checks at approval and again before it releases the prompt to the Mac.

## Phone approval and relay verification

The [phone approval test](../../app/%28main%29/dearbuild/owner-task-relay.browser.test.ts) starts from a 390 px Chrome window. It submits the Estio Platform URL and a mobile layout request in **Review plan**. The first relay poll after planning leaves the temporary repository unchanged. **Approve plan and models** authorizes implementation and verification in the same simulated T3 thread. The relay stops at **Push task branch** until the owner acts. The test then approves a simulated push. It separately confirms the exact task commit for the release keeper. The same conversation receives evidence of a merge and a later rollback. See the [release follow-up checks](release-follow-up.md).

The [phone recovery test](../../app/%28main%29/dearbuild/owner-task-recovery.browser.test.ts) adds a requested plan revision, a failed check and a fresh approval before the correction. Work shows verification per commit. See [change history](change-history.md).

The [Autonomous test](../../app/%28main%29/dearbuild/owner-task-autonomous.browser.test.ts) starts with branch push unchecked. The owner selects push for this task. The relay implements, checks and pushes the change. It waits for separate deployment approval. The [lost-reply test](../../app/%28main%29/dearbuild/owner-task-lost-reply.browser.test.ts) shows publication and rollback even when the owner cannot confirm delivery of the deployment request. No second send occurs.

The test suite uses the real private handler, disposable PostgreSQL, the relay and a temporary Git repository. It simulates sign-in, T3 and the model replies. The simulated planner picks Astra low for implementation and Sol high for verification. The local commit changes a test component only. No live task runs.

The relay waits for delegated work and outstanding background work to finish before advancing. A response from the parent alone cannot confirm completion.

## Ask AI availability

The [relay checks](relay-rollout.md#subagents-and-remaining-models) now cover all remaining implementation models and the verifier. On a Mac without subagents, the planner can propose direct work. A requested fresh reviewer remains mandatory. **Check connection** refreshes availability and preserves the draft.

A Mac can supply planning and implementation models while the ordinary chat model is offline. **Ask only** stays unavailable in this case. Choose **Review plan** or **Autonomous**. If the selected planner is unavailable, choose an available planning model in Settings. The relay never substitutes another model.

Use **Check connection** on Home to refresh the Mac status without losing your draft. This action reads availability and saved defaults. It never sends your question. The [task question guide](task-questions.md) explains when an owner can answer in DearBuild.

## Account defaults

In Settings, choose a chat model, task mode, reasoning preferences, step limit and reviewer preference. Select **Save defaults for all devices**. New sessions load that profile. An existing tab keeps its choices until you load the saved settings. Old browser settings cannot enable autonomous tasks. Push and deployment permissions are never part of a profile.

Apply the [additive migration](../../prisma/migrations/20261221140000_dearbuild_task_preferences/migration.sql) before using the new dashboard. It creates a separate table with a restricted membership reference. It changes no current grants or task records. On rollback retain that table and use the earlier reader. The old list response stays unchanged. A new enrollment receives a different profile. Do not copy preferences across owner versions.

The combined [question tests](task-questions.md) and library-check.db.test.ts passed 31 checks with zero skips. The phone saved settings through a lost browser response. A fresh desktop context loaded them. Concurrent saves admitted one revision. Access loss blocked further writes. Re-enrollment had no prior settings. The test rejected invalid models, limits and persistent push or deployment choices. Focused TypeScript passed for 87 files plus imports with a temporary generated client. These tests overlap the previous run.

### Planning and implementation models

The local candidate starts new **Review plan** and **Autonomous** tasks with Astra 6.3 high by default. DearBuild selects the planner before T3 receives the prompt. The composer shows that choice before submission. If the selected planner is unavailable, the task waits for a valid selection.

| Phase | Recommended model |
|---|---|
| Read the request, research and plan | Astra 6.3 high |
| Small local change | Sol 6.2 low |
| Standard change with several clear parts | Sol 6.2 medium |
| Complex change, security or data risk | Astra 6.3 low |
| Verify the result | Sol 6.2 high |

The planner assesses each step, including work for a subagent. It explains any change from the preferred model. Review mode waits for approval of the plan and models. Autonomous mode continues within the existing task permissions.

Saved choices and existing tasks keep their model settings. To replace a saved schedule, open **Settings → Task preferences**. Select **Use recommended task models**, then **Save defaults for all devices**. This does not grant push or deployment access.

**Ask only** has a separate list of allowed models. New questions prefer Astra when available, unless the owner chose another model. The updated Mac relay requests and verifies high reasoning for a new Astra question when T3 reports support. Other questions use the available chat settings. A reply stays in the original conversation.

The [Astra input option](relay-rollout.md#astra-high-for-new-questions) keeps earlier Sol history available when adding Astra high to **Ask only**. It requires a compatible Mac and explicit web permission.

### Revise a plan with saved models

The local candidate lets the owner change reasoning preferences when requesting a revised plan. The original task keeps its own preferences until the owner opts in.

1. Open **Settings → Task preferences**. Choose an available planning model. Save the defaults for all devices.
2. Open the original task. Select **Request changes**. If the original planner is unavailable, the recovery option also appears beside the other replanning actions.
3. Check the listed differences. Select **Use saved model preferences for the revised plan**. Enter the correction and select **Revise plan**.
4. Review the new steps, models and verification before approving any edits.

Only the model preferences change. The new plan uses the existing checkout and original comparison base. The step limit, independent review requirement and Mac access stay with the task. Replanning always disables automatic push and requires review, even when the saved mode is Autonomous.

The request includes `savedModelsVersion` on the revision command. The server checks the current owner, locks the saved preferences and compares all five model choices before queueing work. If another device changed the defaults, the owner can check the new models without losing the correction. An accepted turn keeps its original receipt after subsequent saves. The relay protocol and database schema stay unchanged.

The [phone and desktop test](../../app/%28main%29/dearbuild/owner-task-replan-models.browser.test.ts) reproduced the missing recovery on the earlier dashboard. The candidate kept the correction when the owner cancelled and when another device changed the planner. It rejected altered limits, verification policy, model choices and automatic permissions. It recovered a receipt after another settings change. The existing model remained the default when available.

The private test copy included the separate Home shortcut at `a2b2652f4`. All 36 tests in 15 files passed with zero skips. Strict TypeScript passed for 125 inputs and their imports. Verification used offline Chrome, real handlers, disposable PostgreSQL, simulated sign-in and simulated T3. It did not contact the live Mac relay.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py scripts/build/{chat-task-bridge,chat-preflight}.test.ts 'app/(main)/dearbuild/'{owner-chat-tasks,owner-chat-plan,owner-product-revision,owner-product-selection,owner-scope-review,owner-task-replan-models,owner-task-availability,owner-task-model-setup,owner-task-recovery,owner-task-settings,owner-task-invalid-plan}.browser.test.ts lib/build/{owner-chat.db,chat-task-checks}.test.ts
```

### Start a task after another device changes the defaults

The local candidate checks the version of the account defaults on each new **Autonomous** request. If another device saved changes, the server refuses the old request before queueing it. Home keeps the draft and clears the push choice. Select **Load saved defaults** to apply the new mode, model preferences, step limit and reviewer setting. Check the draft before starting. You can also switch to **Review plan** with the current tab preferences. The owner must approve the resulting plan before edits.

The version describes the last account defaults seen by the tab. It grants no permissions and allows deliberate local choices. Saving defaults and starting an autonomous task take the same membership lock, including the first save. An accepted request keeps its original options, even after a later save. Checking an existing receipt creates no task. Changing the defaults cannot stop an active task. Use its pause or stop controls.

The new browser sends `defaultsVersion` only with a new autonomous plan. Older handlers reject this field. After a web switch, reload older tabs before starting autonomous work. The updated handler accepts an unversioned autonomous start only when no account settings exist. Review plans, questions, existing approvals and the Mac protocol remain compatible. The existing task preferences migration is required.

The [two-device regression](../../app/%28main%29/dearbuild/owner-task-settings.browser.test.ts) reproduced an HTTP 200 on the stale phone request before the change. It now receives 409 and confirms an empty queue. A concurrent first save blocks the older start until the transaction ends. An exact accepted receipt remains available after another save. The phone loads the new review mode and verifier, keeps the question and requires a separate choice to push.

The local candidate with the separate Latest release shortcut passed 77 checks in 22 files with zero skips. Strict TypeScript passed for 118 changed inputs and imports. Chrome used the real handlers, disposable PostgreSQL, simulated sign-in and a simulated relay. No live task ran.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-task-settings,owner-chat,owner-chat-tasks,owner-chat-plan,owner-task-relay,owner-task-autonomous,owner-task-duplicate,owner-task-close,owner-task-lost-reply,owner-task-recovery,owner-task-access,owner-task-availability,owner-task-filing,owner-task-recheck,owner-chat-journey,owner-task-model-setup,owner-dashboard}.browser.test.ts lib/build/{owner-chat.db,chat-task-checks,library-check.db}.test.ts scripts/build/{chat-task-bridge,chat-preflight}.test.ts
```

## Authority and recovery

- When delivery stops before the Mac receives the prompt, an owner can request a new plan against the last real answer. The stopped turn stays in the journal. An uncertain delivery after release cannot use this action. The service reserves room for the planned steps, verification, push and release within 50 turns.
- The relay advertises task protocol 2. Drain existing work before an upgrade. Install the web release first. Replace the idle relay next. An old Mac cannot claim a new task. Check the Mac connection and submit a supervised test after authorization.
- A lost reply can leave an encrypted completion on the Mac. The next poll verifies the project and resubmits only the acknowledged work result. A fresh completion can advance a workflow only once. The local receipt expires after 15 minutes. A crash before completion capture still requires reconciliation. Never resend an uncertain action.
- Recheck product guidance at approval and prompt release. Stop automatic progression when the approved journal changes. Free-text searches conservatively depend on every eligible product in the edition. Named selections depend on their own revision and journal.
- T3 retains command approval authority. The [owner question flow](task-questions.md) returns supported live questions and plan clarifications to the dashboard. Native permission prompts can still require the Mac. The reviewer request waits for delegated work. The [relay](../../scripts/build/chat-delegation.ts) checks the fresh child and its executed model separately from the parent’s answer. The checks still depend on T3 metadata. They cannot establish the child’s reasoning effort or prove its conclusions.
- Review mode requires a separate push. Autonomous mode can push a task branch when selected. Both require a fresh guarded deployment request. No owner preference in this change authorizes unattended production releases.
- Publication evidence follows committed predecessor records. The candidate builds a Git parent graph with no file names, subjects or authors. It archives the graph only for a matching publication. The display checks up to 128 releases, four additional graphs and 96 recent task events. It shows at most 24 changes. Missing evidence can leave a task at its last confirmed step.
- Preserve the new workflow reader on rollback. Older parsers can reject newer workflow records. Disable tasks and drain the relay before changing versions. Keep completed receipts and the release history.

## Access switches

The pilot uses `DEARBUILD_OWNER_LOOKUP_ONLY=1`. Its standard Build commands stay closed. Each extra action needs its own server permission and a fresh owner check. The table covers the private pilot only. A setting marked as a dependency does not enable its dependent actions by itself.

| Switch | Additional ability | Existing limits |
| --- | --- | --- |
| DEARBUILD_OWNER_PILOT_SETUP_ENABLED | Confirm the pilot catalog and explicitly approve a pilot suggestion | Requires the sole eligible owner. It cannot authorize a task. |
| DEARBUILD_OWNER_PRODUCT_RULES_ENABLED | [Write or correct a decision or goal](../2026-12-22-dearbuild/product-rules.md) | Requires pilot setup. Only owner-authored records in one edition are eligible. Disable this permission to stop direct writes. |
| DEARBUILD_OWNER_CHAT_ENABLED | Ask AI in DearBuild | Requires the [Mac relay and its own configuration](relay-rollout.md). Task execution and publishing have separate controls. |
| DEARBUILD_OWNER_SCOPE_REVIEW_ENABLED | [Review shared and edition rules for one task](task-questions.md#review-shared-and-edition-rules-together) | Requires owner chat, tasks and an explicit product. This can only request a fresh plan. It cannot grant edit, push or release permission. |
| DEARBUILD_OWNER_HISTORY_ENABLED | Open the author's original Studio Library comments | Requires the production review environment and enrolled owner. No writes. |
| DEARBUILD_OWNER_REPORTED_ENABLED | Submit a reviewer-reported Library selection | Requires history, [capture settings, independent evidence and admission](reported-runtime.md#operator-controls). |
| DEARBUILD_OWNER_FILING_ENABLED | File, correct or remove an assignment | Requires history and the separate filing key. No capture permission. |
| DEARBUILD_OWNER_PIN_CORRECTIONS_ENABLED | [Reattach or restore a pin](../2026-12-22-dearbuild/pin-correction.md) | Requires filing. It preserves the original selection. |
| DEARBUILD_OWNER_GUIDANCE_ENABLED | Share a separately written proposal and review it | Requires filing and the [guidance service](guidance-runtime.md). Approving a proposal requires a second explicit action. |
| DEARBUILD_OWNER_ROUTING_READ_ENABLED | Check delivery and preview advice | Requires the history switch and the same original author. No send or permission to act. |
| DEARBUILD_OWNER_LIBRARY_LINKS_ENABLED | [Review existing Library features](../2026-12-22-dearbuild/library-feature-work.md) against the current page | Requires pilot setup and filing access. No automatic import, assignment or sharing. |
| DEARBUILD_OWNER_ROUTING_AUDIT_ENABLED | Record owner feedback on routing | Requires filing and routing reads. No delivery permission. |
| DEARBUILD_OWNER_ROUTING_WRITE_ENABLED | Request [conditional delivery](conditional-routing.md) | Requires filing, routing reads and a separately enrolled receiver. Keep closed without independent destination evidence. |
| DEARBUILD_OWNER_COMPARISON_ENABLED | Compare two authorized Product observations | Requires the existing server-selected pair and verification key. No behavioral claim. |

The full operator workspace can replace daily rotation with one evidence question. Choose a watched GitHub repository linked to a page and confirmed feature. The owner gives a specific question. All Build administrators can see it. No model runs on configuration. The existing worker must have read-only review capability, current capacity and an approved profile. The queue must be active.

The service checks the local serving release, membership generation, confirmed links and recent source observation. The daily grant admits at most one job per UTC day. Each release, edition, feature, source digest and analysis version has one job key. A repeat check of unchanged content creates no new job. Research records include the dated source, digest and release. A changed source or revoked grant stops the lease at its next check. Earlier applications see this grant as disabled.

The [reported selection components](../../app/%28main%29/_review/reported.tsx) now own the launcher and editor lifecycle for an authorized POST response. The [reported runtime](reported-runtime.md) supplies the host and render ID after a signed request. The [direct TLS adapter](reported-runtime.md#direct-tls-and-release-observation--22-december-2026) reads and checks a complete browser submission against an operator observation. The current public proxy has no enrolled signer. Live Save stays closed.

## Independent projects

[Operator rehearsal](project-rehearsal.md) covers two local repositories, isolated review access and signed requests. Production still enforces the single-project constraint. Neither external onboarding nor new consumer endpoints are active.

## Remaining acceptance

- Verify a real phone task through revision, approval, execution, failure recovery, review and canonical release. Test a real permission prompt. Never use a successful local fixture as permission to act.
- Verify trusted original ingress, admission through deployment and rollback, private delivery to the real Library page and transaction roles. Leave live Save, filing, sharing and approval off until these checks pass.
- Establish independent destination and outcome evidence before delivery. Record an explicit criterion and verify its actual behavior on the serving release. A source comparison or outside research alone cannot establish behavior.
- Verify a second authorized repository, actual credentials and role isolation in a dedicated environment before any expansion.

## Sharing and routing

The [private guidance service](guidance-runtime.md) supplies separate sharing and review handlers in the full workspace. Both require explicit configuration and separate restricted database logins. The [pilot exception](reported-runtime.md) adds separate owner grants for filing and guidance. Ordinary Product memory writes remain closed. The owner writes a separate statement for the project. Acceptance needs a second decision.

The optional [routing service](../../lib/build/routing-handoff.ts) checks the selected discussion twice. Selecting a purpose gives no permission to queue work. The separate confirmation expires in 60 seconds. The owner must still have the same access, filing, delivery history, destination and worker assignment. The project lock serializes the 24-hour attempt limit. The limit comes from the operator and cannot exceed 100 attempts.

The [Saved comments view](../../app/%28main%29/dearbuild/review-note-delivery.tsx) requires a dedicated confirmation adapter. It can queue a reference. It cannot send the private comment, start work or mark a request delivered. A lost reply requires a delivery check. A rejected queue insert rolls back the attempt. The test destination uses a disposable outbox. The live application has no enrolled destination with an atomic comparison against the expected remote run. Leave dispatch off. A normal T3 message cannot replace that comparison.

## Busy discussion checks · 22 December 2026

At `1d6e4a9cc`, all 237 focused regression checks passed with five isolated Prisma clients. The follow-up ran 72 overlapping routing and browser checks. All passed. After adding a five-second limit on inspection, the queue test passed again, including cancellation during inspection. The final code at `afa0ac223` passed strict TypeScript for 237 changed files and imports, excluding the root instrumentation entry. Git whitespace checks passed. The existing Prisma `SetNull` warning remains. See the [verification details](conditional-routing.md#local-queue-checks--22-december-2026). No production data, Mac agent or runtime switch changed.

## Candidate regression checks

The combined run passed 346 tests with zero skips. The separate routing browser run passed 16 tests with zero skips. The Python deployment guard passed 11 tests. These runs used disposable PostgreSQL, local repositories, offline Chrome and simulated authorities. They did not change production. The relay bundle compiled without installation. The deployment script passed its shell syntax check.

Run from the candidate checkout. Set DEARBUILD_TEST_PG_BIN to a PostgreSQL 17 binary directory. Check for zero skipped tests.

```bash
export NODE_ENV=test
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
node --import tsx --test --test-concurrency=1 \
  lib/build/{library-check.db,owner-chat.db,owner-panels-api,owner-panels.db,agent-briefing.db,release-ancestry,release-evidence,release-impact-preview,routing-preview,routing-conditional-handoff.db,owner-lookup.db,review-history-api.db,publication-availability.db,publication-owner.db,publication-summary-api,publication-summary.db}.test.ts \
  scripts/build/{chat-task-bridge,t3-mcp,projects/connector.db}.test.ts \
  'app/(main)/dearbuild/'{owner-dashboard,owner-chat-journey,owner-chat,owner-chat-tasks,owner-panels,owner-lookup-journey,one-library-story}.browser.test.ts \
  'app/(main)/admin/platform-entry.test.ts' \
  scripts/{deploy-build-fingerprint,deploy-candidate,combined-release.contract}.test.cjs \
  lib/build/{worker-leases.db,watch-research.db,daily-scope.db,watch-receipts.db,workspace-view,workspace-scope.db,routing-owner-status.db,routing-owner-status-api,routing-owner-preview-api}.test.ts \
  'app/(main)/dearbuild/'{watch-research,release-status}.browser.test.ts \
  scripts/build/projects/console.browser.test.ts \
  lib/build/review-guidance-{http,owner}.db.test.ts \
  lib/build/routing-{clarification,inspection,outcome-choice}.db.test.ts \
  tests/dearbuild-capture/*.browser.test.ts
node --import tsx --test --test-concurrency=1 'app/(main)/dearbuild/'routing-{clarification,choice-journey}.browser.test.ts
python3 -B scripts/deploy-server-guard.test.py
bash -n deploy-local-build.sh
node_modules/.bin/esbuild scripts/build/owner-chat.ts --bundle --platform=node --format=cjs >/dev/null
git diff --check 0eb3d9889
```

## Final focused reruns

The 390 px chat journey reproduced loss of both approved decisions after a clarification and a stopped step. The server now retrieves the latest clarified search text from the same authorized conversation. It reads the current decisions again. The chat preserves the original full request. The regression and 21 other dashboard and relay checks passed.

The [operator tool](library-check.md) now prepares the two redacted statements and assembles the signed result. The subsequent briefing, routing and proof run passed 25 tests. These reruns overlap the combined suite. Both had zero skips.

```bash
node --import tsx --test --test-concurrency=1 scripts/build/chat-task-bridge.test.ts lib/build/owner-chat.db.test.ts 'app/(main)/dearbuild/'{owner-chat-tasks,owner-dashboard,owner-chat,owner-chat-journey}.browser.test.ts
node --import tsx --test --test-concurrency=1 scripts/build/library-proof.test.ts lib/build/{library-check.db,agent-briefing.db,owner-chat.db,routing-clarification.db}.test.ts
```

The shared client did not include both chat tables. I generated a temporary Prisma client from the candidate schema. I mapped @prisma/client to that output in a temporary TypeScript configuration. The strict check passed for all 81 changed TypeScript files and their imports. The whole repository exceeded the Node heap at the default limit and again at 4608 MiB. No full typecheck pass or Next production build is claimed. I removed the temporary clients and configurations. The shared dependencies and serving processes stayed in place.

## Release admission

The [operator check](../../scripts/deploy-review-admission.py) now runs inside the supervised transport. It checks ownership on each side of the database operation. The release script closes an enrolled gate before worker preparation. It checks again before migration and cutover. Failure and rollback have no auto-open path. The earlier rehearsal describes a baseline without these hooks. Follow the [current release procedure](../release-workflow.md#release-procedure).

The focused PostgreSQL run passed 49 tests, including the two new deployment cases. The Python server guard passed 11 tests. Strict TypeScript passed for 88 files and their imports. A concurrent writer delayed closure until commit. Missing independent read privileges, a still-open gate and a missing private schema stopped the operation. Tests used local sockets and substituted connection setup. The live services file, actual role grants, forced command and production switch still need verification.

```bash
node --import tsx --test --test-concurrency=1 scripts/deploy-review-admission.db.test.ts lib/build/{review-publication-admission,review-reserved-note,review-launch,review-launch-http}.db.test.ts
python3 -B scripts/deploy-server-guard.test.py
```

## Delegated implementation and verification

[Model evidence](relay-rollout.md#evidence-for-each-task-phase) distinguishes a setting from the actual model ID that T3 reported for a completed parent run. Each step has its own check. A queued push cannot inherit the verifier's confirmation.

The relay checks project membership of the thread, the direct parent, one new child, the approved model, the checkout and the branch. It checks the completed child run against the parent time interval. The service records only the confirmation status. It never uses the model's own prose as proof. Incomplete pages, stale runs and missing executed-model data withhold confirmation. Earlier unconfirmed work cannot advance automatically or by a manual push. Request a revised plan. No approval follows the revision.

The final combined run passed 82 tests with zero skips. Strict TypeScript passed for 90 files and their imports. The relay bundle compiled without installation. Chrome confirmed that an autonomous task with the push option selected could not push after the missing reviewer observation. A real T3 instance must expose the required child metadata. The tests used fixtures. They cannot establish provider support, the content of a review or the actual effort level. Check the real provider before enabling delegated tasks.

```bash
node --import tsx --test --test-concurrency=1 scripts/build/chat-task-bridge.test.ts lib/build/owner-chat.db.test.ts 'app/(main)/dearbuild/owner-chat-tasks.browser.test.ts' scripts/build/chat-inquiry.test.ts scripts/build/t3-mcp.test.ts 'app/(main)/dearbuild/'{owner-dashboard,owner-chat,owner-chat-journey}.browser.test.ts scripts/build/chat-delegation.test.ts lib/build/library-check.db.test.ts scripts/deploy-review-admission.db.test.ts lib/build/{review-publication-admission,review-reserved-note,review-launch,review-launch-http}.db.test.ts
```

## Release handoff

The implementation branch is test/dearbuild-phase-1. The release baseline is 0eb3d9889. Review all candidate commits after that baseline. Keep the checkout until reviewed integration. No release, live write or Mac installation is part of these runs.

Verify the owner dashboard and relay as the first release. Keep all additional switches off. Check the phone task and restart path before connecting any new writer. The remaining trust decisions require separate evidence from the running system. In particular, current T3 permissions do not let the relay answer native approval prompts. Keep the canonical keeper in control of deployment.

## Review a release from Home or Chats

Both views show each implemented step and the verification model and checks. Expand **Release steps and risk** for the task branch, base revision, canonical branch, command and operational effects. The checkbox applies to one task commit. The release keeper still owns the canonical merge and deployment. The owner must see the actual integration evidence if the scope changes. A request never proves publication.

The server checks consecutive successful implementation, verification and push receipts before queuing a release request. It repeats that check before releasing the prompt. The receipts must identify one owner, account version, policy, edition and T3 thread. Each operation requires its own run. The verified and pushed commits must match the final edit. The relay checks the remote task reference after push, before releasing the prompt and again after T3 model selection. The keeper must still verify the approved commit.

The focused run passed 33 tests and strict TypeScript for five changed files and imports. At 390 px, Chrome displayed both implementation steps and the skipped device check. The real handler refused a verification receipt from another T3 thread and a receipt for another commit. The test used disposable PostgreSQL and a simulated relay. No real release was requested.

## Product, related work and release checks

The pilot Product detail now shows the current state, proposed work, ideas, cited guidance and linked jobs. Settings lists which Library tools the owner can use. The [Library handoff](reported-runtime.md) describes the permissions for reopening a saved placement, filing, separate sharing and approval.

A plan could survive a change in related work while its Product revision and decision journal stayed the same. The new check compares the applicable work in the same transaction. The owner must review affected guidance before continuing. An unrelated job leaves the plan valid. Earlier replies retain their original citations.

The selected task can show its first observed publication even after it leaves the recent list. The open task checks an outstanding publication request every minute for up to 45 minutes. Use **Refresh task** to check a later rollback. The selected commit must match the successful release request. The first publication and current inclusion use separate observations. A historical publication remains visible after a rollback. A missing graph can leave inclusion unknown. No release observation proves current behavior.

The combined run passed 466 checks with zero skips before the final related-work and publication changes. The related-work run passed 45 tests. The broader follow-up passed 84, including the phone journey through merge and rollback. These suites overlap. The scoped TypeScript check passed for 65 files and their imports before the proxy changes. These tests used local observations, simulated T3 replies, disposable PostgreSQL and offline Chrome.

```zsh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 lib/build/{library-check,owner-chat,agent-briefing,briefing-work,briefing-search}.db.test.ts 'app/(main)/dearbuild/'{owner-chat-tasks,owner-chat-journey,one-library-story}.browser.test.ts lib/build/{release-evidence.test,serving-review-evidence.db.test}.ts 'app/(main)/dearbuild/'{owner-dashboard,owner-chat}.browser.test.ts scripts/build/chat-task-bridge.test.ts
```

## Release conditions for this candidate

The [proxy test](reported-runtime.md#signed-requests-through-the-proxy) now covers the exact opening GET, both signed POST destinations, a separate Review login and both slots. The ordinary proxy regression suite passed all 16 cases. The new private replay table and function require a second additive migration after the account defaults migration. They have no automatic grants. The review admission owner, the runtime logins and the root-only deployment services file require operator verification. The current public edge still has no verified issuer. Keep capture closed.

| Outcome | Local evidence | Outstanding acceptance |
| --- | --- | --- |
| Owner task from a hint | Planning, corrections, questions, pause, stop, checks and release review in one chat | Signed-in phone task with the new relay, direct stop check, actual child evidence and keeper acceptance |
| Reusable guidance | Selected or advisory feature, fresh approved evidence, related work checks and paired citations | Real first prompt in each supported external harness |
| Comment to decision | Reported capture, exact retry, Locate, filing and separate owner consent and approval | Enrolled original request signer, production roles, keys, release gate and live owner test |
| Discussion and release history | Conditional handoff rehearsal, queued reference, delivery history, publication and rollback evidence | Independent destination inventory, verified prior run and a destination that can enforce one conditional acceptance |
| Second project | Isolated console, repository maps, limited connectors, retention, disconnect and restore | Separate deployment, authenticated directory, live devices and recovery sign-off |

Keep deployment approval separate from task approval. A T3 permission can still need the native application. The pilot has no implicit permission to use a second project or to send a saved comment. Never substitute example approvals or measured results for an owner decision.

An earlier scoped TypeScript run used the 137 changed TypeScript files after 0eb3d9889 except instrumentation.ts. It included their imports and a private generated Prisma client. The check passed. The separate instrumentation server bundle compiled with esbuild. At this checkpoint only the test fixture used a production Next build. The [later full build](full-application.md) passed. The repository typecheck reported errors outside the changed files.

## Owner controls and remaining production work

On Home, open the Ask AI task that says **Review plan and models**. The plan explains the steps, models and verification. **Approve plan and models** starts only that plan. A revised plan needs a fresh approval. Home puts actions that need the owner before running tasks.

**Product rules → View suggestions** opens an optional collection on Home, Playbook or Settings. The count excludes recorded rules. Two suggestions for one feature show separate opening sentences. After approval, the screen identifies the original suggestion. Product shows the owner's actual decision. An external work result describes work in another workflow. Neither the work result nor a suggested rule can grant task approval.

A relay test reproduced an unavailable task route when T3 returned a short model list. A provider with null options could also stop the relay. The Mac now checks exact search results for configured models. It uses only explicitly advertised effort levels for that provider. Before each send it checks the catalog again. The relay needs a local upgrade after web integration. No test changed the running relay.

The [conditional routing implementation](conditional-routing.md) adds a third additive migration, 20261221160000_dearbuild_routing_dispatch. The owner can confirm a reference for a separately enrolled receiver. Recovery reads a signed receipt. It cannot send another message. A normal T3 send has no atomic comparison with the expected previous run. There is no live receiver. Keep delivery off.

The [independent project service](project-service.md) uses a separate database, directory, console and connector identity. The phone and desktop fixtures use local Chrome. Each scoped client negotiates its own permissions. A separate read-guidance grant can return the current owner rule, its reason and source. An owner can correct or withdraw a rule. The restore check retained both revisions and revoked the devices. The independent database scripts never run in Estio migrations.

### Release sequence

1. Integrate the reviewed candidate through the canonical release workflow. Verify the six additive migrations for account defaults, Review ingress, routing dispatch, [chat input](../../prisma/migrations/20261221170000_dearbuild_chat_input/migration.sql), [routing feedback](../../prisma/migrations/20261222100000_dearbuild_routing_audit/migration.sql) and [pin correction](../../prisma/migrations/20261222110000_dearbuild_pin_correction/migration.sql). Check the release guard. Keep new optional features off. Preserve accepted history on rollback.
2. Run the [read-only preflight](relay-rollout.md) after the web switch. Upgrade the idle relay. Check the real model catalog. Run a separately authorized phone task through clarification, plan revision, approval and verification. Verify the selected model and the child result. Keep native permissions and release approval separate.
3. Before opening Library capture, verify the original request evidence at the public edge, database privileges, signing keys and deployment admission. Test a retry and confirm one original. Open filing, sharing and approval separately.
4. Connect delivery only after the actual destination can accept a conditional request and return a durable receipt. Verify the first real project and external harness in their own environment. Confirm revocation and restore before broader access.

## Request routing checks on 22 December

The [new planning path](conditional-routing.md#plan-an-unmatched-request) at `9dcd1a83f` passed 231 checks across 35 files. This run used five isolated Prisma clients. It covered the private chat, Lookup, filing, routing and task workflows. A 390 px Chrome test recovered an interrupted response and kept the original unsent Home draft. Two windows for the same owner with different wording competed for one feature. One queued plan survived.

The [busy discussion watch](conditional-routing.md#watch-a-busy-discussion) at `d532762fa` passed 36 checks across five files. It used the current isolated client. This count overlaps the earlier run. A waiting token failed as a confirmation. Replaying a token or changing the purpose revision blocked the recheck. An idle result offered a fresh confirmation. The phone test saw no automatic send. Hiding the page stopped the timer.

Both runs had zero failures and zero skips. The scoped strict TypeScript check passed for 234 changed files and their imports, excluding root `instrumentation.ts`. Git whitespace checks passed. No new migration, activation, live prompt or release ran. The full combined run below predates these additions.

## Stop a direct run · 22 December

The [owner guide](task-questions.md#stop-a-task) explains the difference between stopping now and pausing after the step. At `1f72c4be7`, 105 checks across 29 files passed. After adding restart recovery, 18 focused checks passed. These runs overlap. No checks failed or skipped. The scoped strict TypeScript check passed for 241 changed files and their imports. It excluded root `instrumentation.ts`. Git whitespace checks passed.

The [phone test](../../app/%28main%29/dearbuild/owner-task-interrupt.browser.test.ts) lost both the T3 reply and delivery of the terminal observation. A new Mac poll delivered the observation without a T3 call. The owner saw one stopped task on Home and in Chats. A [completed run](../../app/%28main%29/dearbuild/owner-task-late-stop.browser.test.ts) retained its result without starting edits. A [different active run](../../app/%28main%29/dearbuild/owner-task-swapped-stop.browser.test.ts) received no interrupt. The [access test](../../app/%28main%29/dearbuild/owner-task-stop-access.browser.test.ts) checked competing requests, expiry and access loss.

The tests used offline Chrome, disposable PostgreSQL, a local MCP fixture and synthetic T3 runs. The Mac preflight now requires task evidence version 2. No new migration, live model call, deployment or relay update occurred.

## Delivery history and stop recovery · 22 December

The [delivery history](conditional-routing.md#read-delivery-history) at `70d19dc99` passed 187 checks in 23 files. The first focused run caught an old assertion that allowed only the Refresh button. The revised test requires both read actions. The final phone test uses the real private handlers and checks that 21 attempts yield the latest 20, with no writes or message sends. An earlier rejection remains visible after a correction. The history clears on access loss.

The [edit stop](../../app/%28main%29/dearbuild/owner-task-stop-edit.browser.test.ts) and [verification stop](../../app/%28main%29/dearbuild/owner-task-stop-verify.browser.test.ts) tests simulate a T3 wait failure after the stop command. A new relay poll resumes the original run without the interrupt tool. The edit test checks both the saved commit and uncommitted changes. The verification test checks that no push starts even with earlier permission.

All 20 stop and relay checks passed. The focused suites had no skips. The scoped strict TypeScript check covered 246 changed files and their imports, excluding root `instrumentation.ts`. Git whitespace checks passed. The tests used isolated PostgreSQL, Chrome, simulated authentication and local fixtures. They did not build or change the live application, connect a real discussion or replace the Mac relay. The [compiled listener check](full-application.md#stop-and-delivery-history--22-december-2026) subsequently passed with evidence version 2.

## Current combined verification

On 22 December, `f2c859adf` passed **2,086 tests across 261 files** in 22 minutes and 42 seconds. Zero tests failed, skipped or were cancelled. All six cases from the previous failed run passed together. This run used offline Chrome, disposable PostgreSQL, five isolated Prisma clients and simulated external services. It included the [Ask AI checks for earlier commits](change-history.md#earlier-commits-in-ask-ai--22-december-2026).

A separate run of 46 tests in 17 files passed before the full suite. Those tests overlap the full run. Strict TypeScript passed for 292 changed files plus imports with a private Prisma client. The root instrumentation entry was excluded. The [repository-wide typecheck](full-application.md#separate-typescript-results) has separate unresolved diagnostics.

An additional release contract expected schema sync immediately after the immutable input check. The new deployment script also checks that Review admission stays closed. At `8a6c9d85d` the contract now requires both checks before schema sync and traffic switching. The combined runner includes the contract in future runs. These two test files were the only changes after the full run. All 14 JavaScript release checks and 37 Python guard checks passed separately. The three release contract tests also passed in the isolated combined runner. The deployment script passed Bash syntax validation. The [full build](full-application.md#ask-ai-release-evidence--22-december-2026) generated 103 pages and passed the private listener check.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py
node --test --test-concurrency=1 scripts/{combined-release.contract,deploy-build-fingerprint,deploy-candidate}.test.cjs
for file in scripts/deploy-{lease-client,review-route,server-guard,wait-quiet}.test.py; do
  PYTHONDONTWRITEBYTECODE=1 python3 -B "$file" || break
done
```

All six [owner outcomes](../dearbuild-implementation-plan.md#acceptance-still-required) still require live checks. No external prompt, release or change to a running Mac service was part of this verification.

### Earlier run and targeted repairs

The 22 December candidate at `610d65ebd` ran **2,081 tests across 260 files** in 22 minutes and 40 seconds. Of these, 2,075 passed and six failed. No tests were skipped or cancelled. The run used offline Chrome, five isolated Prisma clients, disposable PostgreSQL and simulated external services.

- Two Library journeys timed out waiting for a popup after closing Saved comments. The dialog returns keyboard focus asynchronously. The [test fixture](../../tests/dearbuild-ingress/delivery/capture-reopen.browser.fixture.ts) now checks that focus returns before pressing Enter on Open Review. It keeps the original timeout and performs one launch.
- Four access tests stopped while loading the setup gate. The fixture omitted the filing access dependency. The [updated tests](../../lib/build/access.test.ts) load the actual gate. An additional case removes each required setting in turn and checks that the Workspace withholds Library linking.

All eight tests in the four affected files passed at `3b553ba6f`. A second run in a fresh archive passed all eight again. Both reruns were targeted. Those targeted repairs changed only tests. Strict TypeScript passed for 291 changed files and imports with a private Prisma client. The root instrumentation entry was excluded. All 37 local Python tests for deployment guards, lease checks, quiet periods and Review routing passed. No live release was attempted.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/one-library-story.browser.test.ts' lib/build/access.test.ts \
  tests/dearbuild-ingress/delivery/capture-reopen.browser.test.ts tests/dearbuild-capture/pin-correction.browser.test.ts
```

The [owner outcomes](../dearbuild-implementation-plan.md#acceptance-still-required) still require live checks. Start with one owner task and the Mac preflight. The [independent project changes](project-service.md#link-work-to-a-decision) stay outside the Estio database and web release.

### Previous complete pass

On 22 December the full DearBuild run at `8fd6b9bc7635d064ea9c5ffbde7f3d1746a4d236` passed **2,048 tests in 247 files**. No tests failed, skipped or were cancelled. The run lasted 20 minutes and 50 seconds. It used five private Prisma clients, PostgreSQL 17, offline Chrome and simulated external services. The existing Prisma `SetNull` warning remains.

- Two phone cases failed on `c08fe78bb`. Home stopped following a delayed task. A slow status check disabled the task button. Both now pass. [Pending chats](task-questions.md#reopen-on-another-device--22-december-2026) also gives the owner a destination for an ordinary question flagged in Work.
- Two restore cases on that base reached a foreign key error before testing the append-only trigger. Commit `b7c1fdd9f` includes the audit dependency in both disposable fixtures. The tests now exercise the triggers before and after restore. The fixture roles have no production grants.
- A focused run stalled waiting for a simulated HTTP error to finish. The revised test disconnects the request and waits for the browser failure event with a timeout. All 39 focused checks passed again. These checks are included in the full total.
- Strict TypeScript passed for 253 changed files and their imports, excluding root `instrumentation.ts`. Git whitespace checks passed. The [previous compiled application test](full-application.md) preceded the latest browser changes. The canonical build and signed-in checks remain outstanding.

The public version endpoint still returned build `5t44mfCZeNpgAW_yyyG24` at 06:13 UTC on 22 December. This matches the earlier release at `0eb3d9889`. No prompt, production write, release or Mac update ran during verification.

### Earlier combined run

On 22 December the full DearBuild run at `e7dfa5ffbb141f8840089b986b3c05e422de5b8e` passed **2,018 checks in 235 files**. No checks failed, skipped or were cancelled. The run lasted 19 minutes and 36 seconds. It included the focused checks below. The runner created five private Prisma clients and removed the temporary checkout. It used offline Chrome, PostgreSQL 17 and simulated external services. The existing Prisma `SetNull` warning remains.

The scoped strict TypeScript check passed for 231 changed source files and their imports. It excluded the root `instrumentation.ts` file. That entry has not changed since the previous full application build. This run did not build a release, update the Mac, send a live prompt or change production data.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py
```

On 22 December the focused suite at `e7dfa5ffb` passed **149 checks in 35 files** without skips. The phone and desktop checks covered repeated requests, revised plans, activation of Autonomous mode after an explicit decline, lost replies and independent publication. Two requests that previously reached the queue now stop before delivery. The first is a duplicate plan from another device. The second is a request to release an already published task commit.

An earlier run stalled while Chrome created a browser context. I stopped only the isolated test browser. The affected lost-reply case passed separately and again in the complete focused run. The checks used five temporary Prisma clients, private PostgreSQL, local Git, offline Chrome and simulated sign-in, model and release evidence. Use the same command below for either revision.

On 22 December, the [linked Product history](change-history.md#product-history) suite at `05a0989cf` passed **143 checks in 32 files** with zero skips. Phone and desktop Chrome opened a task from Product and returned to the same change. The opposite path reopened the correct edition from Work. A rename during browsing withheld the old pages until the owner refreshed Product. This run used five temporary Prisma clients, disposable PostgreSQL and simulated sign-in, model and release evidence. Focused strict TypeScript passed for 228 changed files and imports. It excluded instrumentation.ts. The Prisma SetNull warning remains. The previous full application build predates this change.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-product-work,owner-change-history,owner-panels,owner-lookup*,owner-library*,owner-dashboard,owner-chat*,owner-task*}.browser.test.ts lib/build/{release-ancestry,release-evidence,owner-panels-api,owner-panels.db,library-check.db,owner-chat.db}.test.ts scripts/build/{chat-*,t3-mcp}.test.ts
```

The [Saved comments journey](reported-runtime.md#older-originals-and-related-requests--22-december-2026) covers older unfiled originals, return focus and related requests. Feature guidance appears only after an explicit check. Both the history and filing switches retain their existing defaults. All 168 focused checks in 19 files passed on `92bbd00bc`. Strict TypeScript passed for 227 changed files and imports with a temporary Prisma client. The check excluded instrumentation.ts. The earlier full build did not include these history changes. The current Prisma SetNull warning remains.

The [isolated build](full-application.md#home-differences-and-long-conversations--22-december-2026) at `c81d8e37d` generated all 103 pages. The compiled listener denied anonymous Home access, including requests for Library evidence. The separate type check passed again on that commit. The web release, Mac relay upgrade and live acceptance remain pending.

On 22 December, the focused suite at `badd49850` passed **114 checks in 28 files** with zero skips. The 62 checks from the [question rehearsal](task-questions.md#several-questions-and-long-tasks--22-december-2026) ran again in this suite. All seven dashboard cases passed in the combined run. The separate strict TypeScript check passed for 219 changed files and their imports, excluding instrumentation.ts. The suite used five temporary Prisma clients, disposable PostgreSQL, local Chrome, synthetic authority and simulated T3. The Prisma SetNull warning remains.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  'app/(main)/dearbuild/'{owner-panels,owner-lookup*,owner-library*,owner-dashboard,owner-chat*,owner-task*}.browser.test.ts \
  lib/build/{owner-panels-api,owner-panels.db,library-check.db,owner-chat.db}.test.ts \
  scripts/build/{chat-*,t3-mcp}.test.ts
```

After the 1,993-check baseline, the [relay suite](relay-rollout.md#reproduce-the-22-december-checks) passed 110 checks. The follow-up preflight checks passed all 11 repeated cases. These counts overlap. They cover model evidence, independent reviewers, loss of a later model and recovery on the phone.

Run the following command from a clean task checkout with the repository dependencies, Chrome and PostgreSQL 17 installed. The runner tests committed HEAD in a temporary archive. It builds five private Prisma clients. It ignores uncommitted changes. Pass exact test paths after the script name to repeat a subset.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py
```

On 22 December the complete run on `154aa0c98dd9581a0808d3227a7ebc6baa399c5b` passed **1,993 checks in 226 files**. No checks failed, skipped or were cancelled. The run took about 18 minutes. The suite used offline Chrome, private PostgreSQL 17 databases, five generated Prisma clients and simulated external services. The existing Prisma `SetNull` warning remains. The runner removed the private archive. The separate strict TypeScript check passed for 210 changed files and their imports, excluding the root instrumentation entry.

The run included the [owner comparison](library-check.md#owner-comparison), the [first prompt after a new supervisor starts](first-question-evidence.md), the Platform phone task, approval and correction, publication history, Library capture, guidance, routing and separate projects. These checks overlap earlier focused counts. The last full production-mode build before that run used `c5ccb7f6b`. This suite did not replace the required release build.

After the run, the public version endpoint still returned build `5t44mfCZeNpgAW_yyyG24`. The candidate has no live acceptance yet. Keep the separately controlled writers, evidence issuers and incoming connections closed. Follow the [release sequence](#release-sequence) and [relay upgrade procedure](relay-rollout.md) on an approved release.

At `77d873d85`, all 107 focused tests passed with zero skips. They used five isolated Prisma clients. The [relay recovery checks](relay-restart.md#interrupted-reads-and-expired-tasks--22-december-2026) include a long answer, an interrupted result read and a late plan. The strict TypeScript check passed for 193 changed files and their imports, excluding instrumentation.ts. The earlier full build used `c5ccb7f6b`. This follow-up used focused checks only. The web release and Mac update remain pending.

At `c5ccb7f6b`, 91 focused tests passed with zero skips. They used five isolated Prisma clients. The [Ask AI checks](task-questions.md) include ordinary questions, separate review plans and source validation. The first run failed one autonomous phone test. The server could report a completed step and still show the Mac as busy. A controlled database test reproduced that ordering. The server now checks availability after reading the latest turn. The two affected phone tests passed separately and in the full focused rerun. No confirmation condition changed.

The combined run on `51e21a472` passed all 1,963 tests in 213 files with zero skips. The run covered the restored private records, immutable filing history, Platform layout, proxy rules and owner workflow. The existing Prisma `SetNull` warning remains.

After the stale notification fix, the focused run at `2aedcb088` passed 101 tests with zero skips. Those tests overlap the combined run. The focused run repeated the affected dashboard, phone, relay, handler, restore and host cases. Strict TypeScript passed for 163 changed files and their imports with a private generated client. The instrumentation entry and relay bundled separately with esbuild.

The earlier full repository typecheck exhausted its heap. That focused run included no full application build, signed-in phone run, Mac installation or production rollout. The subsequent [full build](full-application.md) used isolated settings. Follow the [release sequence](#release-sequence) before enabling any new access.

### Earlier combined verification

The combined run passed all 75 tests with zero skips. It covered the owner dashboard, chat, relay, lookup, pilot setup and separate projects. It used offline Chrome, disposable PostgreSQL, simulated sign-in and simulated T3 responses. The scoped strict TypeScript check passed for 156 changed files and their imports with a temporary Prisma client. The instrumentation entry compiled separately with esbuild. The earlier full repository typecheck exceeded the available heap. A full application build remains outstanding.

```zsh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 scripts/build/{chat-*,t3-mcp}.test.ts lib/build/owner-chat.db.test.ts 'app/(main)/dearbuild/'{owner-dashboard,pilot-setup,owner-panels,owner-chat,owner-chat-journey,owner-chat-plan,owner-chat-tasks,owner-lookup,owner-lookup-journey}.browser.test.ts scripts/build/projects/*.test.ts
node --test scripts/postgres/backup.test.mjs
python3 -B scripts/local-heavy-work.py run typecheck nice -n 18 node scripts/test-dearbuild-project-migration.cjs
```

The previous migration rehearsal stopped six migrations early. Prisma reported four missing tables. The [updated rehearsal](../../scripts/test-dearbuild-project-migration.cjs) checks the ordered list of all 25 DearBuild migrations including the new Ask-only column. Empty, populated, repeated and restored fixtures passed. It checked the sole administrator condition, revocation, old chat permissions, transaction rollback, private functions and current and legacy Prisma clients. Both schemas retained the existing SetNull warning.

### Restore a pilot backup

The unified export already captures the private schemas. The earlier restore selected only public and Studio. A restored ledger could therefore report a complete migration history while the private records were missing.

The [server restore](../../scripts/postgres/restore.sh) and [local drill](../../scripts/drill-unified-restore.sh) now use the same [DearBuild recovery procedure](../../scripts/postgres/dearbuild-restore.sh). Install the matching helper beside the server restore script. Review any separate maintenance copy before use. A web release alone cannot update a private maintenance copy.

1. Keep all clients and workers stopped. Verify the archive checksums, erasure status and retained verification keys. Use the existing restore procedure on a new isolated database. Never run the helper against a serving database.
2. Recover the private guidance evidence and publication observations from that same archive. If present, restore the discussion receipts without enrollment. Reconcile the independent host separately. Restore the release gate definition only. Start with a closed gate and no original launch tickets, release challenge or ingress nonces. The helper rejects partial pilot history, unexpected private permissions or missing evidence. Keep a failed target isolated for diagnosis.
3. Treat queued and sending chats as uncertain. The restored database cannot prove what T3 received after the snapshot. The procedure removes outstanding claims and the old relay heartbeat. Reconcile those conversations and any external deliveries against independent receipts before allowing new work. Never resend automatically.
4. Compare the restored histories with the trusted source. Expect the deliberate differences in temporary authorizations and unfinished chats. Verify retained signatures, login privileges, policies, membership changes and service identity before enabling any reader. Replace expired keys and permissions under separate authority. Keep Review closed through release verification.

The four backup tests passed. A PostgreSQL 17.10 fixture exercised the actual helper with a private socket and a separate non-login owner. It checked a missing contents entry, missing data in the dump, a connected target permission, repeat recovery, stale admission and two unfinished chats. It preserved an answered conversation, owner settings, private issuance and claim records and a publication observation. The test data do not establish production signatures. The full root-only server procedure, production backups, active roles and live credentials remain unverified. No production service or data changed.
