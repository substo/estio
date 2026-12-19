# Automation dashboard API and UI handoff

The task branch is `t3/automation-dashboard-api`. It starts at the fetched release tip `36f50829`. Both apps use the same code. Phase 1 adds a read path. It leaves the Settings form and the queue admission rules in place.

## Connect the page

1. Use `readAutomationDashboard(access.locationId)` from `lib/studio/automation-dashboard-read.ts` in `app/(main)/settings/automation/page.tsx`. Replace the separate configuration and device reads. Keep the existing Settings context, host check and edit permission.
2. Pass the snapshot into a client component in `app/(main)/settings/automation/view.tsx`. Use `AutomationDashboard`, `AutomationDashboardMac`, `AutomationJob`, `AutomationDelay` and the constants in `lib/studio/automation-dashboard.ts`. Adapt `mac-status.tsx` to use these fields. The new response omits raw reports.
3. Poll with the rendered Location ID. Use the same ID after each response. Keep only one request in flight. Cancel on unmount or tenant change. Pause in hidden tabs. Refresh on focus, after a save, and when a countdown expires. Use `automationPollMs` (10 seconds) between successful polls.
4. Keep unsaved form edits and the original optimistic version together. Refresh the form after a successful save. Show an external version change before replacing edits. Keep `actions.ts` and `pacing-form.tsx` as the write path.
5. Keep the Devices and Studio schedules links. Preserve the existing `from` parameter for CRM and Studio. Check populated, empty, offline, failed, keyboard and mobile states.

```ts
import { automationDashboardPath, type AutomationDashboard } from "@/lib/studio/automation-dashboard";

async function poll(locationId: string, signal: AbortSignal): Promise<AutomationDashboard> {
  const response = await fetch(automationDashboardPath, {
    credentials: "same-origin", cache: "no-store", signal,
    headers: { "X-Studio-Tenant": locationId },
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
```

`GET /api/studio/automation` uses the active tenant cookie and the current Studio account. The header only checks that the tab still matches. Both ADMIN and MEMBER can read. No request parameter can select another tenant. No commands run. The server disables caching.

The server reader returns null for denied access. A read failure throws. The route returns JSON with an `error` string for failures. Clear the snapshot on 400 (invalid header), 403 (no access) or 409 (missing header or changed tenant). Stop polling until the page reloads. On 503 or a network failure, mark the previous snapshot stale and back off. Never substitute zero counts for an error.

## Interpret the snapshot

All timestamps use Unix milliseconds. Use `asOf` from PostgreSQL for the initial clock. Advance it by elapsed time on the client. The server reads queue totals, rows and Macs in one statement. It reads the saved `config` separately. The version check protects the delay explanation during a settings change.

- `queue.queued` includes future retries. `queue.running` counts jobs with a live lease. `queue.expired` counts expired leases awaiting reconciliation. Do not add these to either active count.
- `queue.jobs` contains up to 25 rows. Running jobs come first. The next sort keys are `runAfter`, `createdAt` and `id`. Display the total from the counts. The list order does not predict claim order.
- Coverage includes device jobs for source details, comments, watches, imports, transcriptions and slide retries. It excludes saved-transcript corrections, binned jobs, hosted jobs, Discovery and Trends.
- Use `automationJobLabels[job.type]` and the separate `bucket`. Use `job.id` as the row key. Link only when `href` exists. The server returns a local Library path for a matching, live source with database reader permission. Other jobs keep a generic label. No job title, external URL, payload, failure text, command or credential appears in the response.
- Match `macId` to `macs[].id`. A missing or revoked Mac has no link. The server prioritizes Macs on the job page, then recent check-ins. It returns up to 100 Macs. Show a truncation notice when `moreMacs` is true.
- `reason` gives the primary state. The type lists all codes. For a guard reason, use `automationHoldMessage(job.hold)` from `lib/studio/automation-policy.ts`. Other codes describe a live lease, availability, Setup, processing, resources, pending admission, busy Mac or server delay. `awaiting_claim` means no known block. It does not guarantee a start.
- `runAfter` is the server floor. `hold.retryAt` is the reported guard deadline, which can include several constraints. `job.retryAt` uses the later bound for a timed reason. It is null for an unknown time, another prerequisite or a running job. Verification and storage have no countdown. Show the existing verification instructions only for an active verification hold.

