# Web heap and CRM handoff verification

## Production observations before the change

The guarded inspection found green serving `e4b42ed5`. At 06:52 UTC on 19 December both probes passed. Green had zero restarts and a sampled peak heap of 522 MiB. The host had 1.90 GiB available memory and 9.03 GiB free disk. There were no open incidents or kernel memory kills in that sample.

The 18 December failures affected both serving and draining processes. The previous production bootstrap allowed five CRM consumers in each web process. A 15-minute drain could double their concurrency. Memory pressure also occurred before a new process started.

Within one blue process, the heap rose from 495 to 1,839 MiB in 301 seconds. Active Node resources rose from 669 to 23,143. At 1,745 seconds of uptime the same process still used 1,760 MiB with 22,292 resources. One green sample showed 1,757 MiB and 21,792 resources. These counts include timers and other resources.

The retained blue and rotated green log windows contained 39,618 and 11,935 Server Action forwarding failures with header timeouts respectively. These are aggregate log counts across different windows. They cannot identify distinct requests, the original action, or the cause of each crash. A framework page wrapper in the stack does not establish which workload initiated it. No dump inspection or production traffic replay was needed.

## Safeguards

Follow the [worker handoff procedure](../2026-12-18/web-memory-drain.md). The paused candidate now defers contact recovery until its first resume. The first retirement verifies the paused PM2 PID and saves the retired state before releasing the legacy hold. The previous binary cannot acknowledge a local pause. A job could arrive after its final idle check. Keep the full first grace and verify natural queue progress afterward.

Next.js 15.5.10 can forward an action to its owning page again when a rewrite returns it to a different page. The Node request observer marks the first forwarded action. Middleware refuses repeated hops with HTTP 508 and refuses excess forwards with HTTP 503 at 32 concurrent forwards per web process. A connection close releases capacity. This limit applies to forwarded actions only. The marker cannot grant access. The outer Next.js response can mask a downstream refusal. Check the counters even when HTTP probes are green.

If blocked repeats rise, compare deployment timing and domain rewrite behavior with an isolated action on two pages. If capacity refusals rise, compare latency, process peak, active work and GC before adjusting the limit. Check header timeouts separately. An absent count during a log gap is inconclusive. Keep request bodies, paths, action IDs and customer records out of diagnostics. No server heap increase, schema change or schedule change is part of this fix.

## Verification before release

- 112 Node and 31 Python tests passed with no skips. They cover worker bootstrap, pauses, rollback, retirement, deployment guards, routing, health reporting and the Mac investigation projection.
- The real BullMQ test used Redis 7.2.17 with TCP disabled and a private temporary socket. Set `ESTIO_TEST_REDIS_SERVER` to a local Redis executable to include `scripts/crm-handoff.test.cjs`. The old worker finished its held job. The second job waited for the new worker. Each job ran once. A third job ran on the old worker after rollback.
- A production-mode Next fixture used a synthetic action on one page and a second page without it. Both direct execution and one ordinary forward returned 200 with the expected result. A repeated hop returned 508. Rewriting the forwarded target back to the second page produced one rewrite and one blocked repeat. A separate bounded test rejected 2,000 excess attempts and verified capacity returned after close.
- Deployment shell syntax, extracted remote cutover syntax, CRM entrypoint, bundled Mac monitor syntax and whitespace checks passed. The gated TypeScript comparison found 20 existing errors in imported code on both revisions with identical locations and codes. No new diagnostic appeared.

## Release acceptance

The keeper must verify the clean canonical build, serving manifest, both probes, signed-in System Health and Mac watcher. Preserve private bindings and delivery state. Verify one active CRM group after the first guarded drain and review two consecutive five-minute samples. Compare heap, GC, forward counters, available memory and restarts during subsequent equivalent loads. Keep the worker ownership protocol in any corrective release. Do not infer permanent recovery from a quiet period.
