# One canonical release

## Local build and deploy gate

Check for active Estio build, typecheck or deploy work before starting heavy work on macOS.

```bash
python3 scripts/local-heavy-work.py status
```

The status command shows the task, PID, elapsed time and checkout. Use `npm run build` for a full Next.js build. Use `npm run typecheck` for a full `tsc --noEmit` check. They share one gate per Mac user across that user's Estio checkouts. The owned deploy holds the same gate from before local preflight and the server lease through exit. Its embedded build shares deploy ownership.

The gate waits while it detects other heavy Estio work. It checks for common legacy commands in older checkouts at startup. A legacy command started after that check can overlap guarded work. Use the guarded commands from a checkout that includes the gate. If another thread has priority, wait for that thread to finish before starting your command. Leave `~/.estio-local-heavy-work/gate.lock` in place. The kernel releases ownership when the last process holding the descriptor exits.

## Local worktree closeout

Register task worktrees at creation or at the first implementation handoff. Supply the exact path listed by Git. T3 workers can use the current thread binding to identify the path and branch, then register with the real thread ID. Use Python 3.11 or newer for closeout.

```bash
python3 scripts/worktree_closeout.py register "$WORKTREE" --session "$T3_THREAD_ID" --t3
```

For a non-T3 checkout, pass the documented owning session or operator in `--session` and omit `--t3`. The record lives in the common Git directory under `estio-worktree-closeout/` and stores the session, branch and checkout identity across handoffs. Registration grants no cleanup permission.

### Automatic disk cleanup

The Release & disk keeper runs this procedure after every verified deploy, once the lease is released. Run it before a build if the build volume has less than 25 GB free. Measure free space before and after the cleanup.

1. Remove directories that match `/private/tmp/estio-*` and are older than 3 days. Use `lsof +D` to check each directory for process use. Skip directories used by any process, build or deploy. Move every `*.log` file to `/private/tmp/estio-logs/` first. Preserve existing logs if names match. Exclude the log archive from cleanup.
2. Remove entries under `~/.t3/scratch/` that are older than 14 days. Skip entries that a running process uses.
3. Check task worktrees under `~/.t3/worktrees/Estio/` and `~/.codex/worktrees/`. Require a clean checkout. Confirm its HEAD is in the freshly fetched `origin/release/studio-go-live`. Exclude an ignored `.next` directory and the `node_modules` symlink from the clean check. Require 24 hours without activity. Skip worktrees with running, queued or waiting T3 work or current process use. An idle or completed T3 binding can remain. Run `git worktree remove` without `--force`. Keep the branch and the symlink target.
4. For other worktrees idle for at least 3 days, remove only regenerable `.next` output. This can include pushed worktrees that the release branch does not contain. Preserve required build and recovery artifacts.
5. Protect the shared root `/Users/martingreen/Projects/Estio` and the canonical checkout `/Users/martingreen/Projects/Estio-release`. Protect the companion checkout, `~/.cache/huggingface`, Docker data and paths with uncommitted or unpushed work. Apply these protections to all steps, including `.next` cleanup. Defer when ownership, activity or eligibility is unclear.

Report `Disk: <before> → <after> GB free (removed: N worktrees, N tmp dirs, N .next)`. If free space stays below 25 GB, report the largest remaining items. Follow the manual closeout steps for cleanup outside these rules.

### Routine compiler-cache cleanup

The owner gives standing approval to reclaim verified, regenerable Estio build output between deployments. Apply the checks below after each task build handoff and before the next build, even when the phase has a single deployment. The orchestrator owns this check. Use the existing scripts first. A separate cleanup agent is optional for a larger inventory.

