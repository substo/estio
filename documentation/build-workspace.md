# Build workspace: local setup and acceptance

What the factory is and where it is going: [Software factory](software-factory.md). This page is the operational runbook and evidence.

Live 2026-11-03, build `zSXjwCjdSkQWjl0bMBVP0` (blue/3001). `/admin/platform/build` is Estio PLATFORM_ADMIN only, using the existing gate; Location admin and impersonated sessions have no access. The platform overview links it. No customer Location authority or AI billing settings are reused.

Build owns **new `estio-build` assignments only** in four additive PostgreSQL tables. It never reads or claims Atlas delivery work. Atlas intake registration failed because its saved repository identity is stale; this work is not claimed as Atlas-registered. Migrating Atlas records requires a future explicit ownership transfer and stopping its dispatcher first. The long approved rationale is in `project-coordinator-prompts.md`.

See the [owner lookup contract, checks and rollback](2026-12-20-dearbuild/owner-lookup.md) for the disabled server trial. Keep workers stopped independently.

## Setup

1. Review/apply only `prisma/migrations/20261103120000_build_workspace/migration.sql` to a disposable database for testing, then generate Prisma. Production migrations belong to the owned deployment workflow; the owned migrate-only workflow applied the Build migration on 2026-11-03.
2. Follow [worker identity and reporting](2026-12-19-dearbuild/worker-identity.md) for the pilot server binding and two independent credentials. Replace the old shared credential before any contact. No inbound Mac listener exists.
3. Start Estio normally with its required local services. Sign in on Estio as a non-impersonated PLATFORM_ADMIN. Open Platform → Build. Queue defaults paused and profiles default empty.
4. Configure a trusted persistent Mac checkout and the private worker environment. Run the local checks below before considering activation. The Mac defaults to `mac-build`. The server requires an explicit matching `BUILD_WORKER_ID`. The checkpoint base defaults to `~/.estio-build`. Override it with `BUILD_CHECKPOINT_DIR`. The worker now adds a project and repository directory below each base. Follow [local file recovery](2026-12-19-dearbuild/worker-storage.md) before using a checkout with older receipts.
5. Check the inventory with the queue in its current state. No model approval or queue change is necessary for inventory.
6. **Approve models** in Model profiles. No names, IDs or JSON are typed. The Mac worker reports T3's current model catalog on every poll: current models of enabled T3 provider instances, read from `~/.t3/userdata/model-manifest.json` and `settings.json` with no model call. New releases and newly enabled providers therefore appear automatically as "Not allowed". For each model the owner picks Not allowed / Routine / Hard and whether it may write code; guidance notes (`lib/build/model-guidance.ts`, researched 2026-11-03) suggest a level but never approve anything. The server rejects any enabled model not in the reported catalog. Profile ID is `<provider>.<model>`, quota bucket is the provider subscription, and effort is T3's default (the T3 CLI cannot set it).
7. Create a feature linked to a source/page, curate its approved intent, then propose a bounded assignment. **The owner never picks difficulty or a model.** On propose/revise the server runs `assessDifficulty` (zero-token, deterministic). An implementation is Hard when it has more than 4 files, touches a sensitive area (`prisma/`, `lib/auth`, `app/api/`, middleware, `lib/build/`, `scripts/`, deploy, `.sql`), has more than 20 dependent product-map links, or has more than 5 acceptance criteria. A review is Hard above 10 files or 5 criteria; everything else is Routine. The reason is stored as `spec.routing` and shown on the card. Routing prefers an approved model at that level, then any other approved model. A capacity fallback needs a stopped writer and a different provider bucket. No unapproved model ever runs. The base defaults to the last scanned Git HEAD. Approval binds scope, base, profile policy and affected row revisions. Endpoint is local review only; no commit, push, integration or deployment authority exists.

## Mac worker recovery

The last reported `co.estio.build-worker` configuration pointed to a deleted temporary checkout. Follow the [recovery procedure and disposable rehearsal](2026-12-19-dearbuild/worker-recovery.md) before any restart. No live repair or activation is recorded here.

1. Review the release revision, worker code, private settings and existing service ownership. Run `scripts/build_worker_recovery.py` in its default dry run. Use `prepare` for a private backup and disabled diagnostic candidate.
2. Obtain the full read-only ledger counts with `scripts/build-worker-readiness.sql`. Check the Mac and linked T3 threads independently. Preserve approvals, queues, checkpoints and locks. An expired lease can still have a live writer.
3. Use local preflight first. Separate permission is required for authenticated contact and again for a pinned map update. Read back the map revision. Neither check establishes service presence.
4. With explicit local authorization, use `install-disabled` or `restore` only for an already disabled and unloaded service. The helper never starts a service. Execution remains blocked pending a separate admission check for all worker loops.

The workspace shows at most 200 jobs. Conversation lists are bounded and reading the workspace can archive completed conversations. Never infer an empty ledger from those lists. A plain worker `poll` writes presence and can change expired jobs. A pause and both CLI opt-outs still allow other worker activity.

