# System Health for Estio and Substo

Open **Estio → Platform → System Health**. Check the sample time before acting. Each page request and alert action checks the Estio host and the current non-impersonating platform administrator. Substo retains its own login. No cross-realm lookup by email grants access. The page has no SQL, shell, restore or deletion controls.

## Operating the checks

The owned deploy runs `scripts/install-cron.sh --postgres-backup-only` through the live release. It installs two additional lines in the managed cron file. Keep the existing backup, age, Mac and drill jobs. Use the canonical keeper for deployment and any schedule change.

| Job | UTC minutes | Limit |
| --- | --- | --- |
| System sample | 02, 07, 12 and every five minutes thereafter | One lock, 85 seconds, five more before kill |
| Studio media | 04, 14 and every ten minutes thereafter | Separate lock and same timeout |

The jobs use the existing protected PM2 and backup runtime. Root owns `/var/lib/estio-system-health` with mode 0700. Reports use private atomic replacements. Restrict changes to the deployment inputs and live symlink. The app reads typed reports and checks owner connection metadata. Only the scheduled job reads system logs or issues probes. The report holds up to 2,016 points, 100 incidents and 80 process events. Closed events expire after seven days. Active incidents keep their start. The page rejects malformed, linked and oversized reports. Refresh for the current UTC age. A gap over ten minutes marks the report stale. Missing coverage cannot establish uptime.

The collector, Mac fallback and optional independent watcher check both sites in parallel. Each retries a failed site once after five seconds. Each attempt has a fresh six-second timeout on the server and twelve seconds on the Mac. The two attempts use the same network location. A successful retry prevents a new site incident. Two failures in one sample raise a site issue even during a deployment. Other checks and delivery limits still apply. The Mac keeps its existing notification delay.

For a confirmed site failure, the incident records the first two results as HTTP codes, timeouts, network errors or invalid responses. No redirect targets, response bodies or exception messages enter the report. Compare these results with the serving release and any slot change. A failure from one location alone cannot establish a full outage.

- Inspect cron and the `estio-health` journal tag after a missing sample. Check the service receipt and manifest under the maintenance lease. Avoid exporting the report directory. Its resume state contains internal identifiers.
- Check disk below 8 GiB. Hold deployment and drills below 5 GiB. Follow [server disk maintenance](server_maintenance.md). Keep the 8 GiB reserve and additional drill headroom. Never open a dump to diagnose the dashboard.
- Compare CPU, one-minute load, available memory, swap, service peaks, event-loop lag and kernel kills. CPU needs consecutive readings on one boot. Two high readings trigger pressure. PM2 replacements near publication with zero restart count suggest a planned restart. Overlapping slots can be starting or draining. A count increase of three in one sample indicates a possible loop. Check the manifest and PM2 before acting. Avoid raising the heap without identifying the retained work.
- Check Estio health and the Substo HTML root separately. Substo rejects Estio health and version endpoints by design. Both sites share a web process. Request error markers distinguish their hosts. A marker counts a framework error, not necessarily a customer-visible failure. Process counts can include multiple lines for one failure. The collector reads at most 128 KiB per stream for each of five processes. The first sample skips historical lines. Rotation, gaps and missing logs reduce coverage. Never copy raw lines into incident evidence.
- Check PostgreSQL client pressure at 80%, active runtime statements over five seconds and lock waits. Database counters cover all roles. Active details and fingerprints cover the app login. The runtime receipt must match. Independent read-only psql sessions have 1.5-second statement and 300 ms lock timeouts. No database grant changes are required.
- The extension call disables text at source. Up to 256 cumulative high-work entries form a baseline. The page shows up to five interval fingerprints with mean time at least 250 ms or three or more calls with 1,024 blocks read or 10,000 rows. A restart, counter reset, entry replacement or stale baseline starts a new comparison. Missing privileges leave this panel unavailable. Low-volume outliers may fall outside the sample. Correlate repeat reads with workload and query plans before suggesting caching.
- Each media batch takes up to 12 references in UUID order. A private cursor resumes the next batch. A completed pass rolls over and checks new rows on the next pass. Changes during a pass can affect counts. Errors and missing objects remain distinct. The latest complete pass remains visible during the next pass. Review gaps longer than 25 minutes and passes over three days.
- Each store gets at most 12 metadata reads and two whole-object samples per batch, one per realm. Samples require a known SHA-256 and a size from 1 byte to 256 KiB. File sizes describe the checked references. This excludes unreferenced objects, Cloudflare Images and messaging attachments. A source checksum cannot prove recoverability from another store. No copy, deletion, retention lock or bulk download runs here.
- To monitor an existing independent R2 replica, verify cost headroom and read-only access first. Use a separate account with matching keys. Configure `HEALTH_COPY_ACCOUNT_ID`, `HEALTH_COPY_BUCKET`, `HEALTH_COPY_ACCESS_KEY` and `HEALTH_COPY_SECRET` privately. Same-account replicas fail closed. An absent replica stays unverified.

