# Original owner review of one Library decision · 3.5f4c2

The [durable evidence service](guidance-evidence.md) replaces the in-memory originals and review proofs described below. Use its key rotation and recovery procedure.

Local candidate from `0d5ee3ae4ecb1ce348d456fabad74dbf97af0324`. **Keep sharing and review disconnected.** The [server operation](../../lib/build/review-guidance-owner.ts) has no route, UI, switch or production dependencies. It calls the existing [restricted operation](guidance-review-storage.md). No schema, migration, runtime grant or independent Product operation changed.

**Update after 3.5f4c3.** The [approval admission reader](guidance-admission.md) replaces the simulated admission row and the injected `readAdmission` dependency described below. Keep `readRelease` independent. The original submission and proof retention still use test data.

## Internal handoff

Pass an unread request and trusted dependencies to `libraryGuidanceOwnerReview`. The test uses the association POST envelope for its [owner gate](../../lib/build/review-note-history.ts). The association handler does not accept these actions. Use strict UTF-8 JSON within 65,536 bytes. Duplicate and unknown fields fail.

1. Select the original observation `eventId`, exact filing `classificationRevision` and pending decision `draftEventId`. Start with no selected outcome and an empty reason. Ask the original owner to choose `accept` or `dismiss` and write a separate reason. Keep the reason within 4,000 UTF-16 units. Both outcomes publish the reason to the project. Omit private details.
2. Send `action: "preview"` with those three selectors, `outcome` and `reason`. Show the entire `reviewed` value. It identifies the filed request, feature, edition, audience, exact feedback and decision, both original reasons and the feedback citation. It also shows both revisions, pending status, absent predecessor, selected outcome, review reason and independent review event ID. Preserve whitespace and Unicode. A preview makes no Product change.
3. Require a separate explicit confirmation. Send only `action: "confirm"`, `consent: "publish-review-reason"` and the complete unchanged `reviewed` object. Any change requires a new preview. The server verifies its private proof. It accepts no owner, session, permission or evidence claims from the body.
4. A saved result contains only `status: "saved"`, `reviewEventId` and the original database time `recordedAt`. Refresh current state separately. A null result withholds an inaccessible observation. Treat `invalid` or `conflict` as a request for fresh review. Clear private data on denial. A denial or lost reply can follow commit.
5. For an uncertain result, reauthorize and send only `action: "recover"` and the original `reviewed`. Never retry automatically. Recovery requires the matching claimed proof, event, receipt, verified histories and current owner access. A repeated exact confirmation can return the same receipt. A claimed attempt without committed evidence cannot write again. Require a new preview and confirmation. A receipt grants no new authority.

## Trusted inputs and transaction

- Pin the Estio host, origin, administrator, internal account, active Clerk identity and session, pilot OWNER membership and authority versions before reading the body. Reject impersonation. The existing platform gate resolves the administrator. The dedicated connection independently checks account and owner rows. The observation must belong to this owner before any original evidence lookup.
- Supply a separate random 32-byte secret KeyObject. Retain private HMACs by review event ID. `issue` inserts only. `lookup` returns the exact stored proof. `claim` must atomically match and consume one unclaimed issuance outside transaction rollback. The fixture uses a private map. Before connection, design protected retention, expiry, concurrent access, restart and key rotation for the recovery window. A lost proof cannot be inferred. A proof cannot establish human intent.
- Supply independent, immutable [submission](guidance-service.md) evidence through `readOriginal`. Retain the original Clerk user ID, exact submission copy including submission ID, capture, complete filing prefix, comparison identities, consent and original Product events. The fixture retains synthetic snapshots at submission. The current schema alone lacks this independent record. Never rebuild it from current rows or accept it from a caller. Keep the original field ordering stable for HMAC verification.
- Inject a dedicated Prisma client authenticated as `estio_guidance_review`. Use one read-committed transaction. Take ledger lock `741903211`, then pilot project `FOR UPDATE`. The independent `readAdmission` reader must hold the shared deployment lock on this transaction through commit. Require an open generation and exact serving publication. Compare the running artifact from `readRelease` independently, including revision, build ID, fingerprint, slot and exact publication time. Check after waits, around the database operation, under final owner locks and before delivery. A session change invisible to all samples remains undetectable.
- Verify every filing through the selected revision, the capture, both original snapshots, submission source ID, adjacency, citation and consent digest. Replay the full Estio journal for the exact subject. Check all project uses of either record. For new actions, compare the latest request and full current comparison with the original. Include inventory, page, alternatives, directed evidence and complete node identities. Bind the display, command, history, session and admission with separate issuance and freshness checks.
- Call `public.build_review_guidance(jsonb)` only for an explicitly claimed action or an exact committed retry under the project lock. Repeat replay and verify the receipt digest, event, database time and exact journal change. Recheck the comparison for a new action. Lock account, membership, origin and edition through commit. Abort on any error. A later filing correction, removal or rename blocks new actions and preserves historical acceptance. An exact recovered receipt can survive those changes, a later publication and a fresh authorized session.
- Keep private records, commands and proofs out of responses, logs, traces, prompts, search and analytics. No editing, replacement, supersession, work, dispatch, spending, publication or release authority follows. Replacement copy requires new consent.