The [scheduled scan](2026-12-19-dearbuild/inventory-source.md) and `--once` require an independently reviewed revision in the process environment as `REVIEWED_HEAD`. The process reads it once at startup. A new revision requires a new review. The disabled recovery configuration runs only preflight. Keep the revision outside the private settings file. Neither the revision nor preflight authorizes execution. The separate conversation, usage and release loops still require their own controls.

## Local preflight and one-shot inventory

Every HTTP inventory replacement requires [independent server evidence](2026-12-19-dearbuild/inventory-provenance.md), including scheduled scans and explicit apply. Missing or mismatched `BUILD_INVENTORY_EVIDENCE` blocks replacement. Keep this setting on the server only. Local diagnostics need no server evidence.

**Do not use `--once` to test connectivity.** It runs a full cycle and can claim and execute work. With no arguments the worker also starts conversation, usage and release action loops. A paused queue does not stop these loops. Keep activation separate. Check pending jobs, conversations, approvals and expired leases before starting any service.

Run these commands from the trusted checkout with the installed dependencies and an explicit `BUILD_CHECKOUT`. Use the real absolute checkout root. Do not copy the worker into a temporary directory. For a credential-free local scan, set only the checkout.

```sh
BUILD_CHECKOUT="$(pwd -P)" node --import tsx scripts/build-worker.ts --inventory
```

- `--inventory` defaults to `--dry-run`. It prints the full local HEAD and counts of source files, page files, resolved imports and files with uncertain dependencies. It sends nothing. The count of page files can include duplicate routes.
- Use a persistent, clean checkout of `github.com/substo/estio` with that repository as Git origin. Use the tracked worker script from the same commit. Temporary paths and task checkouts under the user's T3 and Codex worktree directories fail validation. Staged, modified, untracked or hidden index changes block the scan. Ignored local files are outside the inventory.
- The scanner checks tracked TypeScript and CSS files in `app`, `components` and `lib` against their committed Git blobs. It skips tests. It rejects links, submodules, blank sources, missing or changed files, sparse checkouts, a moved HEAD, an inventory without pages and an oversized request. This check uses local Git only. It cannot establish remote or deployed revision freshness.

For a full configuration check, use the private environment prepared for that Mac. Keep the secret out of command arguments and logs.

```sh
node --env-file=.env.build-worker.local --import tsx scripts/build-worker.ts --preflight
```

Preflight prints one JSON report. Check each boolean under `checks`. Use `https://estio.co` for `BUILD_ORIGIN` or a bare HTTP(S) origin on `localhost` or `127.0.0.1` for a disposable server. Set the Mac’s `BUILD_WORKER_SECRET` to the new worker value (32 random bytes as 64 lowercase hex characters). Local preflight alone still accepts shorter printable values. Set `BUILD_EXECUTOR` to `t3` or `cli` if specified. Leave `BUILD_CLI_REVIEW` and `BUILD_CLI_IMPLEMENTATION` unset or use `0` or `1`. Use absolute paths for `BUILD_CHECKPOINT_DIR` and `BUILD_DELIVERY_ROOT` if specified.

Use matching server and worker versions for [reference checks](2026-12-19-dearbuild/watch-receipts.md). A poll supplies a separate single-use receipt for each due reference. Discard results after five minutes or a newer compatible poll. Repeat only checks requested by the next poll. Older workers receive no references.

Preflight checks the worker ID and local T3 files. Use an executable `BUILD_T3_CLI` (default `~/.t3/bin/t3`). Check that `userdata/model-manifest.json` and `userdata/settings.json` are readable under `T3CODE_HOME` (default `~/.t3`). Use absolute paths for both overrides. Preflight does not read T3 file contents, run T3, verify logins or contact the server. A pass cannot confirm an active service.

**Apply only with separate authorization to update the map.** Confirm the intended server and the reviewed full 40-character commit from the dry run. Supply that exact commit as `REVIEWED_HEAD`. Never substitute an automatically refreshed HEAD.

```sh
node --env-file=.env.build-worker.local --import tsx scripts/build-worker.ts --inventory --apply "$REVIEWED_HEAD"
```

Apply checks the source, target, credential format and configuration again. It sends one authenticated `reconcile` request with paths, hashes and import metadata. A changed map or revision refreshes the saved time. An identical scan keeps it. Reconciliation can mark affected records stale and leaves worker presence unchanged. T3 availability does not gate inventory. Neither diagnostic command polls, claims jobs, creates checkpoints, relays conversations, runs models or performs release actions.

Exit code 0 means the selected operation succeeded. A local scan can succeed with failed credential, target or T3 checks. Exit code 1 means a failed check or operation. Exit code 2 means invalid arguments. For `reconcile-unconfirmed`, check the map and recorded scan revision before any retry. The server may have applied the request.

## Worker and adapter boundary

`POST /api/build/worker` uses bearer auth independently of Clerk; `poll`, `claim`, `heartbeat`, `complete` and `reconcile` are strictly validated and body-limited. Worker capability opt-ins are local configuration. Browser mutations use same-origin requests and the platform gate. The customer server never spawns development shell.

