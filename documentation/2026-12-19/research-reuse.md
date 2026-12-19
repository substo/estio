# Incident research reuse · 19 December 2026

This extends [incident handoff](incident-handoff.md). The Mac applies the [reuse rules](../system-health.md#reuse-earlier-research) before it requests subscription capacity for a child. It retains up to 48 check records for 30 days. The server still has seven days of incident history. The parent can send four updates per rolling hour, at least ten minutes apart. No backfill or change to owner mail delivery.

## Checks before handoff

- 136 Node tests and 33 Python tests passed. The focused suites covered health, site routing, worker readiness, release guards, leases and deployment contracts.
- The 13 research tests include pending work, ambiguous submission, explicit deferral, mixed checks, changed workload, regression after verification, scoped retention and mismatched or invalid reports. Repeats link prior research after recovery and restart. Duration reminders do not request a child.
- The gated focused TypeScript check returned 20 diagnostics in imported code. The comparison against the canonical checkout at 8fb069ec found the same locations and error codes. No new diagnostic appeared.
- Shell syntax, extracted remote cutover, CRM entrypoint, bundled Mac monitor and Git whitespace checks passed. Reading and validating a 415,340-byte seven-day fixture took 12 ms on average.
- A synthetic Chrome check passed at 390 × 820 and 1280 × 820. It covered the owner reuse status, link privacy, empty and uncertain states, Enter, Space, Tab and horizontal overflow.

## Release and verification

Deploy the integrated web revision through the clean guarded migrate-only workflow. Leave ESTIO_TESTED_INCIDENT unset. Install the matching watcher. Preserve the private bindings, activation and delivery state. Verify Estio health and version, Substo home, signed-in System Health and the normal Mac and server receipts. Follow [release acceptance](../release-workflow.md#worker-handoff-and-release-acceptance) for one active CRM worker and two healthy post-drain samples after lease release.

Do not simulate an outage, send a test, replay an incident or trigger a research run. Verify the child report on the next natural qualifying event. On a matching recurrence check the link and absence of another child in T3. The page can confirm a linked report. It cannot verify the diagnosis or prove that no additional child ran.

If rollback is necessary, preserve the private state. Have the keeper roll back the web release and matching watcher together. Review unresolved assignments before resuming the older watcher. It cannot enforce this reuse policy. Never clear a reservation to force redelivery.
