# Studio Automation settings

Open **Settings → Automation** from CRM or Studio. The settings apply to the active Estio Location or Substo Brand. Members can read them. Location admins can edit them from their own accounts. **Studio schedules** opens the existing schedule list. **Devices** opens the Mac setup, including working hours.

## Limits

| Control | Default | Accepted values |
| --- | --- | --- |
| Manual Fetch comments cap | Off | Off or 1–6 jobs per rolling hour |
| Background and import cap | 2 | 1–6 jobs per rolling hour |
| Transcription and Fetch details cap | 2 | 1–6 jobs per rolling hour |
| Minimum interval | 1 second | 1–600 seconds |
| Maximum interval | 60 seconds | Minimum interval through 600 seconds |

These defaults can serve multiple providers. YouTube is the first provider. Enable its override to use a full set of separate values. Each Mac applies the effective YouTube policy. Use **Devices → Setup** to set the Mac’s working hours, time zone, power and disk requirements.

The Library **Fetch comments** action uses the manual allowance. Its yt-dlp and Chrome stages count as one job. **Fetch details**, explicit transcriptions from search or a source, and slide retries use the transcription and details allowance. Pasted-link imports, Knowledge comment watches and gated background transcriptions use the background and import allowance. Comments read during these jobs count with the job. A correction that reads a saved transcript needs no YouTube slot. Discovery searches, Trends, hosted tasks, and a person’s browsing keep their own controls.

The first idle request can start immediately. Each job that contacts YouTube records its completion time. The next interval starts from that time. Time spent reading after the fetch counts toward the interval. The Companion uses the largest of the observed workload fractions below. It scales that fraction across the configured interval and rounds up to whole seconds.

- Up to 250 extracted rows, for comments and replies.
- Up to 100 observed Chrome watch and YouTube API requests.
- Up to 20 extractor or browser operations, for work that cannot report individual HTTP requests.
- Up to 120 seconds of elapsed network-stage work. A Chrome stage can include time spent saving incremental results.

The Companion keeps the measured values and completion time across restarts. Polls calculate the same earliest retry until a setting, restriction or recorded job changes. The interval uses observed work. YouTube sets its own limits.

## Holds and recovery

One guarded YouTube job can run at a time in the macOS account. The Companion saves admission, restrictions and completion in a private local file. Existing pauses, allowed work, working hours, power and disk settings still apply. A live lease and current tenant and account authority remain necessary for writes.

When a hold is known, the job stays queued. A hold found after a claim releases the lease and restores the attempt. The server applies a five-second retry floor to that deferral. The Mac calculates the exact hold independently. Repeated clicks reuse the active job for the same source. Previously saved comments, details and transcripts stay available. A finished transcript can still save when a restriction stops its optional slide read. A separate slide retry can resume from the saved transcript.

YouTube HTTP 429 pauses the covered work on that Mac. The first wait lasts at least 30 minutes. Repeated limits increase the automatic wait to at most 24 hours. An observed longer `Retry-After` takes precedence. Chrome reads the response header. The yt-dlp path uses it when the tool prints it. Eligible work resumes after the wait. A restriction stops further extractor or browser requests for the job.

YouTube verification stops covered work until someone resolves the check. Complete the check in Chrome on the affected Mac. Then run this command from the Companion checkout.

```sh
npm run start:studio-companion -- youtube-resume --verified
```

This clears the verification hold locally. Rate limits and usage history still apply. Verification-held jobs then resume when the Mac can take them. If a process stops unexpectedly during a network job, the persisted start record can impose an interruption hold. The queue retains its usual lease-expiry rules.

## Web and Companion contract

The document key is `LOCATION / <active Location ID> / location.automation`. `readAutomationConfig` returns the document’s optimistic version and normalized value. Missing documents return version 0.

```json
{
  "version": 0,
  "value": {
    "schemaVersion": 2,
    "defaults": {
      "commentsPerHour": null,
      "backgroundPerHour": 2,
      "mediaPerHour": 2,
      "minIntervalSeconds": 1,
      "maxIntervalSeconds": 60
    },
    "youtube": null
  }
}
```