**Executor: T3 Code threads (default since 2026-11-03).** The worker runs `t3 thread start <checkout> - --worktree <approved base> --branch build/<slug>-<hash> --provider --model --json` (prompt on stdin), so dispatch costs no model turn and every assignment is a visible, steerable T3 thread on a real `build/…` branch. It polls `t3 thread show --json` every 10 seconds. `BUILD_T3_CLI` overrides the launcher (default `~/.t3/bin/t3`); `BUILD_EXECUTOR=cli` restores the headless `codex exec` / `claude -p` adapter. T3 Code must be running and the Mac awake. The T3 CLI cannot set effort/fast-mode options, so threads use T3 defaults; the checkpoint records this.

`BUILD_CLI_REVIEW=1` admits read-only review and `BUILD_CLI_IMPLEMENTATION=1` admits code-write work on the Mac. The fence adopts the T3-created worktree with a private ownership receipt (`adoptDelivery`): it must be a linked worktree of the checkout at the approved base on the expected `build/` branch. After the thread is idle the fence verifies explicit-file scope and refuses symlinks, sensitive paths, commits and out-of-scope changes; read-only work must leave zero changed files. This is a post-run fence, not a per-file OS sandbox (T3 threads run with full access). Failures preserve all work. **No independent second reviewer runs** (owner decision 2026-11-03, low-token mode); owner review of the branch/diff is the acceptance gate. A thread that asks a question returns to owner review with "answer in T3". T3 has no CLI interrupt: pause/revoke asks the owner to stop the thread in T3; stop is reported only once T3 shows it idle, otherwise the lease expires into the existing stopped-writer recovery. Retries start a fresh thread and branch; earlier worktrees stay preserved. No merge/deploy is authorized. The worker never passes a browser-supplied shell command. Capacity is detected only from a failed thread whose final provider message is a recognized limit message; there is no invented balance, token budget, paid API fallback or monetary ceiling.

Claims and all mutations serialize using one transaction advisory lock. One active or expired-unreconciled assignment blocks further claims. Leases last 60 seconds; CLI heartbeat runs every 10 seconds. Pause/revoke instruct the worker to stop and preserve checkpoint. Expiry does not prove writer death and never silently reclaims a job. Recovery asks the operator for concrete stopped-writer/checkpoint evidence, resets to proposal, and requires fresh approval.

Confirmed capacity exhaustion records the quota bucket globally with observation time and unknown reset, preserves checkpoint, and considers only enabled, qualified ordered fallbacks in another non-exhausted bucket after the prior process is confirmed stopped. Attempt limits are admission controls, not spend caps. Permission/test/auth/configuration errors are not quota errors. No eligible fallback yields waiting-for-capacity. Owner capacity recheck is explicit through the operator API; no guessed reset clears exhaustion automatically.

## Manual acceptance

- On a disposable database, sign out / use Location admin / impersonate / use Substo: page is denied and operator API returns 403. With platform access, send a foreign-Origin mutation: 403. Worker API rejects missing/wrong bearer credentials independently.
- At 390px, open Build via Platform; use filters, create a profile and feature, submit one proposal and approve its exact scope. Reload and confirm persistence. No profile needs enabling for source import.
- Run two worker claims concurrently: exactly one assignment wins. Pause/revoke while a CLI attempt runs: it must stop and retain local checkpoint. Duplicate completion and expired/wrong lease completion reject.
- On a disposable tracked source fixture, change a shared dependency with two consumers. Reconcile and confirm both become stale without replacing their approved intent. Remove an import or tracked file, reconcile, and confirm old relationships still invalidate consumers. Repeat unchanged: zero changes. Dynamic/external/unresolved imports and global styles conservatively invalidate wider coverage.
- Simulate structured capacity exhaustion without provider spend: stopped writer required, shared exhausted bucket excluded, only an approved qualified fallback can claim; exhausted/no eligible candidates wait truthfully. Revoking approval prevents success. Recovered rows need a fresh approval.
- Review returned exact diff/checkpoint/check results. Accept local result only after owner inspection. No production data or deployment is part of this check.

## Explicit limits

Static source inventory is inferred, not a semantic product audit. External/runtime/dynamic links need curation; renames appear as removal plus a new stable path record. No automated approved-intent generation, evidence freshness promotion, upstream T3 upgrade monitor, integration or deployment automation is claimed. The opt-in daily routine produces recommendations, not a comprehensive semantic audit. Resource listings are optional; default product map shows pages/features. The work list shows the latest 200 jobs. Signed-in mobile browser and real provider acceptance remain unverified.

## Daily routine and task context

The owner can enable a standing daily read-only review with an enabled standard-quality review profile. The same worker claim path admits at most one stale page per UTC day at the last scanned HEAD, rotating by a persisted node-ID cursor without promoting evidence freshness. A deterministic day key prevents duplicate admission. It asks for up to three evidence-backed improvements and a bounded plan, returns to owner review, and never approves writes from model output. Disabling/replacing the grant or changing profile policy stops its authority. Policy changes require a fresh grant. Last admission and next eligible UTC day/poll are visible. No work runs while the Mac is asleep, queue paused, worker stopped, or CLI review disabled; no separate dispatcher or scheduler is installed.

