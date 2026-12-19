# Automation pacing phase 4 verification

The task branch includes canonical release commit `ffa39e41`. It keeps the first pacing migration intact. The policy migration follows it.

Companion 113 waits for its Location policy before it claims source fetches or video work. PostgreSQL honors explicit readiness flags even if the last Mac report is older. Companion 111 claims still accept the original request shape. Protocol 1 receives its compatible limits. The disposable fixture checks a queued comment fetch that predates the new budget marker.

Manual Fetch comments defaults to Off for the hourly cap. The default interval is 1–60 seconds. Elapsed time after a fetch reduces the remaining wait. The background and transcription budgets are separate. A saved legacy override retains its combined cap until an admin changes either allowance, removes the override, or resets settings.

The Mac rechecks its processing gate after it saves admission. A gate change before the extractor starts does not spend a slot. The native process keeps a Retry-After hint printed while it is stopping. A late Chrome restriction still applies. Source fetches require a Location admin using their own account.

## Checks

- All 245 focused tests passed. They cover settings actions, tenant permissions, device commands, workload timing, local gates, restart, restrictions, fetches, transcriptions, and lease reporting.
- The disposable PostgreSQL 17 fixture passed. It covers both pacing migrations, legacy clients and queued jobs, claim overlap, deferral, lease fencing, and saved YouTube IDs.
- The targeted TypeScript check found zero diagnostics across 45 changed files.
- The branch diff check passed. The [phase 3 browser fixture](phase-3-verification.md) covers desktop, mobile, and keyboard behavior.

## Release smoke

1. Apply both server migrations, then update the existing paired Mac to Companion 113. Confirm **Settings applied** in **Settings → Automation**.
2. Check Automation as an admin and a member. Save a YouTube override and confirm the Mac acknowledges it. Check the Devices and Studio schedules links.
3. Fetch comments on two authorized sources in succession. Check that the second request respects the remaining wait and that saved comments stay visible. Repeat a completed fetch and check for duplicate IDs. Restore the original settings.
4. Use fixtures to verify 429 and CAPTCHA handling. Check queued work and saved rows during the hold and after recovery.

Signed-in routes, actual saves, and Mac acknowledgment remain release checks.
