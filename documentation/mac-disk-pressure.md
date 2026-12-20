# Mac disk pressure

The release keeper owns rollout and release artifacts. The disk thread owns diagnosis. Use the clean canonical release workflow for eligibility. The shared root can have older scripts. Read the local ship skill's DISK.md for the installed monitor.

## Before allocating space

Check free bytes on the target volume before starting a batch, adding a worktree, installing dependencies or building. Include pending work and the applied Companion reserve. Use 32,884,901,888 bytes as the default release advisory. Increase it for a higher reserve or measured peak. Budget at least the measured size of a comparable checkout per worker. Below the advisory, defer optional fan-out. Reuse an idle checkout only within the same task and ownership. Link approved dependencies. Recheck after each batch.

## Respond immediately

1. Read recent keeper messages, including holds, overrides and pending artifacts. Check the canonical heavy-work gate and free space. Report any threat to an active build. Never start a second deploy.
2. Compare the monitor samples with Git registrations and checkout creation times. Rank paths by allocated size. Separate recent growth from existing usage. Check the settlement report for holds, exclusions and grace periods. Treat APFS estimates as upper bounds.
3. Review disposable task fixtures and eligible compiler caches first. Use the canonical release workflow and its verification tools. Next review expired scratch and integrated, idle retirements. Retire a settled checkout as soon as the safety checks pass twice. Require its exact tip in both pushed and serving history. No minimum age applies. Never convert a keep decision because of age or disk pressure.
4. Ask owners to review temporary holds after integration. Check actual Git ancestry, including squash or split histories. Preserve uncertain work, active sessions, unpublished commits, dependencies, logs, backups, shared, canonical and Companion paths. Require explicit permission outside existing cleanup authority.
5. Measure again. Report free bytes, remaining shortfall, protected paths and next action to the keeper during a blocked release. Leave rollout decisions to the keeper.

At handoff, record a reason and a review event for each temporary hold. Revisit it when that event occurs. Avoid new checkouts for read-only reviews.

## Batch check

Run `python3 scripts/worktree-budget.py COUNT` on this Mac before requesting new task worktrees. Include pending requests in COUNT. Use `--per-task BYTES` for larger tasks and `--reserve BYTES` for greater release headroom. The minimum per task is 300 MiB. A failed check defers the batch. Recheck before each allocation. The check estimates capacity and does not reserve space across sessions.

Use the canonical release tip as the base for independent work. Older branches can still include Android build output. Regenerate Android outputs with Gradle when needed. The Git history retains previously tracked artifacts.