## Tested permissions and deployment limits

The [fixture](../../lib/build/review-guidance-owner.db.test.ts) creates its login only in disposable PostgreSQL. It grants direct execution of the existing function and column reads for the account, membership, edition, origin, nodes, edges and control. It grants SELECT on the synthetic observation, filing, consent and memory tables. Those reads span synthetic rows. They require a separate production privacy review.

The fixture uses four private functions owned by the non-login migration owner. They lock the pilot project, owner rows and simulated admission row, or read one receipt by consent ID. Each uses qualified tables, a fixed search path and no PUBLIC execution. This permits same-transaction verification without granting UPDATE for row locks or opening a row security policy. The reviewer has no direct receipt or permit read and no journal writes. The existing guard rejects policies on either protected table. The test needs no migration or role substitution.

Keep incompatible writers drained. Follow the [restore and release conditions](guidance-review-storage.md#restore-and-release-conditions). Verify actual login, grant, owner, backup, trigger and rollback behavior before connection. Reconcile all prior approvals with independent evidence. Verify real ingress, sign-in, running release, deployment locking and protected evidence retention. Neither the fixture nor the migration provisions these services.

## Private verification

Follow the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) and [five-client checks](guidance-consent-storage.md#local-checks). Check the local gate status first. Run the isolated script through `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>`. Archive the staged tree. Use an empty home, dummy URLs, blocked fetch and exit cleanup. Copy both Prisma packages privately. Verify the sole generator and real paths of all inputs, packages and outputs before each validation and generation.

Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients`. Add `lib/build/review-guidance-owner.db.test.ts` to the [storage suites](guidance-review-storage.md#private-verification) for strict focused TypeScript and serial offline tests. Use a 90-second test timeout. Require zero skips. The fixture simulates Clerk, Next request state, admission, release and private evidence. It uses no live identity, real key, shared database, agent, provider, full build or deployment.

### Results

Staged tree `11366beaf3ad67fdb42ae8992590f89c12a2fdb8` passed **223 tests with zero failures and zero skips**, strict focused TypeScript and Git whitespace checks. Only this results section changed afterward.

- The 13 owner review tests covered both outcomes, substitutions, supersession rejection, stale selection and comparison, revocation during waits and before delivery, competing confirmations, lost replies and rollback. Missing original evidence, invalid later history and missing receipts stopped verification.
- The real Estio briefing retained the accepted reason and both citations after correction, removal and rename. Dismissal added no guidance. Substo received neither decision. Existing submission, independent Product, filing, authority, storage, routing and briefing tests passed.
- PostgreSQL 17.10 ran on private sockets. Empty, populated, repeated and restored migration checks and the Prisma Build schema comparison passed. All five private Prisma 6.19.2 schemas retained the existing unrelated `SetNull` warning.

## Combined verification

Local candidate `6d44607c` includes the owner service from `871863f7` and the [Library release lock](publication-admission.md). The only integration conflict concerned adjacent guidance in the [operator guide](../software-factory.md). It now describes both the restricted database operation and the original owner's separate confirmation.

All 400 tests passed with zero skips. Focused strict TypeScript, Git whitespace checks and the five-client migration rehearsal passed. All five Prisma schemas retained the existing `SetNull` warning. The repeat used the [combined lock suites](publication-admission.md#combined-verification) with a 150-second timeout. It omitted the reserved picker browser test and added the following suites.

```zsh
suites+=(
  lib/build/{review-guidance-owner.db,review-note-features.db,review-note-features-api.db,review-note-association-api,agent-briefing.db}.test.ts
)
```

The Estio briefing included the accepted decision, project-visible reason, decision revision 2 and feedback revision 1. It excluded the dismissed draft, private comment, goal, filing details and consent proof. Substo received neither decision. The owner test still used its own admission row and in-memory evidence. The separate Library test exercised the actual release lock. No browser, live authentication, connected agent delivery or shared database entered this repeat.