Claims attach affected briefs, direct incoming/outgoing links with evidence, linked record summaries and shared rule records. Each carries exact record/source/evidence revisions. Context limits are 100 direct links, 50 linked records and 10 shared rules, with explicit omission counts and bounded text. Prompts cap mapped context at 32KB and mark truncation. This context is evidence, never extra task authority; the adapter still inspects actual source.

Use the [local preflight and inventory procedure](#local-preflight-and-one-shot-inventory) for checks. Keep the private worker environment outside version control.

Verification: nine focused tests pass, targeted strict compiler passes, and a manual tracked-repository fixture passed deleted-file/symlink/import behavior. Parent additionally verified actual PostgreSQL JSONB retry idempotency, expired-writer revoke denial, policy-heartbeat stop and qualified cross-provider fallback using synthetic completion events (no provider requests). Build and signed browser acceptance are reported separately in the parent handoff.

Final daily/context smoke used a separate disposable database `estio_build_daily_20261103` on the parent test PostgreSQL port. It passed once-per-day admission, direct dependency/shared-rule context, grant-disable heartbeat stop, stopped completion and re-enable deduplication. No model request was made.

Profiles do not enforce a monetary ceiling; provider usage/reset telemetry and real subscription behavior still require live acceptance.

Final frozen-source Next production build passed (exit 0), with all three Build routes present. Targeted strict compilation exited 0; all nine focused tests and diff whitespace checks passed. Whole-project type errors remain baseline; Next skips type validation. Production migration and release subsequently passed the owned workflow; see current-status.md. Real provider acceptance and signed-in mobile acceptance remain unverified.

## Connection history

On 2026-11-03 an authenticated poll and initial import reported 1,518 source records and 4,974 links. This is historical evidence. Use the [Mac worker recovery procedure](#mac-worker-recovery) for the later missing script. Unexpected worker loss retains its lease fence for recovery.

## T3 bridge acceptance (2026-11-03)

Thirteen focused tests pass (adds T3 worktree adoption fences and a fake-`t3` adapter test: stdin prompt, worktree/branch flags, idle detection, pending question, failure, recognized capacity, branch mismatch, abort). Real local smoke without production: a Haiku read-only thread was started by the adapter, T3 created `build/bridge-smoke-…`, the fence adopted it, the thread completed in ~17 s, and verification returned ok with zero changed files. Probe/smoke worktrees and branches were removed afterwards; their T3 threads remain in the T3 sidebar. The LaunchAgent was restarted on the new code with the queue still paused. No production assignment has run yet.

## Autonomy roadmap (owner direction 2026-11-03)

Goal: Build runs on its own and the owner gives feedback. Done: T3 executor, catalog-driven model approval, system-decided difficulty/model/fallback, opt-in daily read-only review. Next candidates, each to be agreed before building:
1. Policy auto-approval of bounded Routine proposals (scope limits, no sensitive areas).
2. Daily review outputs become proposals automatically.
3. Owner feedback on review results (accept / redo with a note), fed into the next attempt's prompt.
4. Auto-generated approved-intent drafts for owner confirmation.
Merge and deploy stay owner-gated.

## Experience map (2026-11-03)

`lib/build/experience.ts` derives screens from `app/**/page.tsx` routes: section (CRM, Studio, Public website, Platform admin, Account & onboarding) › area › screen name plus URL route. Layouts and other files are resources (evidence). Derivation applies to records the owner has not renamed (`naming` is `derived`, or the name still equals the path). An owner rename sets `naming: "owner"` on the server. Unchanged files get a naming-only refresh with no freshness change or dependency invalidation. The worker reconciles the map while the queue is paused (no model call) and skips reconcile when the scan digest is unchanged. The UI groups rows by section › area and hides code files unless "Also show code files" is ticked. Focused test: `lib/build/experience.test.ts`.

## Watch list (2026-11-03)

Operator actions `watch` (URL, optional note, screen IDs) and `watch-update` (status, mark seen); the record ID is `ref-<hash of host+path>`, ignoring share query strings. Worker `poll` returns up to 10 checkable references due (unchecked or older than 24h). The worker sends `watch-report` with release tag@commit and a one-line summary; failures keep the previous value and retry after 24h. Unauthenticated GitHub API (60 requests/hour) is ample at 2 calls per repo per day. `admitDaily` prefers a screen linked to a changed, unqueued reference, keeps the normal rotation cursor and marks the reference `queued` so one change admits once. `inspires` links are excluded from difficulty dependents. Tests: `lib/build/watch.test.ts`.

## Feedback on results (2026-11-03)

Operator `accept` takes an optional note; `redo` (from review or failed) requires a note. Notes are appended to `checkpoint.feedback` (last 20). Redo re-approves the same spec and base, bound to the current policy and node revisions (`approval.redo`), and returns the job to approved. On claim the worker marks unsent redo notes `sentAt`. If the job has a prior T3 thread and branch, it runs `t3 thread send <thread> -` with only the notes, waits for a new `latestRunId` (refusing a thread that is still running), then polls as usual. The fence re-adopts the same worktree (existing receipt) and verifies the full diff. Without a prior thread (or with the CLI executor) the notes are appended to a fresh prompt. Real smoke on 2026-11-03: a Haiku thread answered, then a continuation in the same thread returned the new answer; the smoke worktree and branch were removed. Tests: continuation and running-thread refusal in `lib/build/t3.test.ts`.

## Review findings → proposals (2026-11-04)

Read-only prompts end with `proposalInstruction` (`lib/build/contract.ts`): a fenced json block `{"proposals":[...]}` with 0–3 items, so no extra model turn is needed. The worker parses the full result text with `extractProposals`: the last valid block wins, items are validated before capping, and dropped items are counted. On `complete` with outcome review, the server re-validates each draft, rejects unsafe scope paths (`validateDeliveryPath`), and creates an implementation proposal per draft. Each one is keyed `from-<review job>-<n>` (idempotent), uses the current scanned head, is linked to the review's screens, and goes through `routed()`, so difficulty and model are system-decided. Proposals are never approved automatically. A daily (standing-grant) review moves to done; an owner-requested review stays in review. Counts are stored as `proposalsCreated` / `proposalsRejected`.

## Policy auto-approval and How it works tab (2026-11-04)

Operator `auto-approve` sets `BuildControl.worker.autoApprove.mode` (off / record / on). `autoDecide` runs after every `propose` and after each review-created card. In record mode it stores `checkpoint.auto = { mode, wouldApprove, reasons }`. In on mode it approves eligible cards with `approval.actor = "policy"` and `auto: true`, binding the current policy and node revisions. The budget counts auto approvals whose `approval.at` falls on the current UTC day (3). Paused queues still claim nothing. The How it works tab renders `lib/build/factory-guide.ts`, a live setup checklist (worker seen within 2 minutes, approved models, queue, daily review, auto-approval mode switch, watch-list count) and capabilities grouped by status. Test: auto-approval policy in `lib/build/build.test.ts`.

## Screen description drafts (2026-11-04)

The daily review's outcome text appends `screenInstruction`: the model adds a `screen` object (purpose, journey, up to 5 features) to the same fenced json block as its proposals. The worker extracts it with `extractScreen` into `checkpoint.screenDraft`. On review completion the server stores it as `spec.draft` on the single reviewed page node. This does not bump the revision, because a draft is not intent, so approvals stay valid. Operator `draft` confirm sets purpose, journey and intent from the draft, sets coverage confirmed, and upserts feature nodes (`feature-<hash(screen:name)>`) with `contains` edges; discard removes the draft. Daily admission prefers pages whose purpose is still the scanner default and that have no draft waiting, using the rotation cursor. Then come changed watch-list items (which take precedence over everything) and the stale rotation. Test: screen draft extraction in `lib/build/build.test.ts`.

## For you attention queue (2026-11-04)

Client-only view (`ForYou` in `workspace.tsx`) and Build's default tab. Order: blocked jobs (lease expired, waiting for capacity, configuration, stale approval) → T3 questions (`result.needsAnswer`, now passed through `summarizeCheckpoint`) → results to review or failed → proposals (with the policy verdict) → screen drafts → watch-list updates → setup gaps (no approved model, queue paused with approved work, worker not seen for 2 minutes). One item at a time with its inline action. "Later" re-queues it to the back for the session. The empty state reports queued or running work and whether the daily review is on.

## Conversation-first redesign (2026-11-04)

The owner rejected the six-tab, form-based page as over-engineered (see the decision log in [software factory](software-factory.md)). Build is now one page: Talk, Needs you, The app, Progress, Playbook; Settings behind one button. The For you queue, How it works tab, proposal form, product map table, watch list tab and model profiles tab are gone; their actions live inline in Needs you, The app and Settings.

- **Talk:** `BuildTalk` table (migration `20261104120000_build_talk`). Owner actions `talk`, `talk-start`, `talk-archive` (`lib/build/talk.ts`); worker action `talk-poll` reads without the Build lock. Delivery (`talk-sent`) and synchronization (`talk-sync`) take the Build lock before locking the conversation. These writes can wait for inventory updates. The worker runs a separate loop every 3 seconds next to the 15-second queue cycle; each conversation has at most one turn in flight. A conversation thread starts with `t3 thread start --worktree <head> --branch build/talk-…` and the talk playbook plus plan format, followed by the owner's message after a fixed delimiter that the page strips. Its model is an allowed model at Hard level, falling back to any allowed model. Start checks the saved plan and approves unchanged proposals with `approveJob`. A fresh approval resumes the queue. Repeating Start cannot undo a later pause.
- **Playbook:** operator action `playbook` (`name`, `text` or `reset`), stored at `BuildControl.worker.playbook` with the previous text. Claims return `playbook.task` / `playbook.review` and the worker builds prompts from them; the proposal format stays fixed. Guidance docs: worker action `docs` sends `AGENTS.md`, the Build docs, `video-editor/AGENTS.md` and `.agents/skills/*/SKILL.md` when their digest changes (60 KB each, 20 files). The snapshot lists them; `GET /api/build?doc=<path>` returns one.
- `jobSpec.nodeIds` may be empty: a task that only creates new files has no map record yet.
- Verified locally: 26 focused tests (including a fake-T3 conversation turn and plan extraction), type-check, and a headless render of the page with sample data at iPad width.

## Usage, merge assist and product memory (2026-11-04)

- **Usage:** every five minutes the Mac Build worker can read Codex allowance via the native app-server account RPC and report the existing `usage` action. Claude allowance is unreported. Existing thresholds, approvals and stopped-writer checks still apply. Unattended work waits on missing or low allowance; an exhausted bucket without newer native recovery evidence requires explicit capacity recheck.
- **Merge:** operator action `merge` (accepts if needed; requires an implementation result with a T3 branch and passing evidence). Worker actions `merge-poll` (queued, merging and resolving merges, plus a Hard implementation profile as the resolver) and `merge-update` (`checkpoint.merge`: state, sha, reason, threadId, branch, local, targetSha, taskSha). Target `BUILD_MERGE_BRANCH`, default `release/studio-go-live`; pushes over the Mac's GitHub SSH key (checked to work without a login shell). A worker restarted while an agent is resolving follows that thread instead of starting another. Tested against real git repositories: clean merge and push with checkout fast-forward, idempotent re-merge, conflict reported without pushing, and an agent resolution accepted only when it changes no other file.
- **Memory:** `BuildControl.worker.memory` (at most 200 entries; pinned kept). Operator actions `memory-add` and `memory-update` (pin or remove). Entries added on accept, merge, redo, merged and conversation `remember` notes (added after a conversation run ends, under the Build lock). Claims return `playbook.memory`; conversations get it after the plan format.

## Tasks start from their base even after the checkout moves (2026-11-04)

The worker and `precheck` in `delivery.ts` required the Mac checkout's HEAD to equal a task's approved base, so merging one task (which fast-forwards the checkout) failed every task still queued. Each task runs in its own worktree created from its base, so the checkout now only has to contain the base (`git merge-base --is-ancestor`); merge assist puts the result on the latest release branch. A base outside the checkout's history is still refused. Tested in `delivery.test.ts`.

## Scope by files or folders, no file-count cap (2026-11-04)

The 10-file (planned tasks) and 30-file (approved tasks) caps were arbitrary and break on code split into many small files. A task's scope still lists everything it may change, and the fence still refuses anything else, but there is no count limit (up to 200 entries), and an entry ending in "/" covers every file beneath that folder, including new ones (`validateScopeEntry`, `inScope` in `delivery.ts`). Folders must be at least two levels deep. Size is handled by routing: more than 4 files or any folder makes an implementation Hard, and autopilot never starts folder-wide tasks. The planning agent is told that tasks in one plan start from the same code and can't see each other's changes, and that schema and data changes ship as a migration file or a dry-run script for the owner to apply at deploy. Tested in `delivery.test.ts`.

## Worker resilience (2026-11-04, found on the first real run)

- The queue loop died when a cycle hit a network error (the server restarting during a deploy), while the conversation, merge and usage loops kept the process alive and "online", so approved tasks were never claimed. Now a failed cycle is logged and retried; only `FatalWorkerError` (a writer that may still be running) stops the worker, and it exits for real (`process.exit(1)`) so launchd restarts it.
- A single failed heartbeat aborted running work. Heartbeats now time out after 9 seconds and work stops only after 4 consecutive misses, inside the 60-second lease, so a deploy no longer stops a task.
- The page retries background refreshes quietly and shows "Connection lost, retrying…" only after repeated failures; a failed action says it couldn't reach the server instead of Safari's "TypeError: Load failed".
- Restarting the worker while a task runs loses track of that task (its lease expires and it shows as stuck), so worker restarts and deploys wait until nothing is running.

## Reviewing results on the page (2026-11-04)

The first real task showed the owner couldn't judge a result from the page: the report said what passed, not what the agent decided. Now:
- The "Doing a task" playbook ends every report with a "Decisions:" section listing choices the task or product memory didn't settle, each with a reason ("Decisions: none" if none). Redo feedback asks for it too. The server extracts it (`decisionsOf` in `playbook.ts`) and the result card shows it in an amber box, "check before merging".
- The worker attaches what changed (`describeChanges` in `lib/build/review.ts`): new files in full, edited or deleted files as diffs against the base, at most 40 files, 16 KB each and 120 KB in total (the checkpoint limit is now 256 KB). The snapshot lists the files; `GET /api/build?job=<id>&file=<path>` returns one. The card shows "Changed files" with each file readable, diffs coloured.
- Decisions agreed with the owner are recorded as pinned product-memory notes by whoever prepares the Build prompt, so agents don't have to rediscover them.

## Work stories on Progress (2026-11-06)

The owner found opened Progress cards unreadable on the iPad: an external-work record showed its raw report, commit hashes, build IDs and URLs. Now:
- `lib/build/story.ts`: `storyInput` / `storySpec` (zod, bounded, plain text), `storyOf` (parses a report's "Story:" section, stopping at "Decisions:"), `keepStory` (a rewritten checkpoint keeps its story), `richParts` / `shortUrl` (links shown as short labels). `decisionsOf` now stops at a following "Story:" section.
- Stored at `checkpoint.story`. Kept by the server on heartbeat, completion, capacity fallback, claim-time blocking and every external report. Completion replaces it only when the report has a valid Story section. `summarizeCheckpoint` passes it to the page.
- Owner action `story` (`/api/build`), reporting-credential `{"action":"story"}` on `/api/build/external` (`storyCommand`, `setStory` in `external.ts`); neither bumps the revision. `externalCommand` accepts optional `story` and `key`.
- Worker: reports over 12,000 characters keep the first 7,000 and last 5,000, so "Story:" and "Decisions:" survive (restart the LaunchAgent after deploy to pick this up).
- Page: Progress moved to `app/(main)/admin/platform/build/progress.tsx`. Each card is a toggle button (details sit outside it, so links and `<details>` are valid HTML) showing the area (or screen) and a plain status; merge SHAs moved into Technical details. Columns stack below 1024px, so iPad portrait gets full-width stories.
- Seed: `node --env-file=.env.prod --import tsx scripts/build/seed-stories.ts` (dry run), `--apply` after deploy. Dry run against production on 2026-11-06 found the Library record and Build's first business-data task; it would register three external records under the orchestrating T3 thread (`business-data`, `business-onboarding`, `build-factory`) and write five stories. Not applied.
- Verified: 45 focused tests (`npx tsx --test lib/build/*.test.ts`, including `story.test.ts`), no type errors in touched files (whole project has its existing baseline), and a headless Chrome render of Progress with sample data at 1180 and 820 widths, light and dark (local esbuild bundle and the project's Tailwind config on 127.0.0.1; screenshots kept privately under `/tmp/build-stories-preview/`). Signed-in iPad acceptance is still to do after deploy.


## Product list replaces Progress (2026-11-07)

The owner found the Next · Now · Done board unreadable and unable to scale. The page now shows **Product**: one list organised by what the product is (features, pages with work, background processes, technologies), each once, with a status dot (Ideas grey, Doing now amber, Done green; Done hidden until Show done), and filters for search, app, kind, technology, status and area. A row opens to its story, its work (each item opens to its own story, merge state and technical details), related features, pages, processes and files. **The app** became a section › page › features list with no addresses in names. How entries, status and technologies are derived: [software factory](software-factory.md#the-product-list).

- Code: `lib/build/features.ts` (model, client-safe, ~60 entries from the live data in about 30 ms), `lib/build/release.ts` (live release and merge wording), `app/(main)/admin/platform/build/product.tsx` (Product, The app, Watching), `progress.tsx` (shared work item, story view, helpers). `snapshot()` adds `release` from the deploy manifest when readable. The external-work API and `scripts/build-external.ts` use the separate reporting credential. Their `#<record id>` links open the entry holding the record.
- Verified: `npx tsx --test lib/build/*.test.ts` (51 tests, including `features.test.ts`), no type errors in touched files, and headless Chrome screenshots of the real page components against a read-only snapshot of production Build data at 1180 and 820 wide, light and dark (list, opened feature, filters, Show done, The app, empty filter result).

## Talk out of the way, linked to Product (2026-11-07)

The owner found the open transcript at the top confusing: it didn't go away and didn't connect to the work. Talk is now one "Talk to Build" line with open conversations as chips and Past conversations beside it; conversations open in a side sheet (Radix dialog: focus contained, Escape and Close, no keyboard pop-up when reading). Archive ("Done with this conversation"), reopen (`talk-reopen`) and self-archiving when every started task is finished are described in [software factory](software-factory.md#talk). `GET /api/build` adds `pastTalks` (archived, without transcripts) and `?talk=<id>` returns one conversation; existing actions, the worker relay and T3 threads are unchanged.

- Code: `lib/build/conversations.ts` (links, auto-archive rule, archive record), `lib/build/talk.ts` (archive/reopen, settle on load, past list), `talk.tsx` (entry and sheet), links in `product.tsx`/`progress.tsx`, Needs you rows in `workspace.tsx`.
- Verified: 54 `lib/build` tests (including `conversations.test.ts`), no type errors in touched files, and headless screenshots against a read-only production snapshot at 1180 and 820, light and dark.

## T3 sync, actionable plans and task conversations (2026-11-07)

The [19 December local change](2026-12-19-dearbuild/external-history.md) supersedes the external viewer behavior below. Outside reports remain visible without granting access to thread history.

Open idle/waiting conversations now receive bounded fair background reads, so direct replies in T3 appear in Build. Concrete plans create stable proposed jobs linked to their subject feature; Product shows Ready to start and Start. Start from either entry point updates the saved plan and resumes the queue. Only a fresh provenance-bearing exact Start after the already saved concrete plan can approve it; historical commands and history expansion cannot backdate approval. Archived conversations remain untouched.

Work subcards open their execution conversation in the existing sheet, including external T3 work. Read-only execution mirrors reuse BuildTalk and never parse proposals or dispatch messages. Returned-result replies use the existing scoped Redo action. The viewer links to planning, the task and the exact T3 thread, and discloses bounded/shortened history. No schema migration or new dependency.

Validation: 60 focused Build tests, strict Build-slice TypeScript and diff checks passed. Disposable PostgreSQL replay of the actual eight-message onboarding conversation verifies proposal/feature linkage, idempotency, historical Start rejection, active-reply Start approval, legacy-plan Start, Product approval/unpause, execution mirrors, history expansion, feedback and archive guards. CLI read accepts the expanded history window without a model turn. Signed-in/mobile/keyboard acceptance remains unverified: the T3 preview refused a new tab because its server tab limit was reached; existing tabs belong to another agent.

Release attempt: canonical source `251fc4bf`, owned migrate-only deployment, stopped at local Next compilation on 2026-11-07. The existing Google font loader failed parsing a font URL; no font/dependency configuration changed in this task. No upload, migration or cutover. Health/version and server manifest still verify `e780413d`, build `lhRd-y7IaywWA6yYK6WCf`, blue; required application services remain online. Read-only current font CSS checks return supported URLs. Retry requires the deployment skill's post-failure authorization; relay restart remains pending with deployment. Log: `/tmp/estio-build-conversations-20261107-deploy.log`.

2026-11-07 onboarding recovery diagnosis: task `cmw6bt6e808oxa4dj64ssmia0` has a completed idle execution thread with no pending question. Its nine verification errors are ignored compiler output only. The corrected verifier accepts 15 source changes; 23 onboarding tests and seven delivery tests pass. Recovery preview, before-image and evidence are private files under `/tmp/onboarding-*`; no production repair, merge or deployment applied. Strict changed-slice TypeScript passed. Full build and signed-in UI acceptance remain unverified.

Recovery/release completed with explicit owner approval: exact task `cmw6bt6e808oxa4dj64ssmia0` is review with fresh verified 15-file evidence and preserved prior failure. No model turn, onboarding merge or onboarding deployment. Owned canonical migrate-only deployment of `7e3c4e4f` exited 0; green build `gptdcD5XICLKlvWXNAGIp`, fingerprint `670ecff3f3f53d75b4033375bd6a55df697340ddcbf26098870238511b7caab8`; no pending migrations, health/version/manifest match, soak passed, required services online. Idle Mac relay restarted and reports the released head. Log `/tmp/estio-build-recovery-20261107-deploy.log`. Dashboard guided deployment and same-thread execution remain unfinished; signed-in/mobile acceptance still open.

## Conversation-owned actions (2026-11-07)

Start adopts the planning conversation worktree before sending its approved assignment. The conversation model must remain approved; CLI model changes do not silently cause another thread. Subsequent plans use the thread's reported Git base; a shared checkout behind canonical is preserved. Merge/Deploy use `checkpoint.workflow`, a serialized once-only claim and the existing thread. Direct background merge polling is disabled. The thread uses the private receipt and `build-thread-merge.ts prepare/finish` helper; verification precedes push. Deployment is exact-revision, separate owner approval, foreground owned migrate-only script in the clean canonical checkout; public health/version and serving manifest confirm it. Interrupted actions have a read-only status check and explicit feedback/retry, with stopped-writer fencing. Native T3 questions remain answered through T3. Existing older split tasks retain their execution conversation; history is not silently migrated.

**Action protocol update, 2026-12-19, local candidate.** Upgrade the server and worker together before permitting action traffic. Each claim requires `action-attempt-v1`. The action ID still identifies the private receipt. A separate attempt ID binds one dispatch and its outcome to the current claim. Keep the receipt and worktree if a request is interrupted. Use **Check conversation status** for an interrupted or pre-upgrade claim. The check sends no instruction. Confirm the previous writer stopped before authorizing **Send and retry**. Never restore an older relay to clear a pending action. See [attempt checks and recovery](2026-12-19-dearbuild/action-attempts.md).

Verification: 63 focused Build tests and targeted strict compilation passed. A fake CLI proves same-thread send and no new-thread launch; disposable Git remotes verify guarded merge completion and rejection of changed task content or out-of-scope conflict edits before push. Disposable PostgreSQL exercises action claim serialization, disabled legacy dispatch, stopped-writer fencing, read-only reconciliation and exact revision approval. No real provider, production merge, deployment or data repair ran as acceptance. Signed-in mobile and live subscription execution remain unverified.

## Conversation workflow live (2026-11-08)

Combined release `c557b3cc` is live in blue with build `5Kniv9sNQz5VlzVjCQu0K`; fingerprint `61b6010b1199a0845230002c3cdf5e17bc66da2d2ebbbdd028631aa1c129bdf0`. Owner explicitly approved the workflow, merged onboarding and heartbeat fix. Fresh owned migrate-only deployment exited 0, no pending migrations, health/version/manifest agree, soak passed and required services are online. The idle Mac relay was restarted and reports the released head plus canonical head, confirming the new action protocol is active. Shared-root SIMRelay and concurrent untracked audit work were preserved. No artificial provider/action request was used to test production. Signed-in mobile and live subscription acceptance remain pending. Prior interrupted upload remains historical evidence; no guard was bypassed. Success log `/tmp/estio-thread-workflow-lease-fixed-20261108-deploy.log`.
