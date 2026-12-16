# Library synthesis stage handoff

The completion and heartbeat commands both lock the Location before they lock the device. A completion statement can start while a heartbeat holds that lock. The heartbeat sets the device's `seen_at` with `clock_timestamp()`. The completion can then see a valid device report with a time later than its own `statement_timestamp()`.

The shipped route check used the statement start as its upper freshness bound. It excluded the newly refreshed device. The completion trigger saved the digest and the next input group, but it could not admit the next job. `FOR UPDATE SKIP LOCKED` applies when the device claims a queued job. This failure occurs before a successor job exists to claim.

Migration `20261219290000_studio_video_synthesis_handoff` reads current route data and samples wall-clock time once when it selects a route. It uses that sample for both ends of the existing 90-second freshness window. The same membership, device configuration, capability and subscription checks still apply.

## Disposable reproduction

Run the new handoff cases in `studio/tests/video-synthesis-assertions.sql` on PostgreSQL 17 with pgvector. Use the migration sequence in `scripts/test-studio-ai-routing.sh`. The cases pair one test Mac and configure one Codex subscription. They read a synthetic transcript through the database extraction commands and form two groups for three synthesis stages.

The fixture uses the scheduled device claim, priority device heartbeat and priority device completion functions. It sends a real heartbeat between the first claim and completion in one outer statement. It verifies that the heartbeat's stored time is later than the statement start. This sets the order of events without relying on process timing.

The second case removes Codex capacity during the first handoff. The reader reports the stop and keeps the first digest. A new request with subscription consent resumes from the remaining group when capacity returns. The test replays the old receipt and verifies that it queues no job. It checks both original finding keys and their exact saved quotes after the final stage. It also checks for one attempt per stage, zero paid attempts, zero paid usage and zero shared Knowledge writes.

## Result

On PostgreSQL 17.10 with pgvector, the schema through `20261219289000` reproduced the first digest at 1 of 3 stages with one saved note and one pending group. The ready-route assertion failed because the completion created no successor. After migration `20261219290000`, the same heartbeat and completion queued the second digest. The final stage reached ready at 3 of 3. The capacity-loss case also reached ready after a new authorized request.

The existing synthesis and Remember SQL assertions passed after the migration. These cover 31 extraction batches, 15 digest stages, stale input, Bin, restoration, membership, exact citations and erasure. The focused run used the routing runner's migration order and only the synthesis and Remember assertions. Shell syntax and Git diff checks also passed.

## Scope of the evidence

The fixture controls the time order in one connection. It does not record the exact heartbeat interleaving from the earlier live run. The same failed reader state can occur when the Mac genuinely has no eligible route. Stopped runs still require a new authorized request. This migration changes route selection and does not enqueue a run during installation.

All model results in the fixture are synthetic. This local work did not access production data or invoke a model.