Example of a queued row with a server floor later than the Mac deadline

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "macId": "00000000-0000-4000-8000-000000000002",
  "type": "comments", "bucket": "comments", "status": "queued",
  "href": "/studio/library/00000000-0000-4000-8000-000000000003",
  "createdAt": 1797681600000, "runAfter": 1797681605000,
  "reason": "minimum_spacing",
  "hold": { "reason": "minimum_spacing", "retryAt": 1797681603000 },
  "retryAt": 1797681605000
}
```

## Show evidence per Mac

- `online` requires a heartbeat less than 90 seconds old and no draining flag. Show `seenAt` for context. Offline reports retain historical data only. Current holds, running work and current delay are unavailable offline.
- `paused`, `processingEnabled`, `processingBlock` and `outsideWorkingHours` explain processing. `workingHours` gives the saved start, end and time zone or null. Check `setupApplied` before describing the saved hours as applied. The Mac reports the actual block. Do not invent a resume time.
- `protocol`, `configVersion` and `settings` describe the last acknowledgment. Protocol 1 needs an upgrade. Missing or invalid reports are unavailable. Protocol 2 is pending until the version matches. A previous version can still run. A null acknowledgment blocks new covered claims.
- `running` is the reported network bucket. Never add it to the database running count. `holds` has one entry for each bucket. `recent` has up to 12 validated events, newest first. Show activity as history. `platformRetryAt` is the unexpired cooldown from a reported rate-limit event. Null means no current cooldown evidence in this history. A longer combined guard deadline can still apply.
- `delay` is null without a reliable measurement. Its `at` is the last network job completion. Its `workload` contains bounded rows, observed requests, operations and durationMs. Use `automationWorkloadBounds` and `workloadContribution` from `automation-policy.ts`. Preserve ties in `dominant`. Zero work has no dominant input.
- `delay.atCompletion` gives the interval under the recorded settings. `delay.current` uses the same workload and the currently acknowledged policy. Each includes the version, min/max seconds, ratio, dominant inputs, intervalMs and eligibleAt. Eligibility applies to spacing alone. Never infer the actual start or the actual time a person waited.
- Use `spacingClock(delay.at, delay.current.intervalMs, now)` for elapsedMs, creditedMs and remainingMs. For example, 125 rows and 10 operations tie at 50%. With limits of 1–60 seconds, spacing is 31 seconds. After 12.5 seconds, 18.5 seconds remain. An hourly or platform hold can last longer.
- When `current` is null, use `delay.reason` (offline, running, pending or unconfirmed). Never recompute historical settings from the current form. Companion 113 supplies no historical policy. A matching spacing deadline can confirm its current interval. A newer restriction can hide a completion on 113. In that case the server returns no delay.

## Companion and verification

Companion 114 keeps protocol 2. It adds optional `youtube.completion` with `at`, `bucket`, `workload`, `configVersion`, `minIntervalSeconds` and `maxIntervalSeconds`. The guard captures this even after a platform restriction. Its private file keeps pairing stamps. It shares limits and restrictions across the Mac account. It only transmits events stamped for this pairing. Old unstamped history stays local after upgrade. The API filters 113 events by device registration and receipt time. No schema migration is necessary.

The branch passed 184 focused tests, the scoped TypeScript check, and `bash scripts/test-studio-character-sheet.sh` with disposable PostgreSQL 17. The SQL fixture adds the two bin columns from migrations outside that focused suite. It checks both realms, real membership roles, changed and private sources, queue bounds and lease expiry. The route tests mock identity and storage. No full build, deployment, signed-in browser, live provider request or actual paired Mac run took place.

Run the focused tests from the checkout with zsh or bash.

```sh
node --import tsx --experimental-test-module-mocks --test lib/studio/{route-context,devices-policy,video-transcription-policy,source-details-readiness,automation-settings,automation-policy,automation-dashboard,companion/{automation-guard,companion,video-transcribe,source-details}}.test.ts 'app/(main)/settings/automation/actions.test.ts'
bash scripts/test-studio-character-sheet.sh
```

For the scoped compiler check, extend the repository tsconfig. Set incremental to false. Include `lib/studio/automation*.ts`, `lib/studio/companion/automation-guard*.ts`, `app/api/studio/automation/*.ts` and `scripts/studio-companion.ts`. Check the local heavy-work gate before running `npm run typecheck -- --project <config>`.