1. After each build, record the result and release the task's own disposable fixtures. Preserve evidence and any build needed for deployment or recovery.
2. At handoff, review the finished task from another checkout. Clear its eligible compiler cache. If the entire preview build is disposable, use the reviewed full build procedure below. Retain the checkout when needed.
3. Before another build, check both volumes and reclaim eligible caches as needed. Measure actual free bytes again. Defer any checkout that fails verification. Never lower the companion reserve to pass the check.
4. Report space recovered and any remaining shortfall. Use standing approval for routine compiler-cache cleanup and the automatic disk cleanup above. Ask before removing anything outside these scopes. Protect committed files, unpublished work, active sessions, user data, credentials, dependency links, backups and the shared, canonical and companion checkouts.

The agent infers whether a registered task is finished from Git, the recorded T3 thread and current process use. A completed T3 thread that still points to its checkout can qualify. An active, queued, waiting, missing or mismatched thread defers. The compiler-cache script requires a verified T3 registration because the installed CLI cannot provide a complete checkout ownership index. Register historical candidates only when their actual thread confirms the exact branch and path.

```bash
python3 scripts/worktree_closeout.py cache
python3 scripts/worktree_closeout.py cache --apply --target-free-bytes 37580963840
```

Run from another checkout of this repository. The first command is a read-only plan. Both commands accept a single exact task worktree path for a targeted check. Apply sorts verified caches by allocated size and stops at the free-space target when selecting multiple worktrees. Each removal freshly rechecks the pushed canonical tip, worktree identity, Git status, T3 thread, process use and cache layout. It clears only the recognized ignored production compiler cache at `.next/cache`, which is excluded from the release upload. Build output, the build ID, provenance, dependencies, and checkout survive. Unrecognized layouts, symlinks, mounts, active builds or servers, open files and protected checkouts defer. The configured companion checkout is protected even when idle. The Git registry's `cache-audit/` contains durable records of applied attempts with exact paths, revisions and before/after free bytes. Routine cache cleanup has standing approval.

Run `python3 scripts/deploy-local-space.py` from the build checkout for a read-only inventory. Use `--reclaim-cache` to apply verified cache cleanup before a standalone prebuild. The owned deploy does the same for an embedded build. A prebuilt upload reports free space immediately and leaves cleanup to the disk coordinator. The default threshold is 32,884,901,888 bytes (20 decimal GB plus 12 GiB). Set `--min-free-bytes` on a standalone preflight if the applied companion floor or measured headroom calls for a higher target. Verify remaining space under the companion continuity checks below.

#### Release and Form compiler caches on the companion Mac

On 16 December 2026 the owner approved two specific idle compiler caches for this and future builds. If routine cleanup still leaves a shortfall, the release coordinator may clear only the needed packs from these directories.

- `~/Projects/Estio-release/.next/cache/webpack/server-production`
- `~/.t3/worktrees/Estio/polish-form-pages-d735de257b60c8a6/.next/cache/webpack/server-production`

Keep the canonical checkout excluded from automatic cleanup. For Form, verify the `polish/form-pages` branch and preserve all local changes, including unpublished commits. Do not extend the exception to other checkouts.

Check the local gate, deployment processes and open files first. For the release checkout, require a clean release branch. Confirm the build ID, real path and ownership. Verify that only disposable, untracked compiler packs are present. Defer on links, mount boundaries, unexpected files or cache activity. Recheck idleness and free space immediately before clearing the packs. Preserve the preview, rollback files, other caches and source. Verify the build ID afterward and record the space recovered.

### Checkout retirement and full build artifacts

After pushing verified integration, record **retire** for a completed task or **keep** when the checkout will continue. Review the whole checkout for credentials, local files, build artifacts and release evidence. Keep any ambiguous preserved work pending a human decision. Keep the checkout if it holds local files or shared dependency links that should survive. Preview and apply from another checkout.

```bash
python3 scripts/worktree_closeout.py decide "$WORKTREE" --evidence "$REVIEW"
python3 scripts/worktree_closeout.py closeout "$WORKTREE"
python3 scripts/worktree_closeout.py closeout "$WORKTREE" --apply --owner-verified
```

