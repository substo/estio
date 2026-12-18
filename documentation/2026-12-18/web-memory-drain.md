# Web slot and CRM worker handoff

The implementation starts from local release commit `e4b42ed5`. The incident packet identified green as `1a8971b0`. It did not establish the previous blue revision, the triggering allocation or a memory leak.

## Deployment

- Use the existing guarded release workflow. The candidate must have at least 768 MiB of available host memory before web startup and 384 MiB before CRM startup. Both checks also require at least 10% of host RAM. These are initial admission thresholds. Compare them with measured startup peaks before adjusting them. No heap limit changes.
- In production, web and cron requests only enqueue work. The dedicated CRM process uses the built Next instrumentation bundle. Each slot can have one CRM process. Property imports, contact classification and WhatsApp contact resolution each run one job at a time. SMS and WhatsApp dispatch each allow up to two concurrent jobs.
- The candidate connects all five consumers to Redis with automatic consumption disabled. The release checks a fresh acknowledgment with the PM2 PID. Moving the live link pauses the previous consumers locally. A pause acknowledgment waits for in-flight work. The pre-publication check allows up to 120 polls for the previous worker. Jobs can queue during the switch.
- Only a matching physical directory, manifest slot and build ID permit consumption. A database claim hold also prevents activation. The guarded release confirms both pauses before publication. It checks activation after publication and removes the paused predecessor. The pre-publication rollback restores the old link and traffic. The previous worker resumes when its identity matches again.
- The first rollout starts from a build with embedded consumers. It retains the full configured grace, normally 900 seconds. The candidate stays paused until the guarded drain retires the earlier web process. The drain checks aggregate Redis active counts for all five queues and waits for quiet sockets. The old build cannot acknowledge a local pause. A new job can still arrive between its last check and shutdown. Choose a quiet first rollout and verify queue progress after handoff.
- Later rollouts allow retirement after 30 seconds with at least 10 seconds of quiet connections at the default settings. A shorter configured grace reduces both times. Active connections defer removal. The drain rechecks both locks, the deployment token, manifest, build, live link, Caddy ports and sockets before deletion. A new release cannot reuse a busy slot.

## Verification and rollback

1. Update the existing Mac health monitor with the reviewed release so it recognizes both CRM roles and the CRM issue code. Keep the current delivery configuration.
2. Check both site probes and the published version. Check the CRM process for the published slot. Expect a paused candidate during staging and one active consumer group after handoff.
3. On the first release, allow the full previous grace and the deployment lease to finish. Investigate a handoff that remains paused. Check the release identity, old web process, open connections, aggregate active counts, Redis readiness and worker acknowledgment. Preserve the hold and lock files.
4. Review two five-minute samples after retirement. Check the serving slot, both probes, available RAM, GC time, queue progress, unexpected restarts and heap failures. Compare similar workloads over multiple releases. Successful recovery alone cannot establish the cause.
5. Before publication, use the existing automatic rollback. After publication, use a corrective canonical release. Retain the queue ownership protocol when reverting application changes. A return to embedded workers requires a coordinated handoff to avoid overlapping consumers. Do not switch Caddy manually or undo database migrations.

## Local checks

The offline tests use temporary release trees, mocked PM2 and Redis, and the five actual queue factories in a test bundle. They exercise both slot directions, rollback, unfinished jobs, stale readiness, delayed cleanup, memory thresholds and telemetry. The isolated V8 test uses a constrained subprocess. The System Health service panel passed synthetic populated and unavailable-data rendering. Keyboard disclosure and horizontal fit passed at 390 and 1280 pixels.

No full production build, live PM2 handoff or production workload replay was performed. Installation of monitoring changes and production verification remain release steps.

The focused run passed 70 Node tests and 31 Python tests. The synthetic V8 allocation failure produced one fatal signature with a 31 MiB peak. The gated TypeScript comparison found 20 errors in imported code on both the base and task revisions. File names, locations and diagnostic codes matched. Shell syntax, the extracted remote cutover block, the worker entrypoint and Git whitespace checks passed.
