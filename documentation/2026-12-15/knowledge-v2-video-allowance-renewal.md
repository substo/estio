# Knowledge 4.6a video allowance recovery

An exhausted direct video comparison stops before the Mac receives a lease. Its Library destination and Jobs entry show **Run allowance exhausted**. The account that confirmed the current destination can choose **Renew allowance**. The dialog shows the target, the token and time caps, and zero paid API funding.

One grant covers the transcript and slides for that video and destination. The current Location settings supply its caps. Later settings can tighten the caps. Both passes keep their saved progress and share the renewed balance. A different destination still starts with the original import balance. Corrections, new captures, pointer changes, reconnects and ordinary retries spend from the existing balance.

The command locks current scope and validates the displayed receipt version. It checks the requester, Location, app, evidence, destination, job pointers and open leases. Exact request replays acknowledge the saved result. A second request with the old version cannot add a grant. Revoked consent blocks renewal, including replay. Prior usage receipts keep their original amounts and continuation keys.

A measured failed turn debits its observed input and output. A failure without totals debits the lease reservation. An unmeasured token overage conservatively debits the remaining run. A turn that exceeds its lease cannot publish. If the remaining balance permits and the section contains multiple native positions, the queue splits that section. A single position that exceeds context stops with its section error. Zero balance stops the queue with its progress intact.

## Disposable verification

PostgreSQL 17.10 and pgvector 0.8.0 used synthetic source text, the original duration and speech count, and the reported historical token counts. Two real legacy device claims used the same `import:<record id>` continuation. The first leased 96,000 tokens and reported 123,148 input plus 434 output. The old meter recorded a 12,000,000-token failed debit. A new job leased zero tokens and recorded `knowledge_context_limit`.

The forward migration `20261219282000_knowledge_v2_video_allowance` kept both receipts. A new confirmed destination over the unbound import showed exhaustion while queued. A compatible device claim stopped it with zero new usage rows. A saved correction replaced the work pointer without releasing tokens.

- `studio/tests/knowledge-video-allowance-legacy.sql` exercises the pre-4.6 request, claim and failure functions through migration 276000. `studio/tests/knowledge-video-allowance-assertions.sql` uses that same data after migration 282000. It checks moved evidence, changed limits, a second binding, another member of the same Location, revoked consent, ordinary retry, exact replay and a live lease.
- The renewed fixture rejects an over-limit completion and a zero-token checkpoint declaration. It debits the measured 123,582-token failure and splits without publishing. It checks saved cursor positions across further authorized renewal, an oversized single frame, a missing usage report, an exact corrected speech anchor, an OCR proposal and unchanged replay. It checks zero paid attempts and reservations.
- `studio/tests/knowledge-video-allowance-race.db.test.ts` submits two requests for the same version concurrently. One grants an allowance. An exact replay returns that grant.
- The section fixture still saves 37 transcript and 35 slide sections for the 18:45 video. It saves 26 transcript and 35 slide sections for the 39:56 video. The fixtures verify native position coverage, repeated OCR occurrences and empty frames.
- The corrected video, explicit destination and external source SQL suites cover selective replay, citation resolution, Ask first and watch consent. The correction batch test covers the actual device SQL path with a scripted adapter. The hosted spending controls fixture also passed on the upgraded schema.
- All 100 focused TypeScript and rendered tests passed. The suite uses `tsx --experimental-test-module-mocks` with `jsx: react-jsx`. It includes `knowledge-agent.test.ts`, `knowledge-agent/device.test.ts`, `knowledge-job-status.test.ts`, `library-import-route.test.ts`, `import-notifications.test.ts`, `saved-transcript-citation.test.ts`, `knowledge-screens.test.tsx`, `video-allowance-actions.test.ts` and `video-destination-browser.test.ts`. Strict changed-module TypeScript, shell syntax and the Git diff check passed.
- Chrome verified the picker and shared renewal dialog at 1280 × 800 and 375 × 667. It checked the long path, initial Cancel focus, Tab containment, Escape, focus return and retry with the same request ID. The server action test rejects signed-out, mismatched Location and impersonated requests before a database write.

The SQL tests run in `scripts/test-studio-ai-routing.sh`. The harness creates a disposable database, seeds the legacy receipts at 276000 and applies the forward migrations in sequence.

The section fixture uses one native session per saved section. The existing planner groups nearby positions inside each section. Packing several saved sections in one turn requires a new receipt protocol to preserve per-unit evidence and recovery. The 72 and 61 saved sections still carry their respective session startup costs. The scripts do not measure actual subscription startup or provider usage.

## Coordinator acceptance

Run the combined suite, release build and rollback rehearsal. Deploy the clean canonical revision through the owned migrate-only release process. Use the two approved source records and the existing applied captures. Check the approved record, Location, app, requester, current consent and exact topic path before any renewal. Keep the 19-minute video in its approved subject. Confirm the 40-minute video in its separate Ask first subject and leave its proposals pending.

Check the two historical receipts and the live balance without writing. Use the exact current job and confirmed requester as parameters. An exhausted current comparison returns its allowance version when renewal is available.

```sql
SELECT studio.studio_video_job_allowance_status(j, :'app', :'requesting_actor')
FROM studio.studio_jobs j
JOIN studio.studio_knowledge_imports i ON (i.location_id, i.id::text) =
  (j.location_id, j.payload->>'videoDestinationId')
WHERE (j.location_id, j.id) = (:'location', :'current_job'::uuid)
  AND (i.record_id, i.id, i.app, i.actor) =
    (:'record'::uuid, :'binding'::uuid, :'app', :'requesting_actor');
```

Check that the 19-minute confirmation presents **Run allowance exhausted** and that no native turn runs before renewal. Use the authorized account in Library or Jobs to submit **Authorize new allowance** for that binding only. The server action calls `studio_authorize_video_allowance(location, app, actor, record, binding, version, request)`. Use the live displayed version and one request ID. If the response is lost, retry the same request. The command should return the same job, binding and `paidMicros: 0`.

Check that transcript and slide receipts share the authorized allowance. Compare source capture and original ASR digests. Check exact citations, corrected quotes, accepted and pending counts, and unchanged replay. Stop acceptance if the scope, capture or paid funding changes. Keep both historical receipts for the 19-minute source. The coordinator owns this signed-in acceptance and any authorized subscription calls.