For this separate operation, use `--clear-next` only after confirming the entire `.next` is regenerable and preserving required evidence and any needed prebuilt artifact elsewhere. Record the evidence location. Add `--keep` to retain the checkout while clearing a reviewed full build. `--owner-verified` records that the operator has checked current use and preserved work. It is required for this operation, including for manual checkouts. A retained T3 binding blocks checkout retirement. An active, waiting or unverifiable T3 state blocks full build clearance as well. Retirement also defers if other ignored files remain. The script uses `git worktree remove` without force, leaves the branch intact, and reports measured free bytes. Use `git worktree prune --dry-run --verbose` to inspect metadata for missing directories as a separate task. Keep the canonical prebuilt artifact available for exact reuse.

## Page consolidation

For route or menu consolidation, inventory affected pages and controls from both parents before merging. Record old and new routes, entry points, realm and role access, and action or callback dependencies. Verify intended moves, replacements and retirements against the final candidate in the relevant access states. Use the [settings consolidation audit](settings-consolidation-audit.md) as an example.

## Release procedure

Tasks run in their own worktrees under `~/.t3/worktrees/Estio/<branch>`, never as sibling folders in `~/Projects`; the deploy warns when it finds one. Merge reviewed work into `release/studio-go-live` using Build's existing merge flow or a reviewed Git merge; preserve both parents' behavior and migrations. This is the only deployable branch, and its candidate must equal the freshly fetched remote tip. The canonical clean checkout is `~/Projects/Estio-release` (it also runs the Mac Studio companion); the shared root is a working checkout on `work/shared-root-20261105`, retaining SIMRelay. Never deploy a task branch or copy a sibling tree over production.

Run focused checks and commit/push all release inputs, then run `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` from the canonical checkout. The owned script builds once. No detached/background deploy or manual Caddy/PM2 cutover. Production authorization must cover the concrete release; existing explicit authorization persists. Do not interpret a test/build request as deployment approval.

The script rejects tracked modifications (except explicitly excluded SIMRelay), untracked/ignored uploaded inputs, missing identity, a candidate behind/divergent from canonical or production, and any changed source/environment fingerprint. Fetch/ancestry checks repeat before slot deletion, schema mutation and cutover; a live observer aborts if canonical HEAD moves. Existing prebuilt reuse requires exact build ID and input fingerprint.

The [DearBuild release check](../scripts/deploy-review-admission.py) runs under the lease before worker preparation. It checks again before migration and cutover. It needs the root-only /root/.config/estio/postgres/services file and estio_estio_owner on local PostgreSQL. With no private runtime grants the check reads only the catalog. A missing admission schema stops release. Provisioned gates also need separate estio_estio_review_operator and estio_estio_review_app services. The operator closes the gate. The app login verifies closure on another connection. The script discards the challenge. Keep independent entry disabled. Never grant, open or restore a populated gate to fix a failed deploy. See the [operator checklist](2026-12-20-dearbuild/publication-rehearsal.md).

For a server disk-space failure, follow [server disk maintenance](server_maintenance.md) before retrying. The deploy checks available space again before replacing the inactive slot.

A persistent SSH holder owns the server's `flock` before backup/upload/slot deletion/schema changes. Every remote operation, including rsync, checks that token and is supervised; losing the SSH holder terminates its process group. A drain lock prevents a successor racing rollback. Heartbeats expire; lock files are never deleted to break ownership. A hung holder is diagnosed, not blindly removed. The cutover trap restores previous Caddy/symlink/Studio worker when interrupted before a successful soak/publication.

`/home/martin/.deploy-state/current-release.json` is the authoritative committed revision, build ID, source/environment fingerprint, slot, timestamp and previous identity. Only the exact serving artifact is atomically published after successful soak. Failed pre-cutover attempts and rollbacks leave the prior manifest current. A failure in optional services after successful publication still reports the actual serving release; diagnose it without pretending traffic rolled back.