## Owner alerts

The Estio platform inbox and [Mac fallback](platform-recovery.md) remain available. Neither guarantees delivery during a database outage. The Mac needs a signed-in, awake session. Check incident history after any delivery gap.

### Google

1. Confirm the sole Estio platform administrator's Google integration under **Settings → Integrations → Google**. Connecting Google also starts the existing Gmail sync. Use the administrator's own mailbox. A different Google account fails the Gmail profile check.
2. Select **Enable Gmail alerts** under System Health only after owner approval. This binds the internal user and mailbox. A role, account or mailbox change blocks delivery. No browser field can supply a recipient or message. **Disable** stops future local submissions.
3. Select **Send me a test** only with approval. The next sample checks the request. Incident changes take priority. Test requests expire in ten minutes. Review the acceptance timestamp and confirm actual inbox receipt. An accepted API request does not guarantee delivery.
4. The monitor resolves the encrypted user grant only on a send. It refreshes access with the existing Google OAuth client. It compares Gmail's profile to the administrator address and submits a fixed template with validated health measurements. No refresh token goes into health state. A missing grant, KMS access or database blocks this path.
5. The Gmail state machine compares the sorted open checks with the last accepted set. It limits attempts to four per rolling hour, ten minutes apart. Tests have a one-hour cooldown. Incident retries back off up to one hour. Recovered conditions supersede unsent changes. An ambiguous timeout can still duplicate a submission. Review delivery evidence before intervention.

### Incident summaries and optional T3 thread

Local Gmail alerts give the affected checks, time first observed, both website probes, suggested checks and current readings. Recovery messages show the time and observed duration for cleared conditions still in history. A manual email test includes a current sample. It does not create an incident. The independent watcher has a smaller signal and retains the basic email format.

T3 is optional. It investigates new incidents in one dedicated Estio project thread. Gmail delivery does not wait for T3. The Mac must be awake and signed in, with T3 running. This feature cannot detect total host loss by itself.

1. Get owner approval for the existing subscription, one dedicated thread and the Mac installation. Verify the signed-in Codex subscription. Never configure a paid fallback.
2. Use one T3 thread assigned to the Estio project root with approval required. Keep this thread exclusively for System Health. Do not use a task checkout that will retire. Do not place business data or credentials in the thread.
3. Have the keeper install the reviewed Mac watcher from the integrated release with `bash scripts/postgres/install-mac-monitor.sh`. Keep the existing private backup configuration. Verify that normal backup checks continue.
4. On the owner Mac, check the thread with `~/.t3/bin/t3 thread show <id> --json --messages 0`. Verify the thread ID, Codex model, approval mode and idle status. Save only `threadId`, `model` and `since` as JSON in `~/.config/estio/backup-monitor/health-thread.json`. Use the current Unix time in milliseconds for `since`. Set file mode 0600 in the owner-only directory. This file opts in. Beside it, save a private `health-project.json` with the same `threadId`, the verified Estio `projectId` and an activation time in `since`. The later time applies to new investigations. The watcher requires both files. No thread ID or model goes to production.
5. The existing Mac check requests summaries in its private backup heartbeat. The server attaches a bounded projection of the latest health report to the next receipt. No new bucket, public route or API token is needed. A missing, stale or oversized report leaves the ordinary receipt intact. Allow two ten-minute cycles for setup.
6. Verify delivery on a real transition. Do not simulate a production failure. Check the T3 reply and the local `health-delivery.json` reservation. CLI acceptance does not prove model completion. For an uncertain attempt, review the thread before intervening. Do not replay an ambiguous submission.

### Read-only diagnosis

For a new incident the watcher sends validated measurements, incident times, recent process activity and release evidence. When available, it includes the first abnormal reading. A new process can appear before the deployment publishes its manifest. The watcher records a link mismatch and whether the lease heartbeat matches the previous revision. A match is one clue. It cannot certify success or cancel a heap or outage alert. No lease token, raw log, SQL, customer data or storage credential enters the prompt.

