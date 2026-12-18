# Conversation watch recovery · 18 December 2026

## Live diagnosis

The check used the private PostgreSQL 17 database on Hetzner under the server lease. The serving revision was `0969fe10`. The session used a read-only transaction. No Supabase connection, manual run, model request, recovery file change or production write occurred.

The two 18 December failures describe one scheduled exchange. At 12:04:26 UTC the collector refused the same whole exchange. At 12:04:31 the parent recorded the failure. Both reported `knowledge_context_limit`. Checks at 00:15 and 09:21 UTC had already hit the stop before the database move. The unchanged position and the Mac's strategy 4 stop explain the failures. No comparison started on these checks. They used zero native tokens and no paid API.

The [last measured comparison](../2026-12-16/knowledge-v2-natural-conversation-check.md) made 47 reads. Codex reported 182,762 input tokens and 701 output tokens. The total of 183,463 exceeded the 96,000 allowance. The conservative failure debit is separate from measured use. Paid allowance was zero. All 33 original turns still need successful comparison.

Three older Substo device jobs have no valid claim path. The Mac reported Companion 106, a recent heartbeat and enabled processing. Each job requires its original active watch token. The watch has retired all three tokens. Each child has one queue event, zero attempts, no lease, no result, no comparison and no usage. All three reference one watch and the same saved position.

| Queued on 16 Dec, UTC | Parent outcome | Disposition |
| --- | --- | --- |
| 06:45:50 | Succeeded after 20 checks with partial timeout | Superseded |
| 07:20:19 | Succeeded after 20 checks with partial timeout | Superseded |
| 07:55:23 | Failed after four checks with a collection error | Superseded |

## Prevention and recovery

- The migration closes only unclaimed, zero-attempt conversation collectors when their watch retires the matching token. It checks Location, watch, device job key, payload, lease and result. Cancellation and one event commit with the parent change. Running work remains intact. The migration does no historical cleanup.
- Companion 107 integrates the [batched comparison](../2026-12-16/knowledge-v2-conversation-round-budget.md). It groups independent reads, budgets cumulative context before tool calls and requires native usage before acceptance. A provider context or output refusal stops the exchange. No token ceiling changed.
- Strategy 5 preserves the one-exchange boundary. A scheduled collection can try the revised method once after a strategy 4 stop. The same or newer stop blocks another identical attempt. The server still owns the cursor. No one needs to clear a stop or replay a parent.
- A separate serializable repair targets only the three rows above. It checks the original row and watch fingerprints, parent outcomes, device ownership, queue events, position and absence of dependent work. It locks matching rows without waiting and verifies one cancellation event per job and an unchanged watch. A mismatch aborts the transaction. Preserve audit events after commit. Any later correction needs a fresh review.

## Offline evidence

The focused Companion suite passed 59 tests. Scoped strict TypeScript and shell syntax checks passed. The PostgreSQL 17 socket-only fixture used synthetic data and a scripted provider. The 47-read replay tested a cumulative overrun, grouped reads in four requests, rejected an injected 96,001 tokens and accepted 96,000. It verified all 33 turns in order, four exact quotes under Ask first and unchanged replay. These are simulated results.

The watch regression covered successful and failed parents, an active lease, a different token, repeated completion and cursor preservation. A separate disposable repair changed exactly three synthetic jobs. A changed watch fingerprint and a repeated application both failed closed. No live model quality or throughput claim follows from these tests.

## Handoff

Production cancellation and release approval remain pending. The three historical jobs remain queued. Keep the two failed receipts. No duplicate schedule is needed. The enabled watch already has eight failures and a 640-minute delay. At inspection its next eligibility was 22:44:31 UTC on 18 December. Companion 106 will still honor the old stop. Coordinate deployment through the keeper and update only an idle Mac after approval. Verify the actual provider, usage, cursor chain, pending review quotes and duplicate prevention on natural runs before closing phase 5.

## Standalone PostgreSQL permissions

The disposable PostgreSQL 17 restore in `scripts/postgres/restore.sh` creates `service_role`. Older development fixtures also create `anon` and `authenticated`. An unconditional revoke failed with a missing role on the standalone fixture.

The revised migration revokes public access unconditionally. It revokes explicit grants only for roles that exist. No compatibility roles or memberships are necessary.

A socket-only PostgreSQL 17 regression used four synthetic role sets. It tested the standalone restore, an additional authenticated role, both legacy client roles and a minimal installation without the service role. Each test granted default execution privileges before applying the migration as the schema owner. Only the owner kept direct access. An application update retired a watch token, cancelled the matching unclaimed job and wrote exactly one cancellation event. Each fixture rolled back.