The existing deployment SSH key is constrained by a server-owned forced-command gate to this lease protocol. Old scripts that send raw shell/rsync commands are rejected before server mutation. Other administrator keys and unrestricted root access remain an emergency administrative boundary; this prevents accidental old-tool deployments, not a malicious root administrator. Guard upgrades need a reviewed server install; a mismatched installed checksum fails closed, with no automatic bootstrap/bypass.

First adoption was explicit: live `6bDK2VVGQKdaTL7pnYc2r`, green, was verified against commit `04b24cdf` (2,262 deployed source files compared with zero mismatches) and its stored fingerprint. The bootstrap command refuses an existing identity and checks observed slot/build/Caddy. No future deployment can silently infer a revision from a branch or adopt an unidentified live tree.

The failed phase-6 migration is a separate one-time recovery: exact failed UUID/checksum, zero applied steps, expected SQL alias error, two fully copied settings rows and zero old keys are required. Private row/schema/ledger recovery exports were captured. The owned, leased workflow may mark only that known failure rolled back, then normal migrate deploy applies the corrected transactional migration. Any different failure requires fresh diagnosis; there is no general resolve/reset fallback.

Build's merge target remains `release/studio-go-live`. Its merger preserves a dirty shared checkout and pushes fast-forwards only. Before deployment, update the dedicated canonical checkout with `git pull --ff-only`, inspect the combined result, test, and commit. The root now contains the integrated code as a working branch; do not resurrect the older copied Library patch. Historical Library-only and phase-6-only checkouts are not release entrypoints and fail both local canonical validation and the server's old-command gate.

The local lease client keeps its heartbeat independent of remote Git checks. Remote Git probes have a 10-second timeout, one retry and a 20-second maximum verification age. The local `git rev-parse HEAD` check runs off the heartbeat path with a 10-second timeout and three attempts, and fails closed on a changed revision or 30 seconds without a successful check; `scripts/deploy-candidate.cjs` read-only git calls use a 60-second timeout with retries. It announces readiness only after the canonical tip matches; changed local/remote identity, lost parent/holder or expired verification terminates deployment. Timed-out Git/SSH probe process groups are cleaned up without ever raising: a probe that cannot be reaped counts as one failed probe, and the two-failure and 20-second rules decide. Probes write to temp files, not pipes, so a persistent SSH control master that leaves the probe's process group and holds inherited descriptors open cannot block a probe. SSH multiplexing stays allowed, because a fresh handshake per probe exceeded the 10-second timeout under build load. The server's 15-second lease TTL, synchronous stage-boundary checks, forced-command gate and immutable-input checks are unchanged. Verified with fifteen local lease-client tests and 11 server-guard tests; this fixes the upload interruption caused by a blocking GitHub lookup, without allowing an unverifiable release to continue indefinitely.

On December 20, two uploads of the same DearBuild build for `0b52c9fd7` stopped after SSH reported a server timeout. The lease client reported `Server deployment lease lost` before rsync reported the missing lease. The second command exited 143. The serving manifest still matched green at `7809b1699`. Neither attempt reached schema synchronization.

For this failure, inspect the first SSH error and preserve both logs. Check the serving manifest, process state, database migration status, canonical tip and artifact fingerprint. Keep the lease timeout, server guard and deployment locks unchanged. Obtain separate retry approval. If the upload competes with the SSH connection, test a local rsync bandwidth limit on disposable files before retrying. Use the owned deployment script for every attempt. Do not copy files into a slot manually.

The authorized retry published the same verified build to blue. A temporary directory on the deployment process's PATH contained only an executable named `rsync`. It ran `exec /usr/bin/rsync --bwlimit=160k "$@"` and preserved all arguments from the deployment script. A local file transfer first verified the rate and byte equality. The release transferred 56,198,012 bytes at 163,793 bytes per second. The deployment retained the original SSH heartbeat, server lease, checks and rollback behavior. The launcher removed the temporary directory on exit. This is a tested recovery option for this Mac. The two timeouts alone do not prove network saturation.

