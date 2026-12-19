# Studio Automation settings

Open **Settings → Automation** from CRM or Studio. The page shows the current Estio Location or Substo Brand. Members can read the settings. Location admins can edit them from their own accounts. **Studio schedules** opens the existing schedule list. Its Automation breadcrumb returns to Settings.

## YouTube limits

| Setting | Recommended | Custom range |
| --- | ---: | ---: |
| Fetch comments | 2 jobs per rolling hour | 1–6 |
| Transcription and Fetch details | 2 jobs per rolling hour | 1–6 |
| Minimum time between jobs | 60 seconds | 30–600 seconds |

Each paired Mac applies the same saved limits independently. The Location document is `location.automation`. A Mac gets its version and values at the next successful heartbeat. **Reset to recommended** restores the shared defaults. Applying a change preserves local history, current restrictions, and the slot used by a running job.

A dedicated **Fetch comments** job uses one slot even when it uses both yt-dlp and Chrome. **Fetch details** and YouTube transcription use the other allowance. This includes the bounded comments read during transcription, captions, and video downloads for slides. Work that uses saved data runs without a network slot. **Discovery**, **Trends**, hosted jobs, and a person's own browsing are outside this policy. A job can make several HTTP requests. YouTube sets its own limits.

## Holds and recovery

The Companion serializes these YouTube operations and saves its history before sending a request. It keeps the history and restrictions in a private local file. The file persists across restarts, re-pairing from the same macOS account, and Location settings changes. The minimum spacing starts when the previous job's last YouTube operation ends.

A local hourly or spacing hold leaves a source fetch queued. If the Mac discovers a hold after receiving a lease, it releases the lease and restores the attempt. The original source job, queue position, and saved rows stay in place. The Mac rechecks eligibility under the current limits before claiming again. Device pause, allowed work, working hours, power, and disk settings still apply.

An HTTP 429 pauses the covered YouTube work on that Mac. The first wait is at least 30 minutes. Repeated limits increase the wait to a maximum automatic backoff of 24 hours. An observed longer `Retry-After` takes precedence. Chrome provides the HTTP header when it is present. The yt-dlp path uses it when the tool prints it. Eligible queued work can run after the wait ends.

A CAPTCHA or automated-access verification request stops the covered work on that Mac until a person resolves it. Complete the check in Chrome on that Mac. Then run this command from the Companion checkout.

```sh
npm run start:studio-companion -- youtube-resume --verified
```

This command clears the verification hold locally. Rate limits and usage history still apply. A transcription stopped by verification can be requested again after this step. A queued Fetch comments or Fetch details resumes when the Mac can take it. Studio keeps previously saved details, comments and transcripts.

## Release smoke

1. Merge through the canonical release workflow. Apply migration `20261219311000_studio_automation_pacing` with the web release.
2. Open **Settings → Automation** as an admin and a member. Confirm the Brand or Location, edit authority, recommended values, and Schedules round trip.
3. Update an authorized paired Mac to `studio-companion-112`. Wait for **Settings applied** after its heartbeat. Older Companions show an update requirement on the Automation page.
4. Save a custom limit of one comments job per hour. Use two different authorized Library sources if a live check is needed. Confirm the second Fetch comments queues and shows the reason and earliest retry. Repeat the request and verify Studio keeps one job.
5. Restore the original policy. Verify a normal import saves a transcript and retains the available comments. Use the local fixtures to simulate HTTP 429 and verification requests.

Run the fixture with `bash scripts/test-studio-character-sheet.sh`. It covers the production source-details claim, deferral, lease renewal boundaries and duplicate-safe saves against disposable PostgreSQL 17.
