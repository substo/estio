# System Health acceptance, 18 December 2026 UTC

## Release input and read-only observations

The task checkout started at `a10645ee`. The freshly fetched canonical release contained `fcd3ae12` and `7d26e605`. T3 and Git agreed on the checkout and branch. The release keeper completed a separate comments deployment before this inspection. The guarded manifest then showed green serving `a10645ee` and blue draining. These checks predate the System Health release.

- At 13:46 the maintenance lease inspection found 9.1 GiB available. The PostgreSQL 17.12 runtime login could execute version 1.11 statement statistics in the extensions schema. All 434 visible entries for that role had fingerprints and reset times. The role lacked general statistics-reader membership. No grant changes or raw statement reads were needed.
- The 13:40 backup report listed four archives and no outstanding checks. R2 read-back passed at 13:13:04. The 13:13:49 staging drill counted 301 tables, 296 migrations and 1,595 media references. The Mac check-in was 13:35:32. The journal was inactive.
- Retained aggregate diagnostics on both web slots showed heap pressure. One blue sequence reached 1,802 MiB after 602 seconds. A later blue sample showed 450 MiB after 1,861 seconds. Green also had high historical samples. The evidence cannot identify a request, job or leak. No dump was opened. No runtime heap size changed.
- At 13:52 the requested administrator matched the only Estio platform administrator. Google sync was disabled and the encrypted refresh grant was absent. Its two Estio memberships had no online enabled SMS relay or ready WhatsApp Web Bridge. No phone number, mailbox, credential or private object identifier is recorded here.
- The independent site probes returned success for Estio health and the Substo HTML root. No Substo health API was required.

## Local results

Run from the task checkout with the canonical dependency link. Only disposable synthetic data entered the tests.

```bash
node_modules/.bin/tsx --test scripts/health/health.test.ts scripts/postgres/handover.test.ts lib/platform-backups/policy.test.ts lib/auth/{host-routing-policy,tenant-context}.test.ts scripts/backup-unified-database.test.mjs scripts/postgres/backup.test.mjs
PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH" python3 -B scripts/health/test_rehearse.py
node_modules/.bin/tsx scripts/health/heap-test.ts
python3 scripts/local-heavy-work.py status
NODE_OPTIONS=--max-old-space-size=6144 npm run typecheck
```

- 48 focused tests passed. They include direct server action denial, host and realm denial, regular and impersonated sessions, missing and corrupt data, retention, disk thresholds, log truncation, releases, extension denial and resets, object mismatches, independent outage alerts, mocked Gmail acceptance and phone authorization. Gmail, SMS and WhatsApp remained unsent.
- The 2,016-point synthetic report occupied 414,952 bytes. Five local reads with validation averaged 23 ms in the final suite. Two PostgreSQL samples and one media reference query took 58 ms on the socket-only fixture. These measurements exclude real network and deployment costs.
- The isolated heap test detected a real V8 allocation failure with a 31 MiB peak sample in a constrained subprocess. This tests diagnosis only. It does not reproduce the original workload.
- The synthetic age-encrypted archive passed receipt, checksum and decode verification in 30 ms. The two-cluster drill completed in 1.752 seconds. It restored both schemas, probed grants, verified against a separate synthetic primary and stopped the target. An unavailable primary, corrupt copy, active journal setting, insufficient reserve and shared Clerk keys failed their respective gates. The time excludes provisioning and off-host retrieval. No production recovery key was used.
- T3 browser checks used server-rendered Form components with synthetic reports and Form styles in a private blank tab. At 1440 × 900 and 375 × 812, populated, missing and stale/error states fit before and after disclosure expansion. Enter opened the trends disclosure. Space closed it. Tab and Shift+Tab moved focus between summaries. The authenticated application shell needs the release smoke test.
- Bash syntax checks and Git whitespace checks passed. The full gated compiler reported 236 diagnostics elsewhere, including unresolved `jwt` references in the SSO route. No changed file appeared in the last compiler report. An earlier ungated focused compilation followed the instrumentation dependency tree and exhausted its compiler heap. That failure was local and unrelated to the web process.

## Outstanding live acceptance

Have the keeper check both domains, release identity, signed-in navigation, anonymous and Substo denial, collector freshness, two timed samples, statement deltas, media progress and bounded collection duration. Preserve unrelated active releases. Do not send test messages or run real restores during acceptance.

Owner-controlled off-host key recovery, an independent always-on watcher, real Google authorization, phone authorization, separately recoverable media, actual sign-in, KMS access and full replacement recovery remain unverified. Follow [System Health operations](../system-health.md).

## Release and owner follow-up

The keeper deployed f5a26297. Both public sites responded. Signed-in Estio navigation worked and anonymous and Substo access failed as required. The 14:27 and 14:32 UTC samples passed. The 14:34 media pass checked 12 Substo objects. The 14:37 UTC sample took 974 ms with no open incidents. Gmail accepted the owner's test at 14:37 UTC. The owner confirmed inbox receipt. This supersedes the pending Google and smoke checks above. It does not certify external outage coverage or recovery.

## Incident summaries, local candidate

The follow-up enriches owner Gmail and optionally forwards a short, validated snapshot to one dedicated T3 thread. The owner approved both improvements. No new email or live T3 incident occurred during these checks.