On December 10, two deployments of the verified `808b977e` prebuild reached the soak, then the local `git rev-parse HEAD` probe timed out after two seconds. The guard restored blue traffic and retained the applied forward migration. A retry used macOS Git (`/usr/bin/git`) on the deployment process's PATH and `caffeinate -is`. The same artifact passed the full soak and published to green through the owned workflow.

### Incremental deployment and recovery

Use the canonical branch and the normal queue. An embedded build automatically uses the release compiler cache. For a separate prebuild, run the usual disk, Companion and quiet-Mac checks first. Run `ESTIO_RELEASE_BUILD=1 npm run build` inside the clean canonical checkout. The gated builder owns the temporary production overlay, output cleanup and fingerprint. Leave `.next` in place before this command. Pass the successful build ID as `DEPLOY_PREBUILT_BUILD_ID` through the usual migrate-only command. The first run populates the webpack cache. Release machines with 8 GiB of RAM or less cache the client compilation only. The first server pack used 3.57 GB and heavy swap on the M1. Keep the compatible local Next.js RSC metadata so Next.js can reuse its webpack cache until the normal key rotation. Never copy the cache to a server or another checkout. Apply the [Mac disk advisory](mac-disk-pressure.md#mac-disk-alerts-during-a-release). Never charge a prebuilt upload for a second compile.

The keeper records queue, build start, `RELEASE_TIMING` events, rsync totals, cache decisions and acceptance separately. At `PUBLIC_BUILD_VERIFIED`, report availability to the requester with service and retirement checks pending. This signal requires publication after soak, public Estio health, the exact Estio version and the same build on Substo sign-in. If the check cannot confirm both sites, withhold the availability message and verify directly. Continue all service checks, the normal lease release, retirement and both samples before final acceptance. Never mark the queue accepted from the early signal.

| Condition | Response |
| --- | --- |
| Missing cache, interrupted compile or changed toolchain, environment or build configuration | The release builder starts cold. It discards incompatible packs and RSC metadata. A source change during the build stops publication. Inspect a leftover overlay before another build. |
| Low disk or damaged compiler packs | Review eligible caches and both volume readings. Use `ESTIO_SKIP_WEBPACK_CACHE=1` for a constrained build. Continue a verified prebuilt upload while the coordinator reviews disk alerts. Never delete an artifact needed for recovery. |
| Server memory pressure | Admission waits at most 60 seconds for temporary pressure, then checks the original threshold and the previous handoff. If blocked, inspect service memory and active jobs. Defer the release until the host recovers. |
| Slow or interrupted transfer | Keep the proven 160 KiB/s limit when the link needs it. Compare content against the inactive slot. The fresh incoming directory receives only the current file set. No running tree is a hard-link source. An incomplete transfer cannot promote. A later authorized attempt clears only a matching recorded incoming directory. Preserve unrecognized paths for inspection. |
| Changed lockfile, package metadata, Prisma schema, toolchain or installed tree | Run a fresh production install. The first use of each color needs one. Every deploy generates the Prisma client and runs migration checks. A failed install or generation leaves no reusable certificate. |
| Stale or suspect reuse | For a separately approved cold recovery use `ESTIO_COLD_RELEASE=1` for both prebuild and deploy. This disables compiler reuse, transfer comparison and dependency reuse. Keep all lease and readiness checks. |
| Lost lease, branch movement, schema error or failed cutover | Stop. Preserve logs. Reconcile the manifest, live version, worker ownership and migrations with the keeper. The existing switch trap handles pre-publication rollback. Never retry a forward migration blindly. |
| Public mismatch or service failure after publication | Report the actual serving identity and hold acceptance. Check both domains, Caddy, worker status and the rollout record. Use an approved corrective release when required. Never replay a deploy to fix a missing notification. |

### Settings KMS credential and verification

Set `GCP_KMS_KEY_PATH` and `GCP_KMS_CREDENTIALS_FILE` in the canonical checkout's ignored `.env.prod`. The deploy checks that both settings survive the server overlay merge. The separate credential setting keeps settings KMS independent of the WhatsApp session-auth overlay's `GOOGLE_APPLICATION_CREDENTIALS`. See [production KMS environment](site-settings-platform.md#production-kms-environment-variables).

Deploys verify the server's existing service-account JSON. Supply `ESTIO_KMS_CREDENTIALS_SOURCE` only when provisioning or replacing that file from a trusted local copy outside the repository. The deploy preflight checks an encrypt/decrypt round trip before the target starts. For a key change or recovery, set `DEPLOY_VERIFY_SAVED_SETTINGS=1` to also decrypt existing production settings secrets before cutover. The probe reads the database and reports aggregate counts only.

## Companion continuity checks

Record timestamped `df -k` readings for the checkout and Companion home before a build, before lease acquisition and before cutover. Monitor peak usage during the build. The 12 GiB estimate covers build output and swap above the configured Companion processing floor. Use it for planning. Local free-space targets trigger alerts and safe cleanup only. Continue approved releases even below the advisory. Report any degraded Companion processing separately. A verified prebuild streams from disk without a second build. Never hold an upload for a cleanup target. Preserve all server checks, including the 3 GiB disk minimum, and stop on actual write failures or failed artifact checks.

Keep web, hosted worker and paired-device readiness separate. Start the candidate web and verify it before Caddy switches traffic. The hosted Studio worker replacement has its own graceful drain, job leases and readiness gate. Preserve the old web drain and the Mac pairings. Follow the existing WhatsApp continuity principle of keeping an unchanged healthy runtime and durable credentials in place. A web deploy does not need a Mac restart. Treat companion updates as a separately planned change with compatible client/server versions, no active work on that Mac and a post-restart heartbeat check.

Capture the pre/post no-spend Devices, AI Settings and Source Assistant check on both editions and record any missing signed-in evidence. [Studio readiness runbook](studio-readiness-runbook.md#paired-mac-continuity-at-release)

## Studio bin purge schedule

The nightly 03:30 `run-cron-endpoint.sh studio-bin-purge 280` entry is installed by the guarded deploy itself, never by plain SSH (the forced-command gate rejects it). After a successful cutover, still inside the lease, `deploy-local-build.sh` runs `scripts/install-cron.sh --studio-bin-purge-only` from the live symlink. That mode replaces only the Studio bin purge line by its script/endpoint name, leaves every other crontab line untouched, and writes the path as `/home/martin/estio-app/scripts/...` so a blue/green switch keeps it valid. A failure is recorded as a post-cutover failure like other optional steps. Running the script again changes nothing (idempotent). The full `scripts/install-cron.sh` remains the complete schedule registry; the deploy deliberately does not rewrite the other jobs. `run-cron-endpoint.sh` reads `CRON_SECRET` from the app's `.env` when the crontab environment does not carry it.

Every guarded deploy also runs `studio-schedules` once after cutover, inside the lease. That sweep wakes opted-in Knowledge conversation learning for the serving revision (the response's `conversationWake` shows `serving` and the number `woken`), so the automatic forward-only watch runs after each deploy without a recurring crontab entry; installing a recurring `studio-schedules` entry stays a separately authorized operation. A failure of this default run is a warning only. To run the purge once by hand and read its log, set `DEPLOY_CRON_RUN_ONCE=studio-bin-purge` on a normal owned deploy (`studio-schedules` is the only other accepted value; an explicitly requested run that fails fails the deploy). The job runs on the server after cutover and its last log lines are printed; its endpoint response is the log's `SUCCESS: HTTP 200 - {...}` line. Every other server command also has to go through a lease-holding deploy; there is no separate unguarded path.


## Worker handoff and release acceptance

The guarded deploy checks available RAM before backup and again before replacing a slot. Keep 768 MiB or 10% of total RAM available, whichever is greater. The serving CRM worker must have a fresh active acknowledgment matching its PM2 PID. A legacy worker hold prevents another release. Before the first adoption of the timeline protocol, only these checks apply to the prior handoff.

Each slot has one private, atomically replaced rollout record in the deployment state directory. The deployment lease controls updates. The delayed drain records retirement under the existing locks. The collector accepts only the matching published identity or the candidate with a fresh matching lease. The dashboard never receives tokens. Process start windows classify planned replacements only with zero restarts. A transient link mismatch needs a matching switch, recent lease, healthy sites, both web slots, expected CRM states and required services.

Publication starts verification. Release the deployment lease normally so retirement can finish. Do not hold it while waiting for samples. Confirm both sites, one active CRM worker, retirement of both previous processes, required workers, PostgreSQL, Redis and stable host and application readings. System Health requires two consecutive samples 4.5 to 6 minutes apart after PM2 save and drain. A gap or runtime fault resets the count. Media, backup and noncritical disk warnings remain separate. A subsequent deployment checks the matching record and fresh report before proceeding. A drain over 20 minutes raises an alert. Inspect busy sockets, worker acknowledgments, PM2 state and locks under the guarded procedure. Never edit a report or remove a hold to pass admission.

For a specific approved incident fix, the keeper may set `ESTIO_TESTED_INCIDENT` to the exact check key, hyphen and UTC onset in Unix milliseconds. Use it only after recording the corresponding passing regression and reviewed corrective change. Leave it unset for normal releases. A verified fix requires a closed matching incident that predates the new rollout, two passing readings and no newer occurrence. This is a keeper attestation plus live checks. It does not prove a permanent cure.

For rollback, preserve the ownership and admission protocol in a corrective canonical release. Restore the last reviewed compatible watcher with the existing private bindings and delivery state. If the handoff itself failed, investigate the incomplete step before another release. Do not bypass the lease or replay jobs.

### Live connections and tab updates

The Estio and Substo app shells use a signed-in, same-origin comparison at `GET /api/app-update`. An eligible response contains only an update boolean. The running revision must match the private publication marker. An unpublished candidate gives no decision. Keep the Estio health and version paths blocked on Substo. Visible tabs check about once a minute and when they resume. The header offers **Update ready**. **Later** keeps the document and its drafts open. A stale action prompts a status check and an explicit refresh. Never retry a write automatically.

The deploy script excludes slot markers from the upload. It records `.next/estio-published` on the new slot after guarded publication. The existing `.next/estio-draining` on the retiring slot tells long-lived event feeds to finish their responses. On rollback, signal the rejected candidate only after restoring the old traffic route. These signals do not authorize retirement. Keep the socket, worker, lease and two-sample checks in force.

Notifications and conversations use the same handoff in both editions. Viewing sessions and prospecting keep their existing access rules. The event routes share a five-second check while subscribed. The browser reconnects on the same origin after a staggered delay. It passes the last event ID through the usual authentication and replay checks. Replay is bounded. An offline client can miss events. Refresh the relevant view if its state is uncertain. File transfers, jobs, finite write streams and the separate audio relay must finish normally.

During adoption, a process started from older code cannot observe the signal. Save any edits before refreshing older tabs. Never force-close sockets to advance acceptance. If a drain persists, inspect sanitized connection counts, slot identities and worker acknowledgments with the guarded procedure. Check the publication and retirement records. Do not edit them or log URLs, tokens or payloads. For the next ordinary release, verify a tab opened on the first supporting build reconnects and offers the update. Do not deploy twice solely to test it.

## Mac disk pressure

Use [Mac disk pressure](mac-disk-pressure.md) before allocating task checkouts and at release preflight. Start diagnosis immediately on a shortage. Keep the existing retirement safeguards.
