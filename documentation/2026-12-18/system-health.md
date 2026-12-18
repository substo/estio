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
