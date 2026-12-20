# Library feedback and proposed decision · 3.5f3

Local work on `t3/consented-feedback-service` started at `a6d61aec29c38d70312057e688d29f4c56a785fc`. Keep sharing disconnected. The [server service](../../lib/build/review-guidance.ts) has no application caller, endpoint, configuration or UI. It uses the [existing consent storage](guidance-consent-storage.md). No migration is needed for this change.

## Review and confirm

Use the original unread association POST as the trusted owner envelope in the fixture. The [existing endpoint](association-owner-api.md) still rejects these commands. Do not send them there. Supply a separate random 32-byte secret KeyObject and a trusted request-local admission reader. Neither dependency has a production default.

- Start with four empty fields. The original owner writes new project feedback, a proposed decision and a reason for each. Never populate them from the observation, goal, filing reason or outcome. The service cannot detect confidential details in arbitrary owner text.
- For review, supply `action: "review"`, the observation `eventId`, the displayed `classificationRevision`, and `feedback` and `decision` objects. Each object requires `text` and `reason`. Preserve whitespace and Unicode. Each field needs nonblank PostgreSQL text within 4,000 UTF-16 units. Each request must fit 65,536 bytes of strict UTF-8 JSON.
- Display the returned `reviewed` copy, target, filing revision and audience. Both messages and both reasons become visible to the project at submission. The proposal applies to Estio only, even when the feature belongs to both editions. The observation and consent link remain private.
- Only a separate explicit action may send `action: "confirm"`, `consent: "share-with-project"`, the entire unchanged `reviewed` object and `reviewRef`. Changes require a fresh review. Keep private state in memory only. Exclude commands, proofs, private history and receipts from logs, traces, prompts, analytics and search.
- A saved receipt contains the consent ID and original database time. It proves submission only. Read current state separately. A null result withholds an absent or inaccessible observation. Invalid input or a conflict requires review. A denial or lost reply can follow commit. Clear private state on access loss. Never retry automatically or mint replacement IDs for an uncertain write.

## Guarantees and dependencies

The [owner gate](../../lib/build/review-note-history.ts) pins the original administrator, active Clerk session, Estio origin, pilot and OWNER membership before reading input. It checks original authorship before any filing or receipt lookup. Review and confirmation take the Build ledger lock and project lock in order under read committed. The reader must return an open generation and exact serving [publication](../../lib/build/release-publication.ts). With a transaction it must take a shared deployment admission lock and hold it through commit. The service compares the samples after waits, before the final locked owner checks and before delivery. The original capture remains historical. Current admission protects the sharing operation. The fixture simulates this dependency. Clerk changes invisible to all samples remain a limitation.

The server authenticates the exact copy, independent IDs, original observation and immutable filing. A second proof binds new writes to the original authority, publication, generation and all compared identities. The service recomputes the complete comparison, including the other candidates, page, inventory and directed links. It requires the latest filed request and exact confirmed feature revision. It uses the [owner writer](../../lib/build/product-memory-store.ts) transaction logic for two new revision-one events. It replays the full Estio journal and checks both original events and the [policy 1 digest](guidance-consent-storage.md#what-one-row-means). Any failure during the three inserts or final checks aborts the transaction.

After a uniqueness failure, the service starts a fresh authorized transaction for receipt lookup only. An exact authorized retry uses the original signed subject and historical filing. It can recover after a session change, correction, removal, rename or later publication. A changed key invalidates outstanding references. Preserve the verification key for the recovery window. No receipt authorizes a fresh write.

## Required before connection · 3.5f4

The ordinary writer still accepts independent Product operations. It cannot safely review a linked proposal yet. Keep every connected path disabled.

1. Guard all edit, accept, dismiss and supersede paths, including direct, older and rollback writers. Check the original draft and linked record chain under the same locks. Fail closed on missing, inconsistent or inaccessible evidence.
2. Require fresh original-owner authority and a separate explicit decision. Bind the displayed draft event and revision, cited feedback, active predecessor and exact project-visible review reason. Recheck the latest request, complete comparison, publication and identity after waits.
3. Block pending approval after correction, removal or stale comparison. Require fresh review and consent for replacement copy. Preserve historical links. Keep accepted guidance until explicit Product supersession.
4. Verify current and rollback privileges, restore and recovery against both complete journals. Drain incompatible writers. Verify real ingress, sign-in, admission locking and key handling before enabling any connection. Consent gives no work, routing, spending or release authority.

## Local verification

Follow the [consent storage checks](guidance-consent-storage.md#local-checks) and [private archive procedure](../2026-12-19-dearbuild/combined-checks.md). Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck` for the isolated script. Archive the staged tree. Use an empty home, dummy URLs, private copies of both Prisma packages and exit cleanup. Verify all five schemas, single generators and real input and output paths before each validation and generation. Run the migration drill with `--prepared-clients`.

Use the [journey commands](review-guidance.md#local-verification). Include the two storage suites and the consent suite from the consent guide. Add the [service tests](../../lib/build/review-guidance-service.db.test.ts), [filing API fixture](../../lib/build/review-note-association-api.db.test.ts) and [routing inbox tests](../../lib/build/routing-inbox.db.test.ts) to the strict compiler and offline tests. Require zero skips.

The service tests use synthetic Clerk and Next request state, an ephemeral key and a simulated admission reader. They run the real filing service, memory writer, PostgreSQL triggers and briefing reader. No live ingress, production privileges, sign-in, shared database, agent, provider, full application build, release integration or deployment entered these checks.

Staged code tree `00458a29149b84182de32fe198f636ea3884dbe0` passed focused strict TypeScript and **185 tests with zero skips**. Only this handoff changed afterward.

- The 15 service tests verified rollback after each insert, concurrent repeats, consent and event collisions, changed authority during waits, stale comparisons and exact receipt recovery. An inconsistent later journal entry blocked recovery and new submissions. The pending proposal gave neither edition new guidance.
- The other 170 tests covered ordinary memory, identity, filing, routing, authority, consent storage and briefing. Jobs, discussions, routing, tickets and control state stayed unchanged in the service fixture.
- PostgreSQL 17.10 used private sockets. Empty, populated, repeated and restored migration fixtures passed. All five private Prisma clients retained the existing unrelated `SetNull` warning. The scratch archives were removed.

## Combined verification · 20 December 2026

Local candidate `852eea71` combines submission `21c8d5c2` and [feature paging](feature-comments-paging.md). The source commits were `7c98cfcf` and `8f20db16`. Focused strict TypeScript and **333 tests passed with zero skips**. The checks used disposable PostgreSQL, five private Prisma clients, simulated authentication and offline Chrome. All five schemas retained the existing `SetNull` warning.

Use the first [owner delivery test block](owner-delivery-view.md) with the private archive and five clients described above. Include both Product memory and filing POST handlers in the compiler inputs. Add these suites before compilation and run serially with a 90-second test timeout.

```zsh
suites+=(
  'app/(main)/dearbuild/'{filed-comments,filed-comments-owner-journey}.browser.test.ts
  lib/build/{feature-comments.db,feature-comments-api,review-note-association.db,review-note-history.db,review-guidance.db,review-guidance-service.db,review-guidance-consent.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,product-identity-store.db,subject-briefing.db,operator-recheck.db,routing-inbox.db,review-launch-http.db,review-note-storage.db,review-note-association-storage.db,project-access.db}.test.ts
  lib/auth/{dearbuild-product-routing,host-routing-policy}.test.ts
)
```

The browser exercised the existing first page and filing views. The handler tests checked later pages. The service tests checked pending proposals and exact retries. No browser submitted a linked proposal. No live review, deployment lock or agent delivery was tested.
