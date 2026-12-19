# Deployment verification and T3 incident handoff

The implementation follows release base `8fb069ec`. The [release procedure](../release-workflow.md#worker-handoff-and-release-acceptance) and [incident workflow](../system-health.md#read-only-diagnosis) describe adoption, operator actions and rollback.

## Findings and checks

The original synthetic checks produced the same incident packet for a paused worker and two active workers. A heap warning followed by a fatal signal generated one assignment. A new candidate before publication could count as an unexplained restart.

The revised checks distinguish both worker states at incident onset, including after recovery. They test a valid lease, wrong token, expired heartbeat, timed role changes, an unexpected restart, guarded slot mismatch, drain timeout, memory pressure and matching PM2 acknowledgment. A missed or unhealthy sample cannot satisfy the release check. A regression reference alone cannot verify a repair.

The T3 tests inspect the initial assignment and use synthetic replies. They verify mandatory child research, subscription ranking, no parent research on capacity failure, cooldowns, worsening and prolonged incidents, a pre-dispatch deferral and no replay after uncertain submission. A matching report requires the bound run, a T3 link and its exact sample marker. The Mac only retains the delivery evidence. The server receives a validated stage and timestamps. The bounded receipt test includes all seven service roles.

## Results before handoff

- 123 Node tests and 33 Python tests passed with no skips in the focused suites. The suites covered health, site routing, worker readiness, deployment guards, lease handling, candidate checks and fingerprints.
- The seven-day fixture used 415,340 bytes. Reading and validating it took 9 ms on average over five iterations.
- The gated TypeScript comparison found 20 errors in imported code on both the canonical and task revisions. No new location or code appeared.
- The deployment shell, extracted remote cutover, CRM entrypoint, watcher installer and bundled Mac script passed syntax checks. The Git whitespace check passed.
- A local synthetic React render in headless Chrome passed at 390 × 820 and 1280 × 820. It covered a recurring incident, deployment progress, report confirmation, empty data and uncertain delivery. Enter and Space toggled native disclosures. Tab moved focus onward. Both widths fit without horizontal overflow.

The tests used no live incident dispatch, alert, paid model call or job replay. The real release, signed-in page, ordinary Mac check-in and two post-drain samples require keeper verification. The first natural qualifying incident must confirm actual delegation and final report delivery. A quiet deployment cannot demonstrate that outcome.