- The focused suite passed 57 tests, including nine new cases in `scripts/health/brief.test.ts`. The mocks cover owner Gmail, incident duration, readings, trend gaps, private heartbeat compatibility, T3 status gates, prompt input filtering, rate limits, a lost response and short incidents.
- The synthetic Substo failure snapshot with a prior sample occupied 572 bytes. Building and size-checking 1,000 packets averaged 0.044 ms each on the Mac. This excludes network time, model work and loading the report. The optional packet must fit the existing 4 KiB total receipt limit.
- The bundled Mac monitor passed the Node syntax check. The installed T3 CLI returned thread status with zero messages under the limited environment. The owner approved one dedicated scratch thread. Its private Mac binding matched the idle Codex thread under approval-required mode. This check started no model turn. Installation of the updated watcher and live delivery remain release checks.
- The gated TypeScript check passed for the collector, both backup monitors, the brief tests and their dependencies. Git whitespace checks passed.

## Future incident investigations

The earlier prompt prohibited tools and asked for a short summary. The existing thread moved into the Estio project. The original thread and four completed runs remained intact. The approved project binding passed a read-only readiness check. Its activation time prevents historical replay. No diagnostic task ran on a past incident.

- The deployed workflow starts the target and replaces Studio before switching the live link. It publishes the new manifest after the soak. Sampling during that interval can produce a restart and an unknown release together. This observation does not establish a specific crash cause. Alerts remain enabled.
- T3 reported all four requested child models with high effort support. The local QuotaCell adapter returned the Codex weekly window and Claude session and weekly windows. No calendar-day window appeared. No credential, provider account or CLI output was persisted by the adapter.
- The focused suite passed 66 tests. The nine investigation tests cover quota validation, both model tiers, project mismatch, interrupted deployment evidence, concurrent heap failure, first-bad readings, earlier enrollment, recovery and an unavailable provider probe. The gated TypeScript check on the affected jobs and tests passed. The bundled monitor passed Node syntax validation.
- The first real incident after activation must verify model selection, source inspection and delivery. Keep production tests passive. Do not send test messages or replay earlier incidents.

## Native subscription checks for System Health

- The earlier adapter required a separate quota application. The replacement uses the two provider CLIs directly. The signed-in Mac returned a Codex weekly window and Claude session and weekly windows. Neither provider returned a calendar-day window. These checks started no model turn.
- The standalone bundled reader ran with a minimal environment. It completed in 1.85 seconds and produced a 77-byte sample. This single measurement excludes heartbeat transfer and archive verification. An earlier check under build load returned no Codex reading. Each command now has a twenty-second timeout. The watcher bundle passed Node syntax validation and contained no quota helper reference.
- The focused suite passed 75 tests. Cases covered login methods, status-only requests, provider failures, missing windows, model limits, invalid and stale samples, privacy, the 1 KiB Mac heartbeat budget, backup isolation and both model tiers.
- Synthetic server rendering passed for a valid sample, absent owner, missing first reading, stale sample, unavailable providers and unmatched identity. The private project and thread files matched. No historic incident, email, model job or failure simulation ran as a live test.
- Six simulated page requests checked access to the subscription file. Only the matching sole owner reached the read. The focused TypeScript check passed for the page, monitors, collector and investigation tests. The wider check included other health jobs and their dependencies. All 20 diagnostics matched existing file positions and error codes in the previous repository check. No changed file had a diagnostic.

## Settled incident thread on the Mac

The private receipt retained the Substo failure at 19:17 UTC and recovery at 19:22 UTC. The release changed at 19:20 UTC. The home check stored only a boolean. Deployment overlap cannot establish the cause or the duration of user impact.

The dedicated thread was settled at 17:40 UTC. The old readiness check rejected that state. All other checks passed. The owner requested automatic reopening for future incidents. We advanced only the private project activation time to 19:48:17 UTC before reopening the thread. The delivery record and original thread binding stayed unchanged. The last run still started at 16:52 UTC.

- The installed T3 CLI sends a turn to the existing thread. The local T3 runtime clears settlement on turn dispatch. The Mac watcher now accepts a settled thread only with a matching project root binding. No extra message or separate reopen command is needed.
- All 36 tests in `scripts/health/*.test.ts` passed. Synthetic checks covered settlement, quiet samples, a missed short incident, duplicate reports, a repeat incident, recovery and blocked states. The gated TypeScript check covered the Mac monitor and investigation tests. The bundled watcher passed the Node syntax check.
- Verify installation from the canonical checkout. Preserve the private bindings, activation time and delivery record. Confirm the next natural alert after settlement starts a run in the same thread. No live alert, replay or model call was used for this test.

## Confirmation before website alerts

The server collector, Mac backup monitor and optional independent watcher now share the same website checks. A failed request starts one retry after five seconds. The collector records both failure reasons at incident onset and retains any available slot change evidence. A successful retry leaves unrelated issues intact. Neither deployment status nor a successful check of the other site suppresses a confirmed failure.

- All 41 System Health tests and three PostgreSQL handover tests passed. The new synthetic cases cover normal checks, transient failures, simultaneous outages, HTTP errors, timeouts, redirects, invalid and oversized responses, recovery and the private T3 projection. No live alert, failure or model turn was used.
- Two simulated sites returned immediate HTTP 503 responses. Four calls with real timers completed in 5,012 ms. The two sites retried in parallel. With both attempts timing out, the request and retry budgets total 17 seconds on the server and 29 seconds on the Mac. Healthy sites make one request each.
- The gated TypeScript check passed for the collector, both watchers and probe tests. The Mac bundle passed Node syntax validation. Git whitespace checks passed.
- Release verification requires the guarded canonical deployment, normal website checks, a scheduled sample and a Mac watcher installation with the existing private state. Confirm live failure evidence on the next natural incident. To roll back, revert this change through the canonical release and reinstall the previous Mac watcher. No data migration or schedule change is needed.