- `youtube` is null for inheritance. An override has the same five fields as `defaults`.
- `saveAutomationAction` takes `locationId`, `version`, `intent` and `schemaVersion=2`. For `intent=save`, send the five `defaults.<field>` inputs. Use an empty `commentsPerHour` input for Off. To enable the override, send `youtubeOverride=on` and all five `youtube.<field>` inputs. `intent=reset` restores the recommended defaults and clears the override. Responses have either `error` or `message`. The action checks Location, admin role, first-party host, impersonation and document version.
- Authenticated device heartbeats use `report.automation`. With protocol 2, the server replies with the normalized `automation` document above. The next report acknowledges its version as `configVersion`. Null means the Companion has received no policy yet. Before acknowledgment, newer clients suppress covered network claims.
- Protocol 2 reports `youtube: { comments, background, media, running, recent }`. The first three fields are hold objects or null. `running` is the active bucket or null. A timed hold has `{ reason, retryAt }`, where `retryAt` is Unix milliseconds. Reasons are `hourly_limit`, `minimum_spacing`, `rate_limit`, `busy` and `interrupted`. Untimed reasons are `verification` and `storage`. Ignore expired holds and use the Mac’s online, pause and processing status when rendering them.
- `recent` includes up to 12 items, newest first. Each has `event` and `at` in Unix milliseconds. `completed` and `failed` also include `bucket` and `workload: { rows, requests, operations, durationMs }`. `rate_limit` includes `bucket` and `retryAt`, the end of the Mac’s platform cooldown. `verification` includes `bucket`. `verification_resumed` has no bucket. The heartbeat stores validated numeric values and fixed codes. Events contain no source IDs, URLs, titles, comment text, tokens or tool output.
- Both claim endpoints accept `sourceCommentsReady`, `sourceMetadataReady`, `backgroundAutomationReady` and `videoMediaReady`. PostgreSQL selects the budget from the stored job. The source-details RPC stamps the manual comments bucket for explicit Library comment requests and the background bucket for the existing watch call. Older requests can use their server-issued source-details idempotency key. A browser or claim request cannot select a budget. A deferral returns `"deferred"` with the job ID and saved data left in place.
- `GET` and `POST /api/studio/library/source-details` still return `SourceDetailsState` with `rows`, `waitingForMac` and `automationHold`. `POST` takes `recordId`, `requestId` and optional `mode` of `details` or `comments`. The API retains the origin and active Location checks. The transcription read model adds `automationHold` and `processingBlock` for the source page.

## Upgrade and release

- Keep migration `20261219311000_studio_automation_pacing` intact. Apply `20261219312000_studio_automation_policy` after it. The new migration updates the source enqueue and source/video claim and deferral functions. It performs no settings or job backfill and adds no tables.
- Legacy `{ youtube: null }` inherits the new defaults. An explicit legacy override keeps its comments cap and a fixed interval equal to its previous spacing. It also retains the old shared media cap across background and transcription work. Saving unrelated controls preserves that shared cap. Changing either media cap, removing the override or resetting settings clears it. The settings API exposes the retained value as `youtube.legacySharedMediaPerHour` when applicable.
- Protocol 1 Companions keep receiving `{ version, value: { youtube: { commentsPerHour, mediaPerHour, spacingSeconds } } }`. The projection uses a cap of two when the v2 manual cap is Off. Its shared media cap uses the smaller applicable media allowance. It uses fixed spacing at the effective maximum, with a 30-second floor. Older Companions that do not report pacing keep their existing capabilities. Show an update requirement on both versions.
- Release the server before updating a paired Mac to `studio-companion-113`. The Companion reads the previous private history, retains usage and restrictions, and writes the new format when it next changes state. The upgraded history requires Companion 113 or later. Do not clear the history as part of an app downgrade.
- Test the release only through the canonical workflow. On an authorized Mac, check settings acknowledgment, both admin and member views, the schedules and Devices links, and a held queue with saved rows. Use fixtures to simulate 429 and verification. Use separate authorized sources for any live cap check. Restore the original policy afterward.

Run `bash scripts/test-studio-character-sheet.sh` for disposable PostgreSQL 17 tests of source and video admission, duplicate requests, saved rows, and lease deferral. The TypeScript tests cover fake time, restart, bounded workload, upgrades, heartbeat validation, policy and the settings action. Phase 3 covers desktop, mobile and keyboard behavior in a local fixture. Signed-in tests and Mac acknowledgment remain release checks.

## Automation dashboard

The [integration checks](2026-12-19-automation-dashboard/verification.md) cover the live Settings page and release smoke steps. The [phase 1 handoff](2026-12-19-automation-dashboard/phase-1.md) describes the read-only queue API and the optional completion evidence in Companion 114. Companion 113 remains compatible. The new report field records the interval settings at completion. A later acknowledgment cannot establish those historical settings.
