# DearBuild 1.5 · Mac worker recovery

**Local rehearsal only, 19 December 2026.** The reported LaunchAgent pointed into a deleted temporary checkout. Its current state is unknown. The procedures below require separate operator authority. No step grants permission to run work.

## Prepare offline

Use the Mac account that owns `co.estio.build-worker`. Keep the old agent, worker environment, T3 ownership receipts, checkpoints and worktrees intact. Never recreate the deleted path or copy a script into it. Never print launchd details, plist contents, environment values, request bodies or raw errors into a shared log.

Use the [canonical release workflow](../release-workflow.md). Wait for a reviewed release containing the diagnostic modes and this helper. Coordinate with the release keeper so the checkout cannot change during recovery. Use the fixed checkout at `~/Projects/Estio-release` and its installed dependencies. Check the trusted Homebrew Node installation, tsx and Git configuration. The helper does no fetch. Local Git cannot prove publication or remote freshness.

Set `REVIEWED_HEAD` from the independent release review. Use the full 40-character commit. Verify that this commit exits before dispatch for both diagnostic modes. Set `WORKER_ENV` to an absolute, persistent, private file path under this user's home. Keep the file outside version control. Check its owner, parent permissions and ACLs. Use mode 0600 or 0400 and no links. Review any settings from the previous plist privately. Stop on conflicts or missing settings. Preserve the existing worker identity, execution flags, T3 paths, checkpoint and delivery roots.