The parent coordinates only. It delegates new failures, material changes and regressions after verified fixes to one separate read-only research thread per group. This includes new failures first seen after recovery. In a mixed group, it assigns only the checks that need research. The child checks tracked Estio source at the reported revision. The parent relays the findings, child link and model. A recovery alone receives a status update without a new investigation. It must report impact, evidence, cause and confidence, mitigation, a durable fix, verification and rollback. When evidence is insufficient, it identifies the missing measurement. Neither parent nor child has authorization to change files, connect to production, access logs, deploy, contact others or make repairs. Approval mode and prompt instructions do not provide a complete sandbox.

### Reuse earlier research

The Mac reserves each check before it sends the assignment. It keeps up to 48 entries for up to 30 days in the private delivery file. The index starts with new assignments. It does not import historical conversations. The project, thread and activation must match. A release change or web slot colour alone does not require more research. The watcher compares the available evidence, including service, process phase, workload, failure class and backup issue codes where applicable. Unattributed process errors in separate incidents stay separate. A match suggests similar symptoms. It cannot establish the cause.

For a match, the parent links the confirmed child report in T3 and flags recommendations still pending at the last report. Check whether the fix shipped. A changed failure can require a review of the new evidence only. A recurrence after explicit fix verification requires a regression review. An active assignment keeps its place. Check T3 manually if delivery or completion is uncertain. Only an explicit deferral before dispatch releases the reservation for automatic retry.

The owner page shows **Previous research linked** when a repeat update contains the expected links and matching completion marker. Child links stay on the Mac and in T3. The Mac discards reply text after validation. Gmail and in-app notifications continue independently. The parent can use a subscription turn for an update even when no child starts.

### Escalation, history and delivery evidence

The first confirmed heap failure during a high heap warning or the first dual CRM ownership signal escalates an existing incident. At 30 and 120 minutes the parent can remind the owner about an open incident. Duration alone never requests another child. Each transition remains subject to cooldown, rate limits and recent evidence. The watcher preserves an ambiguous submission instead of retrying it. A stale or sleeping Mac can miss short incidents.

