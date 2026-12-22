# DearBuild owner audit · 21 December 2026

**Verdict — private pilot available. The full owner workflow remains incomplete.**

The [original plan](../dearbuild-implementation-plan.md) asks the team to explain a decision once. A later agent should find the goal, applicable rule, evidence and open work. The owner should see where feedback went and whether the change worked. The [factory agreement](../software-factory.md) adds one linked conversation through implementation, corrections and release.

The dashboard can plan work. The biggest gap comes after the first plan. The owner can approve it, but cannot reliably manage revisions, permission requests, failed checks and release confirmation inside DearBuild.

## Follow-up · 22 December

The findings below describe the earlier serving pilot. The local candidate now lets the owner revise a plan, answer ordinary T3 questions and recover from failed verification. It also checks changed guidance before edits and retains publication history. Native command permissions still require T3. See [what is ready and what needs live verification](implementation-progress.md#release-conditions-for-this-candidate).

## What the pilot delivers

1. **Workspace — live for one project.** Home, Product, Chats, Work, Playbook and Settings share a private owner dashboard. The owner confirmed 40 features. The [14 setup proposals](../2026-12-20-dearbuild/pilot-import.md) require individual decisions. Catalog confirmation gives no approval. The list alone cannot establish that the map covers every screen or stays current after releases.
2. **Memory — partial.** Selected features can supply approved guidance and citations. Product can preview a question without sending it. A general Ask AI request can miss relevant guidance. The test for [a fresh agent conversation](../2026-12-20-dearbuild/pin-first-prompt.md) used simulated permissions.
3. **Library feedback — demonstrated offline.** The [Library test](../2026-12-20-dearbuild/one-library-story.md) covers a pin, filing, separate sharing, approval and a later question. The live [Review route](../../app/api/build/review/route.ts) supplies no trusted evidence. [Sharing and approval](../../lib/build/review-guidance-http.ts#L24) lack required production dependencies. The [pilot dashboard](../../app/%28main%29/dearbuild/workspace.tsx#L104) uses a separate view from Saved comments.
4. **Work and releases — partial.** Ask AI can continue a task in one T3 conversation. Routing a saved comment to the correct existing discussion is a separate capability. [Routing tests](../2026-12-20-dearbuild/routing-choice-journey.md) used simulated authority. [Behavior comparisons](../2026-12-20-dearbuild/behavior-comparison-journey.md) used local imports. A deployed file cannot prove that a user outcome passed.
5. **Independent projects — pending.** [Project access](../../lib/build/project-access.ts#L9) selects one pilot. Estio and Substo are editions of that project. A second repository, isolated roles, connector revocation, recovery and a second execution system still need acceptance.

## Findings in priority order

### 1. Keep the owner in DearBuild

[Task controls](../../app/%28main%29/dearbuild/owner-chat.tsx#L368) replace the normal reply box. The [server](../../lib/build/owner-chat-store.ts#L81) rejects ordinary replies on task conversations. The owner cannot say “keep step one, change step two” in that task. A failed check also leaves [no next command](../../lib/build/chat-task.ts#L80).

The [relay](../../scripts/build/owner-chat-bridge.ts#L207) waits while T3 needs input. Its [allowed operations](../../scripts/build/t3-mcp.ts#L18) include no permission response. A long run can appear offline. Availability expires 45 seconds after polling. A task heartbeat updates the turn while the [Mac loop](../../scripts/build/owner-chat.ts#L56) waits to poll again. An unclaimed request expires after two minutes. These are code paths, not measured incident rates.

**Pass condition.** Show one task card with the current step, blocking reason and next action. Allow changes, answers, cancellation and safe recovery on the same conversation. Invalidate previous approval after a plan change. Distinguish a busy Mac from a disconnected one. Never resend an uncertain action. Use supported, scoped approval controls. Show a clear Mac-only exception when T3 cannot delegate a permission.

### 2. Carry approved decisions into every relevant edit

The [briefing reader](../../lib/build/owner-chat-store.ts#L149) runs for a selected product. Automatic [follow-up steps](../../lib/build/owner-chat-store.ts#L308) reuse the saved evidence. The server checks product revision and access. A changed decision on the same product revision can escape that check. The Studio navigation preference also has its own prompt line.

**Pass condition.** Start with a plain question. Show the matched feature and cited rules. Ask only when scope is ambiguous. Recheck before each edit. Pause for a changed rule that affects the plan. Exclude private comments and unapproved proposals. Demonstrate the same result after a restart.

### 3. Preserve a correct release history

I reproduced a status regression in [Recent changes](../../lib/build/chat-task-server.ts#L66). I supplied a successful implementation, push and release request for commit A. With A current or previous, the feed showed Published. With two newer releases, the same task returned to Release requested. A release outside the task list also had no entry. The feed checks two exact revisions and includes two fixed historical entries.

**Pass condition.** Store each accepted release once. Verify which task commits it includes through Git ancestry. Keep historical publication, current deployment and verified behavior separate. Test a merge, two later releases, an outside change and a rollback. Show what changed, why, how, checks and date.

### 4. Set precise expectations for autonomy

The [planner](../2026-12-20-dearbuild/ask-ai-tasks.md) chooses steps, models, effort, delegation and a verifier from permitted options. Browser preferences guide these choices. Review mode uses one plan approval for edits, local commits and verification. Autonomous mode can also push a task branch if authorized. Both modes require a separate release request. The canonical keeper controls production.

The verifier shares the parent conversation. The relay checks the parent model. It cannot independently establish which child model performed the work. Test summaries come from T3. Independent verification and automatic deployment under a persistent owner policy remain future work.

## Recommended delivery order

1. **Prove one task from a phone.** Use the [Platform overview](../../app/%28main%29/admin/platform/page.tsx#L129). It still has a 780 px minimum table width and name-only search. Keep email search separate until access and privacy rules are clear. Request a revised mobile layout, amend the plan, approve once, recover a failed check and verify at 390 px and desktop width. Confirm one release and reopen its evidence. Repeat in Autonomous mode with the same release safeguards.
2. **Prove the original Library example.** Pin Add source, retry a lost reply and recover one reviewer-reported comment. File it without dispatch. Approve a separately written rule. Ask about a duplicate URL in a fresh conversation. Verify citations, edition isolation and the actual source count and notes. Sample answers are fixtures. The owner must establish real criteria.
3. **Connect routing and learning.** Verify the destination and current authority. Handle busy discussions, ambiguous goals, corrections and lost acknowledgments without duplicate delivery. Compare released behavior with approved criteria. Queue discrepancies for review. Add budgeted research only for specific evidence gaps.
4. **Expand after isolation tests.** Verify a second project and connector through revocation, backup and restore before opening onboarding.

## Evidence and limits

I checked release `0eb3d98894f1eb9b2f003e03669774fb1b4b2779`. The public Estio version returned build `5t44mfCZeNpgAW_yyyG24`. The local relay reported HTTP 200. The [live conversation record](../2026-12-20-dearbuild/owner-dashboard-chat.md#supervised-mac-acceptance) documents earlier T3 replies. I found no complete live acceptance record for a revised plan through verified deployment in DearBuild.

I ran 108 service and relay checks and seven offline Chrome checks. All 115 passed with zero skips. They used disposable PostgreSQL, local fixtures and simulated external services. The release regression used a separate in-memory simulation of the current and previous publications.

```zsh
DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,agent-briefing.db,release-ancestry,release-evidence,release-impact-preview,routing-preview,routing-conditional-handoff.db}.test.ts scripts/build/{chat-task-bridge,t3-mcp}.test.ts
DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 'app/(main)/dearbuild/'{owner-dashboard,owner-chat-journey,owner-chat-tasks,one-library-story}.browser.test.ts
```

This audit used no new live AI task, production data change or deployment. I did not repeat signed-in acceptance or recount approved decisions.
