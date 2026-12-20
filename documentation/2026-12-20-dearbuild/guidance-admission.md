# Admission for Library owner decisions · 3.5f4c3

The [restart test](guidance-evidence.md) now verifies the retained original, single-use claim and committed receipt across independent server processes. The [submission service](guidance-entry.md) now locks the same release through a separate login.

Local candidate from `6d44607ca7fae979253560696916d7eebddf06b9`. **Keep sharing and approval disconnected.** This change provides no endpoint, production login, runtime grants, switch or deployment change.

## Transaction boundary

The [additive migration](../../prisma/migrations/20261220060000_dearbuild_guidance_admission/migration.sql) adds only `review_admission.sample_guidance()`. It removes PUBLIC and named default execution grants on that function. It leaves the existing gate, Library reader and operator functions intact. The sample takes `FOR SHARE` on the single gate row. It returns only the open generation and serving publication. It rejects a previous boot, a copied row or a different database. It cannot change a publication or expose a challenge.

The [owner service](../../lib/build/review-guidance-owner.ts) uses the [server reader](../../lib/build/review-guidance-admission.ts) directly. It accepts no replacement admission callback. The separate [sharing service](guidance-service.md) retains its own dependencies.

1. Authenticate the owner. Sample on the dedicated client before reading the body. Compare the independent running release, including the exact publication time.
2. Start a read-committed transaction on that client. Lock the ledger and pilot project. Pass the transaction to every admission check and to the [restricted decision operation](guidance-review-storage.md). A pooled client cannot serve as the transaction. The gate lock lasts through commit, including deferred work.
3. Apply the [original owner checks](guidance-owner-review.md) to preview, confirmation, dismissal and receipt recovery. Keep private evidence and one-use proofs outside the request. Bind pending actions to one generation. A fresh opening invalidates a preview even for identical files.
4. Check admission, release and owner access again before delivery. Closure can suppress a reply after commit. Reauthorize and recover only the exact committed receipt. Never infer failure from a missing reply or automatically resubmit a decision.

## Permissions and recovery

The [disposable fixture](../../lib/build/review-guidance-admission.test.fixture.ts) authenticates separate logins. Its account reads, lock helpers and receipt lookup remain test-only. It uses a common non-login migration owner. The new reader checks the existing admission policy after any wait. It also checks the restricted review function and rejects excess schema or function grants.

| Test login | Permitted admission operation |
| --- | --- |
| `estio_guidance_review` | `sample_guidance()` only |
| `estio_review_app` | `sample(boolean)` only |
| `estio_review_operator` | `close_gate()` and `open_gate(uuid,text)` only |

Never grant direct gate access, membership between logins or role switching. Keep the approval credential private. The restricted decision function alone does not establish admission or authenticate a human. Protect its only caller. The test retains original submissions and proofs in process memory. PostgreSQL restart does not test recovery of that memory after service restart.

Keep writers drained during rollback or recovery. Preserve the additive migrations and durable histories. A filtered public and studio restore omits the private schema, even with an intact migration ledger. Restore in isolation. Verify absence before recreating the [closed gate](publication-admission.md) and then the new reader. Never import an open gate. Audit owners, triggers, default and effective grants, PUBLIC execution, private evidence and every historical approval. Follow the [restore conditions](guidance-review-storage.md#restore-and-release-conditions) and [ephemeral ticket cleanup](launch-reservation.md#storage-expiry-and-recovery). Require a fresh operator close, independent verification and a new opening. Keep incompatible rollback writers disabled.

## Local verification

Use the [guarded private archive](../2026-12-19-dearbuild/combined-checks.md) and [five private clients](guidance-consent-storage.md#local-checks). Check gate status before running the script under `python3 scripts/local-heavy-work.py run typecheck`. Use a staged archive, empty home, dummy URLs, blocked fetch and private Prisma packages. Check schema, sole generator, package and output paths before each validation and generation.

Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients`. Combine the [review storage suites](guidance-review-storage.md#private-verification), [admission suites](publication-admission.md#local-checks) and [owner tests](../../lib/build/review-guidance-owner.db.test.ts). Run focused strict TypeScript without emit or incremental output. Run serial offline tests with a 90-second timeout and require zero skips.

### Results

Staged tree `9fcf2912e15450cb6082e79ddd52482dbf06b2b0` passed **337 tests with zero failures and zero skips**, strict focused TypeScript and Git whitespace checks. Only this report changed afterward.

- PostgreSQL 17.10 ran on private Unix sockets. The migration drill verified empty, populated, repeated, forced failure and restored cases. It compared the original functions, privileges and gate row before and after the addition. The Prisma Build schema comparison passed. All five private Prisma 6.19.2 clients retained the existing unrelated `SetNull` warning.
- The owner tests matched PostgreSQL backend IDs in both lock orders. An operator close waited through deferred receipt commit. The owner lost the reply and recovered the original receipt under a fresh authorized session. A close that locked first blocked the decision. Reopening identical files invalidated the pending confirmation.
- Missing access, role membership, excess grants, permission loss during a wait, edited text, revoked ownership and stale filings blocked review. A failed final check rolled back the event and receipt. The Estio briefing contained the accepted reason and both citations. It omitted private evidence and the dismissal. Substo received neither decision.
- Restart and a filtered restore blocked access until reinitialization. An interrupted opening left the gate closed. Restored PUBLIC execution blocked approval even after a test opening. After grant repair and fresh admission, the owner recovered both receipts. The test rechecked the briefing and rejected prior pending confirmations.

The tests simulated identity, release observations, private evidence and proof retention. They exercised no live role, shared database, agent, provider, application build or deployment. The next step is a disabled private handler with independently verified dependencies.

## Combined verification

Local candidate `839823c9` includes the new approval reader from `4b17216a`, the [serving adapter](serving-review-evidence.md) and [saved pin handoff](locate-saved-pin.md). All 241 server checks passed with zero skips. The five-client migration rehearsal, focused strict TypeScript and Git whitespace checks passed. The existing Prisma `SetNull` warning remains.

Run the private procedure above with a 150-second timeout and the following suites.

```zsh
suites=(
  lib/build/{review-guidance-review.db,review-guidance-service.db,review-guidance-consent.db,review-note-association.db,review-note-association-api.db}.test.ts
  lib/build/{serving-review-evidence.db,review-guidance-owner.db,review-publication-admission.db,review-reserved-note.db,review-launch.db,review-launch-http.db,review-document-binding.db}.test.ts
  lib/build/{review-note-transaction.db,release-evidence}.test.ts
  lib/build/{briefing-assignment-flow.db,feature-comments.db,review-history-api.db,review-note}.test.ts
  lib/build/{review-note-features.db,review-note-features-api.db,review-note-association-api,agent-briefing.db}.test.ts
)
```

The operator could not change the release while a decision committed. When closure acquired the lock first, the owner could not commit the pending decision. Fresh authorization recovered the original receipt after reply loss. The briefing retained both citations and excluded private evidence. The PostgreSQL restart and filtered restore preserved the decisions. The test process kept its private evidence in memory. Application restart recovery remains unverified.
