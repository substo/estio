# Knowledge selected-model notifications

15 December 2026. Companion 91 reports a completed synthetic check for the exact provider, CLI version and selected model. A failed check and its successful retry now produce explicit heartbeat results.

The Mac saves up to 30 model outcomes in a private file for the pairing. It sends at most four rows per heartbeat: the current CLI check and the most recent model check for each provider. A heartbeat or restart preserves the probe time. Model admission still requires a successful probe in the current process.

Both model notices require the current Research route, an admitted matching CLI version and an active Mac seen within 90 seconds. They also require current Location membership and follow the existing in-app consent and quiet hours. A dated model check expires for notice delivery after 24 hours. Recovery requires a newer check than the last delivered failure for that exact pairing, version and model. Older heartbeats can still report failures. A later fresh probe can resolve one of those failures.

Model failures link to the Research settings. Model recovery links to the matching Mac's check in Computer settings. The scheduler rechecks each candidate in the delivery transaction and keeps the existing per-owner batch order. It reads the latest heartbeat snapshot, so a newer check can replace an outcome between sweeps.

## Local verification

- Nine tests passed with PostgreSQL 17.10 in a disposable cluster. They cover recovery after a legacy failure, repeat failure, concurrent sweeps and stale or missing reports.
- The database tests also cover the exact owner, app, Location, Mac, route, CLI version and model. They check processing state, membership, notification consent, quiet hours, freshness and fairness past 50 candidates.
- All 72 focused tests passed. The CLI fixture used stubbed CLI processes and a synthetic child for timeout and cancellation. The tests covered restart, private file permissions, bounded reports, probe timestamps, resuming after cooldown and cached admission.
- Computer and AI settings rendered with fixtures. The Computer test checked model-specific text and the recovery notice anchor. The render emitted existing React list-key warnings.
- Strict TypeScript passed for all nine changed TypeScript entries, their imports and both declarations in `types/`. Shell syntax and `git diff --check` passed.

Run the database tests with `bash scripts/test-studio-knowledge-cli-notifications.sh`. The change uses the existing database schema. Release build and live acceptance remain with the release owner.

## Independent checks on 661a686c

The combined run passed 83 tests for CLI admission, the device API and policy, Computer settings, AI settings, routing and synthesis. All nine notification tests passed again on disposable PostgreSQL 17. Both isolated standalone startup tests passed. No Prisma files changed between hosted `e9727d40` and this commit.

I captured each release's selection query with a local database stub that rejects delivery transactions. A single read-only comparison against the same production state returned no candidates on `e9727d40` and one same-version CLI recovery on `661a686c`. Neither selection included a model notice. No notification was written. Actual model retries and delivery have only been exercised on synthetic data.

At 15:42 Cyprus time, Substo reported one active Companion 90 pairing with both CLI versions admitted, E5 ready and Setup 14 applied. There were no queued or running jobs or leased embeddings. Estio reported no pairing. Both editions reported no active paid holds or recent settlements. The scheduled conversation watch retained its original position and Ask first setting. Its next eligible check was 15 December 23:15:54 UTC. A hosted rollout triggers the ordinary schedule sweep and can advance that time.