The helper accepts simple unquoted `KEY=value` lines, blank lines and whole-line comments. Use the [worker settings](../build-workspace.md#local-preflight-and-one-shot-inventory) with explicit `BUILD_CHECKOUT` and `BUILD_ORIGIN=https://estio.co`. Duplicate keys, whitespace in values, runtime overrides and unknown keys fail. Never source the file. Do not edit the original to force a pass.

```sh
cd "$HOME/Projects/Estio-release"
python3 -I scripts/build_worker_recovery.py --revision "$REVIEWED_HEAD" --env-file "$WORKER_ENV"
```

The default dry run checks the exact release root, branch, Estio origin, clean index and worktree, reviewed HEAD and tracked worker bytes. It checks the current plist label and private file. It makes no service or network request. Stop on any failure. Confirm local preflight and inspect the inventory counts in a clean environment.

```sh
env -i HOME="$HOME" PATH=/opt/homebrew/bin:/usr/bin:/bin /opt/homebrew/bin/node --env-file="$WORKER_ENV" --import tsx scripts/build-worker.ts --preflight
env -i HOME="$HOME" PATH=/opt/homebrew/bin:/usr/bin:/bin /opt/homebrew/bin/node --env-file="$WORKER_ENV" --import tsx scripts/build-worker.ts --inventory
```

Require every preflight check to pass. Match both heads to the approved revision. With approval for a private local backup, prepare the replacement.

```sh
python3 -I scripts/build_worker_recovery.py prepare --revision "$REVIEWED_HEAD" --env-file "$WORKER_ENV"
```

Preparation creates `~/.estio-build-worker-recovery-<revision>/` with mode 0700. It saves the original bytes, disabled plist and integrity record with mode 0600. It refuses to overwrite an existing backup. Preserve any partial directory after an interruption. The current LaunchAgent stays unchanged. The new plist uses absolute paths and ends in `--preflight`. It carries no inline secrets, inherited triggers or execution command. The original plist retains the old settings for review and rollback.

## Inspect the whole ledger

Use existing, separately authorized read access to the primary Estio PostgreSQL database. Confirm the database, schema, serving revision and full table visibility independently. Never transfer database credentials to the worker. Use an approved operator session with a private libpq configuration. Run the reviewed query in a new session. Check both exit codes with pipe failure enabled.

```sh
set -o pipefail
psql -X -qAt -v ON_ERROR_STOP=1 -f scripts/build-worker-readiness.sql | python3 -I scripts/build_worker_recovery.py readiness
```

The SQL uses a single read-only snapshot of all Build rows. It disables partial results from row security by requiring full visibility. It returns counts, the queue flag and database time. The helper rejects missing, malformed, duplicate, future or older-than-60-second evidence. Treat a failed command, untrusted report, replica lag or concurrent change as unknown. Do not manufacture a report from UI data.

| Reading | Required operator review |
| --- | --- |
| Jobs and approvals | Inspect every nonterminal job, including proposals, active writers, review, external work and blocked results. Check approved states and retained approval objects separately. Terminal approvals are history. They grant no new authority. |
| Leases | Inspect any token, deadline, working, stopping or expired state. Match checkpoints and worker identity to process evidence and the linked T3 thread. Confirm no active run, pending request or surviving writer. Expiry alone proves nothing about termination. |
| Actions | Check `checkpoint.workflow` even on completed jobs. Queued, running, blocked or uncertain actions require review. Check legacy merge state, receipts and any release in progress independently. |
| Conversations | Inspect all open conversations, execution mirrors and unsent owner messages. Check errors, waiting questions, plans and Start messages in T3. Sync can discover approvals absent from the database. |
| Policy | Review pause state, enabled profiles, daily grants, Autopilot and watched references. Verify local opt-ins independently. Preserve existing settings. Never toggle them to clear a report. |

A nonzero blocker count requires review. Stop on an unknown result. Do not clear, retry, archive, revoke or replay anything during inspection. Keep every lock and lease. Escalate discrepancies to the owner. The workspace limits jobs to 200 and open conversations to 20. Reading it can archive completed conversations. A normal `poll` writes presence and can mark leases expired. `--once` runs a full cycle. Pause does not stop conversation or release loops. A worker can claim an action before checking its local implementation opt-in.

## Check idle contact and map separately

After explicit permission for authenticated contact, verify the serving code still routes `talk-poll` directly to the read-only branch in `lib/build/talk.ts`. Stop if uncertain. The helper sends one HTTPS request to Estio. It follows no redirects. The response can contain private conversation data. The helper discards it without logging, relaying or acknowledging anything.

```sh
python3 -I scripts/build_worker_recovery.py contact --allow-contact --revision "$REVIEWED_HEAD" --env-file "$WORKER_ENV"
```

Success confirms an authenticated read only. The response has two five-row limits. It cannot prove idle work, heartbeat, T3 availability or absence of pending actions. Do not use another worker command as a probe.

Obtain separate permission for a map write. Review the dry-run counts and potential stale records first. Recheck the revision and the private inputs. Use only the [one-shot inventory](../build-workspace.md#local-preflight-and-one-shot-inventory).

```sh
env -i HOME="$HOME" PATH=/opt/homebrew/bin:/usr/bin:/bin /opt/homebrew/bin/node --env-file="$WORKER_ENV" --import tsx scripts/build-worker.ts --inventory --apply "$REVIEWED_HEAD"
```

Require the returned HEAD to match. Verify `BuildControl.worker.head` and `scannedAt` independently through authorized read access. Check that the heartbeat did not change. A map write can mark records stale. An uncertain reply can follow a successful write. Stop and reconcile before any retry. Repeat the ledger inspection after a write.

## Install disabled or restore

Obtain explicit approval for each local change. Confirm the correct GUI domain, no competing installer and no surviving worker or T3 writer. Use a scheduled maintenance window. The service must already have a persistent disabled override and be unloaded. If loaded, coordinate an authorized drain with the owner. Verify stopped writers before any separately approved disable or unload. The helper never performs those operations.

```sh
python3 -I scripts/build_worker_recovery.py install-disabled --revision "$REVIEWED_HEAD" --env-file "$WORKER_ENV"
```

Installation rechecks the reviewed inputs and saved hashes. It only accepts a known disabled override and an explicit service-not-found result from read-only launchctl inspection. Missing permissions, unfamiliar output and loaded services block replacement. It repeats these checks before the atomic file replacement. The diagnostic has `Disabled=true`, `RunAtLoad=false` and `KeepAlive=false`. Keep the override in place. Do not bootstrap or kickstart it.

For rollback after installation, keep the same disabled and unloaded state. Use the original recovery revision even if the checkout moved. Run the reviewed helper from trusted code.

```sh
python3 -I scripts/build_worker_recovery.py restore --revision "$REVIEWED_HEAD"
```

Restore checks both saved hashes and the exact installed diagnostic. It restores the original bytes and mode without needing the worker environment or old checkout. It does not repair the missing old script. Keep the restored agent disabled. Preserve the backup for independent verification. Stop on drift or partial results. A plist rollback cannot reverse map changes.

## Execution stays blocked

The `activate` command evaluates the same stdin report and always refuses activation. Even an empty ledger is a point-in-time observation. No existing operation binds that inspection to the start of every execution loop. A concurrent approval or a newly discovered T3 Start can invalidate the result.

The narrow follow-up is a separate, reviewed service admission step. Require explicit owner approval for the exact revision and configuration. Revalidate them on each start. Bind fresh full-ledger and stopped-writer checks to admission before any poll, talk sync, usage report, watch, claim or release relay. Fence concurrent changes and reject stale grants. Keep automatic start off until separately approved. Repeat the synthetic restart with late-arriving work before a live test. Verify the heartbeat and inventory independently after an authorized start.

## Disposable evidence

Task branch `t3/dearbuild-worker-recovery` started at `527e2b29c651b641bb2b97dbac65603b0da7a452`. Run the following focused tests from the task checkout.

```sh
python3 -B scripts/build_worker_recovery.test.py -v
NODE_ENV=test node --import tsx --test --test-reporter=tap lib/build/worker-diagnostics.test.ts
```

- Seven Python tests passed. A disposable home contained a synthetic Git repository, private environment, binary plist and fake launchctl. The rehearsal checked offline preparation, one fake authenticated read, disabled installation and byte-for-byte restoration after losing the source and environment. The fake launchctl recorded inspection only.
- An isolated PostgreSQL 17 single-user backend used four synthetic tables without a listener. The aggregate found three pending jobs, two pending approvals, two expired leases, four unfinished actions and six open conversations. The fixture also held 201 completed jobs and 51 archived conversations. The SQL test skips if the local Homebrew PostgreSQL 17 binary is absent.
- Missing, stale, malformed, pending and even clear reports could not activate a service. Changed sources, hidden index flags, unsafe private files, ambiguous launchd state and changed backup or installed files failed closed.
- Six diagnostic tests passed with a disposable HOME. The existing VM fixture simulated the worker entry with fake filesystem, Git and HTTP. Pinned inventory sent exactly one reconcile and ignored returned jobs and talks. No model, T3, queue or release action ran.

No live service inspection, account access, credential use, plist edit, API request, real worker run, release or production change occurred. Actual launchctl output, private configuration, signed-in connectivity and inventory remain unverified.