Incidents distinguish unresolved checks, recovered service, repeated checks and verified fixes. Seven-day history links repeats by check category. This is evidence of a similar symptom only. Heap incidents retain a bounded summary of the affected process, peak, GC and highest concurrent workload category. CRM incidents retain both worker states at onset. A verified fix needs the [targeted release procedure](release-workflow.md#worker-handoff-and-release-acceptance). Recovery alone cannot verify a repair.

The matching sole owner can open **Owner alerts → T3 investigations**. Check the latest Mac timestamp, T3 acceptance, observed running state, confirmed reply and latest research report separately. The Mac inspects the bound run with zero messages. Only after a matching completion does it inspect one final assistant reply locally. Research confirmation requires the matching run, sample marker and exactly one new T3 research child link. This confirms the orchestrator's report, not the accuracy of its diagnosis. A quick run may finish between polls. A later wake, missing marker or changed run can leave the result unconfirmed. Check the dedicated thread before any intervention.

The existing Mac receipt transports only status codes and timestamps for this feature. The server validates these independently, stores them privately and treats the check as stale after 30 minutes. No message content, thread identifier or run identifier goes to the server. Missing backup storage, a stopped server or a sleeping Mac can interrupt reporting. The Mac is not an always-on independent watcher.

### AI subscriptions

The enrolled Mac checks the two native subscription logins every ten minutes. Estio reads Codex through `account/rateLimits/read`. It uses Claude Code's restricted `get_usage` control request with behavior analysis disabled. The checks send no model prompt. They require the provider CLIs and existing ChatGPT and claude.ai logins. They need no quota helper, API key or additional service. A missing CLI, incompatible response or timeout leaves that provider unknown. Each provider has two commands with a twenty-second deadline each. The two providers run concurrently.

The private Mac heartbeat carries only the sample time and remaining percentages for these checks. The server validates this optional field separately. It keeps the latest valid sample in a private `allowance.json` file. No account names, email addresses, transcripts, CLI output or credentials enter that file. A bad sample cannot invalidate a backup check. No tenant API or database table receives these readings.

Open **System Health → AI subscriptions** with the matching sole Estio platform administrator account. The page checks the saved owner identity even when Gmail alerts are off. It shows the last sample, including reported model limits, and the preferred models at that time. A missing daily limit is unknown. A five-hour window is a session. The page hides percentages after thirty minutes. If readings stop, check the signed-in Mac, both login methods, the two binding files and the normal backup check-in. Allow two ten-minute cycles after installation. Keep raw login output private.

Incident routing uses the same local sample. It never uses the server cache. The watcher rejects expired windows and samples older than three minutes. The tightest reported session, daily, weekly or applicable model limit determines rank. Each provider needs a shared reading. Every applicable limit must exceed the 3% reserve. Only the aggregate remaining percentage and approved targets enter the investigation prompt.

| Difficulty | Codex High | Claude High |
| --- | --- | --- |
| Standard incident | GPT-6.2 Sol | Sonnet 5.5 |
| Complex incident | GPT-6.3 Astra | Opus 5.5 |

Complex cases include suspected memory exhaustion, crash loops, unexplained restarts, outages affecting both probes, storage emergencies and prolonged incidents. The existing Codex parent checks T3 child eligibility and high effort support at dispatch. It uses the eligible model with the largest remaining allowance. With no eligible subscription the Mac defers the assignment without advancing delivery. If no target can start, the parent reports the blockage. The watcher may retry a confirmed pre-dispatch deferral while the event remains eligible. The parent never takes over research. Never configure a paid fallback. If the parent itself cannot run, use Gmail and review T3 delivery status. Do not retry an uncertain submission.

Healthy checks and email tests do not start turns. The Mac forwards changes in the set of open checks, including recoveries. It can summarize short incidents that closed within the last hour. It skips samples older than twenty minutes. It combines changes while busy or rate limited. It permits four attempts per rolling hour, at least ten minutes apart. It checks thread settings and pending requests before sending. Keep the thread dedicated because its state could change between the check and submission. Only the enrolled parent receives incident messages. The parent starts the research child through T3.

You can settle the dedicated thread to hide it from the sidebar. T3 reopens the same thread when the Mac sends the next eligible incident or recovery. Quiet checks leave it settled. A snoozed, archived or busy thread stays blocked. Pending questions also block delivery. If an email has no investigation, check the thread state and project binding. A successful backup check alone does not confirm T3 delivery.

To stop T3 delivery, move the local binding file out of the monitor directory. Preserve the delivery record. The next Mac check stops requesting summaries and collecting subscription readings. A previous request expires in thirty minutes. Keep Gmail and the backup watcher running. For a full rollback, use the normal guarded release procedure and reinstall the previous reviewed Mac watcher.

### Independent watcher

A second always-on machine must survive loss of the server and database. Do not copy production credentials or activate a new service without authorization. Use a separate approved Google grant for the same owner mailbox with profile and send access. Use an existing private, dedicated heartbeat bucket with separate credentials. Never give the watcher production media, database or backup access.

- Set `HEALTH_R2_ACCOUNT`, `HEALTH_R2_BUCKET`, `HEALTH_R2_ACCESS` and `HEALTH_R2_SECRET` privately for the two participants. Restrict access to the heartbeat channel. The server writes `host.json` with UTC time and fixed issue codes. The watcher writes `watcher.json` with delivery metadata.
- Place the independent grant in `~/.config/estio/health-watcher/google.json` with fields `owner`, `clientId`, `clientSecret` and `refreshToken`. Use a 0700 directory and 0600 file owned by the watcher. Keep the state directory on persistent local storage.
- On the approved external Linux host, schedule `node --import tsx scripts/health/watch.ts` from the reviewed checkout every five minutes under a single exclusive lock and a 60-second timeout. Set `HEALTH_WATCHER=approved` on both hosts only for the coordinated change. This selects the independent sender and disables local Gmail submissions. The watcher probes both public sites directly. A missing, invalid or 15-minute-old signal triggers an incident even if PostgreSQL and the primary host are unavailable.
- Use `--test` only with separate test approval. Verify acceptance and human receipt. Rehearse a missed heartbeat and recovery with a test channel before relying on coverage. A stale watcher receipt leaves coverage unconfirmed. Stop the independent job before returning to the local sender.

### Optional linked phones

Pair the device in the correct Estio workspace. Check **SMS devices** or **WhatsApp settings** there. Device counts alone never enroll a recipient. Neither a Substo user nor a second Estio administrator can inherit the enrollment. Verify the destination privately, confirm no additional SMS cost and obtain explicit consent for the workspace and reminder. SMS creates an ordinary outbound message in the approved owner conversation. Its members can see the generic reminder. No incident details go there.

Use the protected operator file `/root/.config/estio/health-phone.json` with mode 0600. The strict enrollment in `scripts/health/phone.ts` requires `approved`, the identity digest from the approved owner's local settings, `location` and the owner's matching E.164 `phone`. Configure only the intended routes. SMS requires `sms.device`, `sms.conversation` and confirmed `sms.noAdditionalCost`. WhatsApp requires the exact linked `whatsapp.session`. Activate with `HEALTH_PHONE=approved` through reviewed release configuration. Leave it unset otherwise.

The job checks owner identity, workspace admin membership and a linked device. It uses the SMS outbox sweeper or WhatsApp Web Bridge. Each channel sends only an incident or recovery reminder, at least 30 minutes apart. A pending attempt blocks automatic resubmission. Verify the relay acknowledgement or bridge outcome privately before resolving any uncertain attempt under maintenance control. Queued and submitted states do not prove receipt. Never replay a delivery on a recovery host.

## Independent recovery rehearsal

Use [platform recovery](platform-recovery.md), [unified recovery](unified-database-recovery.md) and [erasure recovery](knowledge-erasure-recovery.md). Keep production and the replacement isolated. Never use a stale Supabase copy.

1. Use the Mac watcher's encrypted R2 retrieval and matching digest-named JSON receipt. Compare the receipt against trusted backup evidence independently. Preserve a second owner-controlled key copy away from the server. Never place the private identity on the production server.
2. Prepare a private, encrypted scratch directory with mode 0700. Keep 25 GiB plus 4 GiB headroom. Size the actual restore separately. Use an unprivileged user on an isolated machine with Python 3.11+, age, PostgreSQL 17 tools, required extensions and reviewed application dependencies. Deny external egress except the authenticated original primary check. Do not install application services, consumers, cron, Clerk callbacks or mail delivery.
3. Run `python3 scripts/health/rehearse.py RECEIPT IDENTITY SCRATCH`. Only paths go in the command. The tool verifies the downloaded size and SHA-256, decrypts, checks each permitted regular file and fully decodes the dump. It caps ciphertext and the decrypted tar at 1 GiB each. It checks distinct Clerk credentials and runtime configuration presence offline. This cannot prove sign-in or key access.
4. For a trusted inactive installation, set a private `PGSERVICEFILE` with an operator-verified service for the original primary. Append its service name to the command. The target is always a new local socket-only cluster. The drill checks both schemas, migration history, realm membership, archived function grants and the current primary before and after the checks. It starts no app or worker. It stops the cluster and leaves protected scratch evidence. Review and dispose of private scratch under recovery policy.
5. The tool rejects active erasure configuration. Missing primary evidence blocks the inactive restore. Never substitute a clone. Use authenticated journal replay under the separate freeze procedure after activation. Do not enable the journal as part of this test.
6. Record UTC time, elapsed milliseconds and the snapshot age at rehearsal start. The age bounds the snapshot interval under test. Actual data loss requires reconciling later writes. Measure retrieval, provisioning, configuration, sign-in, KMS key use, media bytes, job isolation, DNS and service restoration separately. Target a 12-hour nominal backup interval and a four-hour rehearsal. Never treat a successful staging restore as permission to serve traffic.
7. For a real approved rehearsal only, have the keeper validate the sanitized JSON and atomically install it under the maintenance lease as `rehearsal.json` in the protected health directory. The page displays it only for the current encrypted digest. Do not import fixture reports. If a rehearsal fails, retain private evidence and keep the replacement offline.

## Rollback and acceptance

Disable optional sending first. Preserve private state and any uncertain delivery records. Revert the change through a new canonical release and its guarded cron installer. Keep backup schedules and retention in place. No schema reversal is required. After a successful release verify the current manifest, both public site probes, authenticated Estio page, Substo denial, active and draining slots, and two consecutive samples. Confirm media progress after the next batch. Never exercise external sending merely to smoke-test a release.

## Web and CRM worker memory

The serving web heap graph follows the published slot. The service details show both web slots, CRM workers and other monitored processes. A drain marker identifies the previous slot after publication. An unconfirmed switch has unknown status. Each process can still raise a heap or restart alert. A missing or stale CRM acknowledgment raises a separate alert. During the first handoff, the previous web process must remain online until its embedded consumers retire.

The process sampler reports an interval peak, the PID for that peak, its V8 heap limit, the most recent PID and aggregate garbage collection time. It groups web work into page, API and cron requests. The five CRM categories cover contact classification, property imports, WhatsApp contact resolution, WhatsApp outbound messages and SMS. Each workload peak measures the whole process while that category ran. Concurrent categories can share the same memory. Do not add these peaks or assign a crash to one request from these samples.

Compare the peak PID with the last PID, PM2 counter change and exit code, kernel kill delta, workload counts and both probes. A PM2 exit code can describe a wrapper. A periodic sample can miss the final allocation. An unmatched fatal signature has no exact exit attribution. Use an isolated synthetic replay to investigate a repeating workload. Never capture message contents, request paths, job payloads or heap dumps in the health report.

See [worker handoff and validation](2026-12-18/web-memory-drain.md).

The service panel also counts blocked repeat Server Action forwards, capacity refusals and header timeouts. Review [heap evidence and forwarding checks](2026-12-19/web-worker-heap.md) when these counts rise.
