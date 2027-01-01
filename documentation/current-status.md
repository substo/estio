# Current release and work

Updated 2026-11-08. This is the task/status source of truth; [architecture and decisions](how-the-app-works.md) owns product rules. Historical checkpoints do not override this page.

## Signup and first use · 1 January 2027 · task branch

[Both editions](2027-01-01-signup/verification.md) passed the shared production build and isolated first-use checks through a saved result and team entry. The [marketing pages and notices](2027-01-01-signup/public-websites.md) are public. The application changes remain on the task branch. Both apps still require approval. Review the Clerk environment differences, invitation delivery, full typecheck and policy decisions before promotion.

## DearBuild owner checks · 28 December 2026

The [five-phase acceptance record](2026-12-26-dearbuild/completion-review.md#owner-acceptance-on-28-december-2026) covers the live Estio feature confirmation and verified Autonomous push.
Work shows the Autonomous change as published. Private Review passed the signed check with access closed.
The one authorized session ended without a saved comment. Saved comments can still be read. Independent projects used two isolated repositories.

## DearBuild feature confirmation · 27 December 2026

Release `77d22007d` enabled owner review of linked pages. **Product → Review feature** showed the correct page and edition on phone and desktop. The owner check stopped before confirmation. [The acceptance record](2026-12-26-dearbuild/completion-review.md) separates production checks from the subsequent local chart and receipt changes. Library saves remain off.

## DearBuild knowledge workflow · 26 December 2026

Release `88961f1a9` passed production checks. The Library picker opened the same Ask only conversation on desktop and phone. The owner enabled historical analysis in Work. Product lookup, a cited Ask AI answer and Library drafts passed signed-in checks. See [the seven workflows](2026-12-26-dearbuild/completion-review.md) for limits and outstanding checks. Library saves remain off. The Estio project reader is connected. Work shows whether the latest tracked run has a recognizable lookup result.

## DearBuild web release (24 December 2026)

[Finish after push and Work summaries](2026-12-23-dearbuild/architecture-release.md#finish-after-push-and-work-summaries) reached blue at `2847a4959`. The owner can close a pushed task without asking for deployment. Work describes five earlier releases. Private Library saves remain off.

## DearBuild web release (23 December 2026)

[The architecture update at `cb677e73f`](2026-12-23-dearbuild/architecture-release.md#api-routes-and-data) reached green. Open **Product → App architecture** and select a feature. Expand **API routes and data** to find an indirect connection and its source lines. Private Library saves remain off.

[The previous web release at `8403676ea`](2026-12-23-dearbuild/architecture-release.md#closed-tasks-and-chart-access) adds **Chats → T3 follow-up**. The filter finds closed tasks still awaiting confirmation from T3. The architecture chart now rechecks access after returning to the tab.

[The Mac relay stays at `98a65624b`](2026-12-23-dearbuild/architecture-release.md#linked-paths-and-thread-recovery). Open **Product → App architecture → Linked features → Show path** to trace a feature to a selected file or table. **Chats** explains [why a T3 thread stayed open](2026-12-23-dearbuild/thread-settlement.md#why-a-thread-stayed-open). For an eligible step blocked before delivery, choose [Reopen in T3](2026-12-23-dearbuild/thread-settlement.md#reopen-a-thread-from-dearbuild) in DearBuild. The owner selects the next step separately.

The public script matched the build. Chrome timed out during signed-in verification. No live T3 conversation changed. Library saves remain off.

## DearBuild local checks (23 December 2026)

The [private Mac window](2026-12-23-dearbuild/review-session.md#private-mac-window) now has a local OpenSSH and Chrome test on both web slots. All 100 focused checks passed. Each browser saved one comment on the correct release. Withdrawal stopped further navigation. Production has no active Library route. The visible window and real owner sign-in still need verification.

The [Library session candidate](2026-12-23-dearbuild/review-session.md) separates private TLS from the public listener. The Review login can save a comment without permission to change user, project or Location access. The [closed check](2026-12-23-dearbuild/review-session.md#verify-the-web-process-with-admission-closed) verifies the signer and running release without accepting browser connections. After admission opens, the listener checks the current generation before accepting a connection and at each renewal. The production Library listener stays off.

The [operator workflow](2026-12-23-dearbuild/review-session.md#one-authorized-session-after-release-acceptance) now opens one independently approved session and confirms closure after withdrawal. Both local slots saved a new comment through Chrome with a [signed operator approval](2026-12-23-dearbuild/review-session.md#signed-approval-and-restart--23-december). The approval expires after 120 seconds. A new process refused reuse. Production still requires installation, independent signer enrollment, private routing, verified roles and signed-in acceptance.

## DearBuild owner workflow (23 December 2026, production)

The keeper accepted [the additional architecture links](2026-12-23-dearbuild/architecture-release.md#more-request-links-and-work-summaries) on green at `474cb9ad6`. The graph covers 120 requests, including 48 new connections. Work has descriptions for three earlier releases. The Mac relay remains at `2da871a37`. Both release checks passed. Chrome timed out during the signed-in production check.

Open **Product → App architecture** for feature dependencies. A new plan can include the source path for a selected feature. The Mac checks for pinned threads and unfinished work before settlement. Older closed tasks still require an explicit settlement request. The release check sent no prompt and settled no thread.

## DearBuild plan approval (23 December 2026, previous releases)

The keeper accepted [`79178d22d` on blue](2026-12-23-dearbuild/plan-release.md). The idle Mac relay switched to the same revision. Owners can change individual model choices during approval and request a second review before push. An expired reservation allows a new plan only after confirmed non-delivery. No migration was pending or unfinished. Private Library Review stays off.

The earlier release [`2730d79e1` on green](2026-12-23-dearbuild/astra-release.md) set Astra 6.3 High as the default for new questions and plans. Existing conversations retain their settings. The planner recommends a model for each step. The previous Full access grant remains in effect for new tasks.

All four migrations from `2730d79e1` completed. The keeper verified the backup and both health samples for each release. The relay reported all six reasoning options. Neither release check sent a live model request.

## DearBuild owner workflow (22 December 2026, previous release)

The Mac ran the relay fix from `3b5350792` with the existing grant. [One replacement Full access task](2026-12-21-dearbuild/relay-rollout.md#full-access-verification) completed planning, implementation and verification in one T3 thread. Signed-in Work showed the **Latest release** shortcut as a local commit, `a2b2652f4`. Verification passed. The task stopped before push. The original conversation still shows uncertain delivery and was left untouched.

The release keeper accepted `65b51f712` on blue with build `vbw14fJa2_IvLC0omkt26`. Green retired. Both health samples passed. No migrations were pending or unfinished. A signed-in check at 390 and 1280 CSS pixels found the Estio review once under **Home → Needs you**. Opening it kept automatic push off. The check sent no prompt and made no approval.

The release keeper accepted `0be6f4144` on green with build `Zro41UVjWv5xiHNJJq8hM`. Both post-switch samples passed. Migration `20261222120000_dearbuild_task_access` added two nullable columns. The ledger showed one application and no unfinished migrations. The queue and claims stayed empty during deployment.

An earlier supervised Review plan proposed explaining gaps in release history. DearBuild held it for product selection. The run did not establish the cause of the live warning. The signed-in dashboard now offers **Replan with full request** on that conversation. The check left it untouched. See [request recovery](2026-12-21-dearbuild/task-questions.md) before resuming.

The owner granted [Full access for new tasks](2026-12-20-dearbuild/ask-ai-t3-mcp.md#full-access-for-new-tasks) in Safari. The idle Mac switched to the relay from `0be6f4144` after the grant. The previous launcher was retained. The new process returned HTTP 200. The Mac verified all six task routes and subagent availability. The signed-in owner dashboard showed **Mac online** and **New tasks · Full access** after a fresh check. Existing tasks keep their original permissions. Ask only stays supervised. The acceptance check sent no live prompt and did not verify a real Full access task.

The [release reader correction](2026-12-21-dearbuild/change-history.md#prebuilt-release-evidence-on-22-december) restored **Work → Recent changes**. Signed-in checks found 128 entries across six pages, newest first. The list still warns about incomplete history. The visible window does not cover every earlier release.

The owner can reopen a task on a phone, revise a plan, approve its models and check the result. [Pending chats](2026-12-21-dearbuild/task-questions.md#reopen-on-another-device--22-december-2026) shows ordinary T3 questions in Work. Native permissions still need T3 Code. A plan approval cannot authorize deployment.

All six migrations applied. They cover preferences, review ingress, delivery receipts, chat input, routing feedback and [pin correction history](2026-12-22-dearbuild/pin-correction.md). Use the [release checks](2026-12-21-dearbuild/implementation-progress.md#release-conditions-for-this-candidate) and [relay upgrade sequence](2026-12-21-dearbuild/relay-rollout.md). Keep Library capture, sharing, delivery and project onboarding closed until their separate acceptance checks pass.

## Studio Trends Phase 4 (18 December 2026, task branch)

Estio and Substo share the recommendations, pattern review, channel results and preference controls. Latest and the review inbox remain available without ranking evidence. The two Phase 4 switches default off. Latest led the synthetic replay, and live provider permissions and ranking quality require a permitted pilot. See the [Phase 4 verification and release notes](studio-trends-phase4.md).

## Studio Trends phase 3: channel monitoring (2026-12-18, release candidate)

Estio and Substo can prepare monitors in Watched channels and manage them in Schedules. Trends shows coverage and the last successful check. Trends stays off by default. Scheduled reads require verified permissions and explicit consent. Production provider permissions remain unverified. The Phase 3 release waits for confirmed deployment of Phase 2, including its runtime grant migration. See [the Phase 3 handoff](studio-trends-phase3.md#phase-3-integration-handoff) and [release verification](2026-12-18-trends-phase3/release-integration.md).

## System Health (18 December 2026, release candidate)

Estio platform administrators can monitor both sites from [System Health](system-health.md). The collector uses private local reports. Independent recovery, external watcher activation and real message delivery require separate evidence. See [test results](2026-12-18/system-health.md).

## Platform backups (18 December 2026)

Estio platform administrators can open **Platform → Backups & recovery**. The [operator guide](platform-recovery.md) describes the scheduled checks, Mac copies and outstanding full-host recovery gates. A fresh export restored into a separate private PostgreSQL cluster at 12:31 UTC with 301 tables, 295 completed migrations and 1,475 media references.

## PostgreSQL handover (18 December 2026)

The release uses a private loopback database, server-only migration credentials and verified encrypted off-host backups. See [handover](postgres-handover.md), [backup operations](postgres-backups.md) and [local development](postgres-development.md). The release manifest and live checks establish deployment status. The historical October snapshots remain recovery evidence.

## Studio Trends phase 2: review inbox and safe import (2026-12-18, release candidate)

Library gains a Trends view between Imported and Watched channels. It adds a team inbox for public links, per-member seen state and team decisions. **Import link** creates or reuses one source and starts no work. The inbox shows Latest and stays off by default. Apply `20261219295000_studio_trends_review_inbox` and then `20261219295500_studio_trends_inbox_runtime_reads`. The latter grants the private runtime six table reads. Phase 2 can ship after the verified PostgreSQL handover at `0969fe10`, which includes Phase 1. See [Phase 2 tests, activation and smoke checks](studio-trends-phase2.md).

## Studio Trends phase 1: access audit and capability checks (2026-12-18, live in PostgreSQL handover)

Server-only code under `lib/studio/trends` adds the evidence register, a default-deny capability policy, read-only official-API connectors, redacted probes (`scripts/studio-trends-probe.ts`) and authority wiring for app, Location, membership, connection, permissions, fields, provenance, route and retention. Trends is opt-in and off (`STUDIO_TRENDS_ENABLED` and `STUDIO_TRENDS_LOCATION_IDS` unset). No route, UI, schedule or migration was added. No API capability is verified: neither app has Meta or TikTok app credentials for these products, and no YouTube probe key is configured. Only manual public links are granted. Blocked cases, probe procedure, pending live checks and the phase 2–5 handoff: [studio-trends-phase1.md](studio-trends-phase1.md). Plan: [studio-trends-plan.md](studio-trends-plan.md).

## Studio Automation pacing (2026-12-19, task branch)

Settings → Automation serves both apps. It manages each Location's YouTube pacing and links to Studio Schedules. Companion 113 uses an optional manual comments cap, workload-based intervals, and separate media and background budgets. Local holds keep source fetches and transcriptions queued. A platform rate limit or verification request stops covered work on the affected Mac. See [policy and release smoke](studio-automation-pacing.md).

## Studio Library YouTube comments (2026-12-17, release candidate)

**Fetch comments** runs on the paired Mac and skips video metadata. **Fetch details** still fetches metadata and comments. Both actions add rows by YouTube ID per Library source and video. Saved text and thread order stay available after a repeat, partial, or failed fetch. Older imports without YouTube IDs retain their saved text. Each fetch reports how many new comments and replies it saved. The Mac reports `sourceCommentsVersion: 1` before it can accept standalone requests.

On the reported Library source, the successful import job saved YouTube’s count of 57 and zero comment rows. The companion log shows one initial yt-dlp call on the fast audio path. That path printed the count before downloading without requesting comments. Normal imports now make a bounded, best-effort comments request after the fast audio download. The transcript can still save when YouTube rejects the comments request.

Disposable PostgreSQL 17 checks cover import and manual writes, duplicate batches, repeat fetches, retained text and order, and rejected stale leases. The browser fixture passed with empty and populated sections at 1280 × 800 and 390 × 844. Keyboard checks covered disclosure, Fetch comments, and reply expansion. The signed-in production page confirmed the original empty state. Live acceptance of the fix still requires the migrate-only release and a fresh companion heartbeat. Local release preflight measured about 19 GiB free on the shared build and companion volume. The documented release threshold is about 30.6 GiB.

## Conversational creation assistant (2026-11-21, local candidate, not deployed)

Create in the source Assistant and `/studio/content/create` now open one conversation with a bounded model→read-tool→observation loop (up to four calls per message), on-demand skills, a persisted next-steps plan and explicit **Use**/Undo on proposals. See [AI workflows](ai-workflows.md#conversational-creation-assistant-2026-11-21-local-candidate). Needs migration `20261121120000_studio_agent_conversation` and a companion reporting `studioAgentVersion` before it can run on a Mac; hosted OpenAI uses the same worker. No live provider call, signed-in browser acceptance or deployment has happened.

## Unified settings and Location AI routing (2026-11-20, local candidate)

`feature/unified-ai-settings` combines the shared Location order, model lists, per-task models and spending cap with the canonical staged-creation work. CRM and Studio link directly to the same `/settings` area and `/settings/ai`, where Location admins can connect OpenAI and Gemini keys. General, Team, Website, integrations, Connected computer and the other Location settings use the shared shell. The old settings pages have been removed. CRM-specific controls live under Conversations, Contacts, Live Assist, and Property media. Brand voice lives in Business Profile.

Studio text, CRM text and onboarding use the Location order through their supported adapters. Only a confirmed pre-generation failure can switch routes. A Mac may use only its owner’s subscriptions. Paid order steps use the Location’s shared budget. See [AI workflows](ai-workflows.md#ordered-fallback-chain-2026-11-20-local-candidate) for supported operations, fixed-model exceptions and release acceptance. The additive routing migrations follow the canonical staged-creation migration. Use `studio-companion-11` for the per-job Mac route and result-attribution protocol.

## Studio UX overhaul and source assistant (2026-11-19, local candidate, not deployed)

Library source detail is media-first (player/thumbnail, title, platform/channel, compact Description, section navigation) with a single-source assistant: typed/dictated reactions, explicit Save to My notes, reviewed linked idea, existing related-video search, and a bounded Discuss / Rewrite as note / Propose idea text operation over the same source (see [Source assistant](ai-workflows.md#source-assistant-2026-11-19-local-candidate)). The mobile drawer is a Radix Sheet (focus trap, Escape, focus return). Studio entry and Library show a connected-computer line; Connected computer leads with what the Mac can do and one fix per blocker. Needs migration `20261119140000_studio_source_assistant` and an updated companion (`sourceAssistVersion`) before the AI actions work; Save as written, idea drafts and related search work without them. No live provider call, signed-in browser acceptance or deployment has happened.

## Release

Live release, 2026-11-08 17:57 UTC: `c557b3cc4353dc2437454fda12784e744259aa1e`, blue, build `5Kniv9sNQz5VlzVjCQu0K`, fingerprint `61b6010b1199a0845230002c3cdf5e17bc66da2d2ebbbdd028631aa1c129bdf0`. Explicit owner-approved combined release includes the conversation-owned Build workflow, onboarding merge `f599c8fd`, and the lease-heartbeat fix. Owned migrate-only deployment exited 0; fresh build, upload, no-pending-migrations check, Caddy validation and soak passed. Public health/version and serving manifest match; required services are online with zero restarts; no rollback. Existing build/dependency warnings remain. Log: `/tmp/estio-thread-workflow-lease-fixed-20261108-deploy.log`.

The idle Mac relay was refreshed and reports this release as both scanned head and canonical head. Shared-root SIMRelay changes and concurrent untracked audit work were preserved. Onboarding is now merged and deployed. Build Start/feedback/Merge/Deploy use linked conversations; legacy direct merge dispatch is disabled. Existing split tasks retain their execution conversation. Verification includes 63 Build tests, 15 deployment tests, targeted strict compilation and the fresh production build; no artificial live model/merge/deploy action was submitted for acceptance. Signed-in mobile and real subscription execution acceptance remain open. Earlier prepared/failed-release entries below are historical evidence.

Prepared conversation-owned workflow (2026-11-07, not deployed): Start reuses the planning conversation; Merge and Deploy relay explicit approvals into the existing execution thread, with guarded pre-push verification and exact-revision deployment approval. Direct background merge polling is disabled. Interrupted actions are reconciled without resending; stopped actions accept scoped feedback and explicit retry. Verification: 63 focused Build tests, strict Build-slice compilation, disposable PostgreSQL queue checks and disposable Git remotes. Live provider execution and signed-in mobile acceptance remain unverified (shared preview tab limit). The candidate includes the owner-merged onboarding implementation `f599c8fd`; deployment needs approval of that combined release.

Verified serving release before this candidate: `7e3c4e4f`, green build `gptdcD5XICLKlvWXNAGIp`. Onboarding task `cmw6bt6e808oxa4dj64ssmia0` was recovered with approval, then the owner's dashboard Merge completed as `f599c8fd`. That onboarding code is merged but not yet deployed. The older failed-deployment entries below are historical evidence.

Current serving release, 2026-11-07 12:16 UTC: `7e3c4e4f3214613328fa7662fe3dc65693399d06`, green, build `gptdcD5XICLKlvWXNAGIp`. Owner-approved retry of the owned migrate-only deployment exited 0; no pending migrations, Caddy validation and soak passed, public health/version and serving manifest match, required application services online with zero restarts. Existing build/dependency warnings remain; no rollback. The idle Mac Build relay was restarted and reports the released head. Canonical checkout was clean; the shared root retains only its original SIMRelay change.

The exact approved recovery changed only task `cmw6bt6e808oxa4dj64ssmia0` from failed to review, retaining previous failure evidence. All 15 source files pass the corrected verifier; 23 onboarding and seven delivery tests passed. The onboarding implementation is preserved, unmerged and undeployed. Review offers Open conversation, Request changes and Merge; a guided dashboard Deploy action and same-thread planning-to-implementation lifecycle remain outstanding. Signed-in mobile/keyboard acceptance remains unverified. Log: `/tmp/estio-build-recovery-20261107-deploy.log`. Earlier failed-release entries below are historical evidence.

Latest serving verification, 2026-11-07 10:34 UTC: production remains healthy at canonical revision `e780413dc2dee2ce59267ab13b335485b2c30815`, build `lhRd-y7IaywWA6yYK6WCf`, blue. The Build conversation fix `251fc4bf` is committed and integrated on `release/studio-go-live`, but its owned migrate-only deployment failed during local compilation in the existing Next Google font loader (`lib/website/fonts.ts`, extension regex received no match). No upload, schema mutation or traffic cutover occurred. A read-only re-fetch currently returns supported font URLs for both website fonts; the failing URL was not captured, so a transient response is an inference. Retry awaits the deployment skill's post-failure approval. The Mac relay was not restarted against the older serving API. Earlier release entries below are historical evidence.

The fix adds idle T3 sync, visible proposed work/Start, and execution conversations opened from Work subcards with planning/task/T3 links. Returned-result replies reuse scoped Redo; history loading cannot replay historical Start. Verified with 60 focused tests, final changed relay/policy checks, strict Build-slice compilation, disposable PostgreSQL onboarding replay and an actual read-only CLI mirror. Signed-in mobile/keyboard acceptance remains open (T3 preview server tab limit). No onboarding execution was started by this maintenance work. Deployment log: `/tmp/estio-build-conversations-20261107-deploy.log`.

Resume verification 2026-11-07: a later canonical descendant `4b488e6404454d63284971929ce12a252f83813e` is now serving build `Gs8LWZGQRrreEn5_t1VOI`, blue. Its manifest and public version agree; both Library commits `e3563b75` and `b80fe410` remain ancestors and the import route is unchanged from the verified Library release. Required web/Studio/scrape/relay services are online with zero restarts. Fresh non-mutating origin checks on both domains again return tenant-guard 409 for valid public Origins and verification 403 for missing/cross-site/unrelated Origins. No duplicate deployment was run. Existing Build entry revision 8 preserves the story/spec/history and records this reconciliation. Authenticated import, production creator linking and companion generation remain unverified. The Library rollout below is historical release evidence, not the current serving build.

Library source/channel slice and public-origin import fix deployed 2026-11-06 from source `b7f5b6ccbc1c18ede5bd61580648da5a92c96ea7`, canonical `release/studio-go-live`, checkout `/tmp/estio-combined-release-20261105`. Live build `JdPUNcImpHWUj3bSyrix0`, blue/3001. Server manifest records fingerprint `a4826b32ec55bb650ca7c54987a905004b4cd043278dadb6922c9661dd636197` and previous serving revision `e317d7ce6fdf3a3c6bc94874d661337c1f3461d0`. The canonical merge retains the newer credentials, business-onboarding, Mac research and Build-story work; it adds task `e3563b75` and scoped origin fix `b80fe410`. No schema changes. Owned migrate-only workflow exited 0 with no pending migrations, Caddy validation/20-second soak passed, health/version match, required PM2 services online with zero restarts, no rollback. Green retained for normal drain.

Source details separate original description, saved transcript, AI summary/basis and human notes; editing is disclosed. Validated creator URLs/channel IDs survive import; watching uses existing channel records and transaction-owned links, with reverse source reads. This does not subscribe on YouTube or start monitoring. Automatic captions are not implemented; latest videos remain on existing Discovery. See [Library](studio-library.md) and [reuse audit](studio-library-reuse.md).

The user-reported import error was reproduced on both public hosts before release. The route now reuses the shared proxy-aware origin policy, requires a serialized HTTP(S) Origin, rejects cross-site requests and retains tenant/account checks. Live non-mutating POSTs on both domains now pass valid public Origins to the missing-tenant guard (409), while missing/cross-site/unrelated Origins receive the verification error (403). Exact reported long/short video URLs normalize to `KD71g4TK6Sg` in regression tests. These are not authenticated successful-import claims.

Verification: 54 focused tests, strict changed-module TypeScript, diff validation and owned production build passed. Real disposable PostgreSQL acceptance executes the actual import transaction/link SQL with only auth/network/summary execution stubbed: atomic channel/link save, reverse relation reads, channel-ID alias dedupe/retry, preserved human evidence, stale-version rollback, cross-tenant and revoked-membership rejection. Global build type validation remains skipped; no whole-project type-clean claim. Existing build/dependency warnings remain.

Signed-in acceptance: Substo existing source detail renders evidence/missing-evidence states, original-source destination, refresh action and keyboard Edit disclosure. Desktop 1440×844 and mobile 390×844 have document width equal to viewport. Existing channel detail renders its original channel link and explicit no-subscription/no-monitoring wording. Estio's signed-in empty Library renders. Viewport reset. Inspected legacy sources lack creator metadata, so production Watch action/link creation and populated reverse lists were not fabricated; those pass fixtures/disposable SQL and await a real user import/refresh. No production test import/save/summary action, paid test generation, pairing change or schedule activation was submitted. Companion/OAuth end-to-end acceptance remains unverified.

The first immutable build completed locally but its deployment shell was held before staging when the origin regression was reported, then ended with 143 without upload/schema/cutover. Its output is preserved. The corrected candidate received a fresh guarded build/deployment; no stale artifact, lock bypass or manual switch was used. Private evidence: `/tmp/library-source-channels-release-evidence`; successful log `/tmp/library-source-channels-origin-fixed-deploy.log`. The existing Library Build record/story is updated in place with release evidence; immutable spec and prior external history are preserved.

### Integration and preserved work

Canonical release remains the only deployment entrypoint. The shared working branch may fast-forward only when clean apart from its original SIMRelay change; preserve any concurrent edits. The task branch remains committed evidence, not a deployment source. Final integration proof accompanies this release. [Enforced workflow](release-workflow.md) and project AGENTS/skill remain authoritative. Existing deployment-key lease, identity, source and manifest guards remain enabled.

## Done

- One database: CRM public schema and Studio schema, canonical Location foreign keys, shared roles and realm authority. Runtime has no workspace/membership mirror dependency.
- Shared usage totals and fixed-script onboarding live. Totals are recorded application usage, not provider invoice reconciliation; missing historical usage is not guessed.
- Unified restore drill: 184 table inventories/digests, 83 migrations at snapshot time, zero invalid FKs, 471 media references. This predates the later tested profile migration; it is not a fresh restore of today's production.
- Removed workspace URL redirect/path helper and retired tenant-selection handler. Clean paths use active Location; old paths have no compatibility promise. Existing tenant-switch authorization and stale-command fences remain.

## Preserved recovery and data

`Location.studioWorkspaceId` is recovery metadata only (source-copy rehearsal still reads it), not runtime identity. Keep it until a separate backed-up, disposable-rehearsed migration preserves its map. Old source names/IDs in frozen SQL, import/recovery tools, receipt/checksums and immutable R2 media prefixes are intentional historical evidence. No content, records, media, backups, migration ledger or source project is deleted. All 471 old R2 keys remain unchanged. See [cutover](studio-merge-cutover.md) and [backup/restore](unified-database-recovery.md).

## Next three tasks / acceptance

1. **Done: final-build signed acceptance.** Actual CRM ↔ Studio clicks passed both directions on Estio and Substo. Library, Content, Knowledge, Discovery, Schedules and Onboarding rendered signed in on both domains; all twelve measured 390px document width at 390px viewport. Both retired workspace URLs showed 404; retired preference POST returned 404. Next: preserve this no-provider acceptance matrix for the next runtime release.
2. **Open, requires device:** sustained existing Mac companion diagnostics/local processing. A prior no-provider once-mode job succeeded and exited cleanly; that does not prove sustained processing. Use existing pairing only.
3. **Blocked on bounded spend authorization:** real onboarding draft/review/save using a specified model and concrete cost ceiling. Mock/disposable access, persistence and ledger checks passed; no real provider run is authorized. Ask the parent for that decision before paid acceptance.

4. **Gap 3 Related videos:** tier 1 (paired Mac's Chrome) and tier 2 (server Chrome through the Location's connected Android device network, isolated gateway listener) are built; tier 3 is the YouTube Data API fallback under the existing 50/day cap (usage pricing on top of the flat fee is still scheduled). See [Related videos](profile-google-youtube-discovery.md#related-videos-the-paired-macs-browser-2026-11-18-owner-decision). Live acceptance needs the Mac companion on `studio-companion-8` with Chrome and `youtube-login`, and for tier 2 an online bound Android device plus `DEVICE_TUNNEL_INTERNAL_SECRET` in the Studio worker environment.

Website editing/publishing and Clerk email delivery have no new live acceptance in this cleanup. Do not publish, invite or send messages merely to test. Substo CRM setup-pending is intentionally deferred. Free-form onboarding/search, more social integrations, billing, custom domains and proxy work are deferred.

5. **Local candidate, not deployed (2026-11-23): script to edited video on the Mac.** `studio.video_assemble` job + Make video action; see [AI workflows](ai-workflows.md#script-to-edited-video-mac). Needs migration `20261126100000`, a web deploy and the companion update to `studio-companion-14`; then one authorized live Mac job to prove it.

## Verify and release

- Focused routes/auth: `npx tsx --test lib/studio/route-context.test.ts lib/auth/tenant-context.test.ts lib/auth/host-routing-policy.test.ts`
- No-provider onboarding/usage/fetch checks: use existing suites in `lib/studio`, `lib/ai` and `lib/web`; never infer a real paid pass from mocks.
- Compiler: `npm run typecheck` (known whole-project baseline failures; report affected-file diagnostics separately). Next build skips type validation.
- Production build/deploy: `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` with actual `.env.prod` and Caddyfile. The owned workflow builds, backs up, verifies dependencies/schema/readiness, switches Caddy, soaks and checks services. No Vercel; do not bypass gates or edit checksums.
- Public release checks: `curl -fsS https://estio.co/api/health` and `/api/version`; Substo health is host-policy 404, not a failed database check.

[Deployment skill](../.agents/skills/deploy-estio/SKILL.md), [cutover evidence](studio-merge-cutover.md), [recovery runbook](unified-database-recovery.md), [onboarding design (historical v1 plan)](onboarding-chat-plan.md), [archived checkpoints](studio-implementation-history-2026-10-29.md).

## Cleanup release verification (2026-10-29 evidence)

- Owned migrate-only workflow exited 0; no pending migrations. Dependency and worker readiness passed, due/expired/uncertain queue counts zero. Caddy switch and 20-second soak passed; no rollback. Web, Studio worker, scrape worker and viewing relay online with zero restarts; green retained for normal drain.
- Production health is OK; version matches `5ycy5vOy9gkNegk5mnZ2z`. Full production build passed with existing webpack/Browserslist/dependency warnings. No readiness bypass, checksum alteration or data purge.
- 23 focused routing/auth tests and 22 no-provider profile/usage-scope/workflow/fetch tests passed. Whole-project compiler completed with existing failures (620 output lines); no diagnostics name the changed route-context source/tests or tenant-context test. Initial default-heap attempt exhausted memory; enlarged retry during build was stopped, then final 8GB run completed. Build skips type validation, so no whole-project type-clean claim.
- Preview snapshots repeatedly timed out. A fresh Chrome fallback tab recovered and provided the final signed switching/404/mobile evidence above. Mobile viewport was reset afterward.
- Sustained Mac remains open: normal start may execute queued provider diagnostics and login commands. It was not started unattended under no-spend authorization. Real paid onboarding still requires the parent to obtain a concrete cost ceiling/model decision. No provider call, publish, email, invite or message was sent.
- Private local logs (not durable repository artifacts): `/tmp/studio-no-legacy-deploy.log`, `/tmp/studio-cleanup-tests.log`, `/tmp/studio-cleanup-no-provider.log`, `/tmp/studio-cleanup-final-types.log`. Historical restore evidence and R2 preservation were not re-run or re-inventoried in this cleanup.

## Build workspace release (2026-11-03)

- Private `/admin/platform/build`, linked from Platform, uses existing Estio PLATFORM_ADMIN authority; no Location-admin or impersonation access. Source/product map, curated feature relationships, scoped proposal decisions, profile policy and leased queue state persist in four additive Build tables.
- Mac outbound scanner imports tracked source/static import links, preserves approved intent, reconciles removals and invalidates old/new reverse consumers conservatively. Parent disposable PostgreSQL acceptance: 1,518 nodes, 4,974 edges, unchanged rescan zero changes; persistence/pause/concurrent single-claim/duplicate-completion smoke passed. Initial imports are now batched.
- Nine focused auth/routing/lease/CLI/delivery tests pass; targeted strict Build compilation passes. Whole-project typecheck retains baseline failures; targeted compiler/build results and final acceptance are handed to the parent for integration. Real subscription execution and signed-in mobile acceptance remain unverified; deployment evidence follows.
- Atlas intake did not register this assignment because saved checkout identity is stale. No Atlas queue owner was changed. An opt-in daily read-only review grant uses the same Mac claim loop; default off, one stale page per UTC day, no trigger while asleep. It is not activated. See [setup and manual acceptance](build-workspace.md); approved long design remains rationale.

- Final runtime wiring includes isolated persistent delivery worktrees, confirmed process-stop/fallback gates and bounded mapped dependency context. Real provider execution and signed-in mobile acceptance remain unverified.
- 2026-11-03 later: executor switched to visible T3 Code threads on `build/…` branch worktrees (dispatch via local `t3` CLI, no model turn); independent second review removed by owner decision (low-token mode). Fence adopts the T3 worktree. Deployed to green the same day via the owned migrate-only workflow (no pending migrations, soak passed, no rollback; blue drains after 15 min). Model approval became a T3-catalog picker (Not allowed / Routine / Hard, no typing) with difficulty-based routing restricted to approved models. Local real Haiku smoke passed; see [Build workspace](build-workspace.md#t3-bridge-acceptance-2026-11-03).
- Separate disposable daily/context smoke passed one/day admission, mapped dependency/rule context, grant-disable stop and re-enable deduplication with no provider calls.
- Final frozen-source `npm run build` passed (exit 0), including `/admin/platform/build`, `/api/build` and `/api/build/worker`; server bundle contains final cursor and reviewer-capacity handling. Build retains existing dependency/Browserslist warnings and skips global type validation. Targeted strict Build compiler exited 0; nine focused tests and `git diff --check` pass. Full-project baseline errors remain. Local logs: `/tmp/estio-build-build.log`, `/tmp/estio-build-targeted-types.log`, `/tmp/estio-build-tests.log`.

- Production: owned workflow exited 0; migration `20261103120000_build_workspace` applied, all 85 migrations current. Blue/3001 Caddy switch and 20-second soak passed; no rollback. Public health OK and version matches the build above. Web, Studio, scrape and viewing relay services online with zero restarts; green retained for 900-second drain. Existing dependency/compiler warnings remain.
- Build operator API rejects unsigned requests (403), and worker API rejects missing token (403). Authenticated Mac poll passed while paused. Production registry imported 1,518 source records / 4,974 links without a model call. `co.estio.build-worker` LaunchAgent is running at login on the Mac; queue paused, profiles empty, daily grant off. No real task or model acceptance run was started.
- Private deployment log: `/tmp/estio-build-deploy-20261103-interactive.log`. The first local attempt stopped at an optional Git prompt before server contact; the approved interactive run declined optional commit/push and completed.

- Mac transcription can redo one stage: **Redo slides only** (shown when the transcript is saved but slides failed) queues a `pass: "slides"` run (`studio_enqueue_video_pass`). It borrows the saved transcript (copied chunks, spoken context filled by trigger), reuses the video cached on the Mac (`StudioCompanion/video-cache`, 2 files / 14 days) or downloads once under the normal YouTube pacing, and never replaces the earlier run. Slide-pass failures now name their cause and each frame batch is retried.
- Slides built up step by step keep only the complete slide. `extract-frames.py` folds a state into the next one before OCR when the next state only adds content on the same background (camera/animated tiles ignored, hard cuts never merge); the later slide inherits the whole time range, so transcript context follows. After OCR a text safety net merges a slide whose text is contained in its neighbour (looser pixel check). Changed numbers, replaced content and moved highlights stay separate. Existing records are fixed by **Redo slides only**; the earlier run and its frames stay for existing citations.

- Substo legal pages: `scripts/seed-platform-site.ts --realm substo` seeds unpublished drafts of `/privacy-policy` and `/terms-of-service`, copied from the estio pages with the brand changed. Applied to production 2026-12-16. The owner must review them, then publish in the builder. Google OAuth for YouTube needs the privacy page published.
