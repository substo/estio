# Knowledge 4.17 concurrent Send verification

## Reproduction on PostgreSQL 17.10

The original video test on `fec92ea8` sent the same first message twice with `Promise.all`. It reproduced SQLSTATE `40P01` at `enqueueRound` in `lib/studio/agent.ts`. After both database calls settled, the turn had status `failed` and its job had status `queued`.

The PostgreSQL log captured both edges of the cycle.

| Request | Held | Waited for |
| --- | --- | --- |
| First review enqueue | Exclusive advisory lock on `idea-review:<location>` | Transaction holding the other request’s shared CRM `Location` lock |
| Duplicate review enqueue | Shared CRM `Location` lock from the membership check | Exclusive advisory lock on `idea-review:<location>` |

A separate replay held the membership lock and captured the first enqueue’s blocked statement. `studio_lock_ai_manager` was trying to take `FOR UPDATE` on the same `Location` row. The barrier tests also reproduced `40P01` for both explicit subscription and the Location order with the old locks and only the new failure guard installed.

## Fix and verification

Text admission retains a shared lock on the Location and its membership for the manager check. The queue retains its review advisory lock, request identity checks and selected device row lock. If first-round admission reports an error, the failure command locks the turn and checks for its exact committed review before changing the status. The sender still receives its original error.

- All 20 Assistant database tests passed. The two race cases wait for both real enqueue calls at the PostgreSQL advisory lock. Checks cover one review and job, matching responses, replay after admission, altered input, revoked access, no subscription charges and no implicit application. The ordered route also covers a delayed error after the other request commits and a genuine refusal with no review.
- Three adjacent database tests and the video takeaways, synthesis and Remember SQL assertions passed. The Remember assertions included exact evidence, decision replay and access checks.
- All 24 focused tests passed, including two offline browser fixtures. Strict TypeScript passed for both changed entries and their imports. The Git diff and routing script syntax checks passed.

The focused replay followed `scripts/test-studio-ai-routing.sh` through the final `knowledge_video_allowance` schema. The three local migrations applied in this order.

1. `20261219287000_studio_video_synthesis`
2. `20261219288000_studio_video_creation_context`
3. `20261219289000_knowledge_v2_remember_video_concept`

Only the unshipped creation migration changed. The first Assistant replay omitted the existing Statement baseline fixture. The full Assistant rerun included that fixture and the routing script’s reader setting. All data was synthetic. Full routing, build and rollback rehearsal remain release checks for the coordinator.
