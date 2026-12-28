# Delivery of one Library request

In Saved comments, open the original, choose **Check delivery**, then **Preview routing**. Choose the intended result. **Confirm and queue reference** authorizes one reference. It does not disclose the comment or goal. It starts no work. After a queued request or missing reply, choose **Find receipt** directly. This checks only the original destination. DearBuild reads the current filing and delivery history before displaying confirmation. A correction cannot transfer an earlier receipt to a new filing.

## Read delivery history

Open **Saved comments**. Choose an original. Select **Check delivery**. If the check finds a recorded attempt, select **Show delivery history**. The newest attempt appears first. Each row identifies the filing change that applied at the time. A later correction or removal cannot acquire that result.

**Recorded** gives the time the system stored the attempt. A separate timestamp identifies the receipt. An attempt can exist even if no message arrived. A missing receipt leaves the result uncertain. A confirmed delivery does not prove that work started.

The owner can inspect up to 20 attempts. The view indicates when earlier attempts exist. A new preview or delivery check clears the earlier list. Use **Show delivery history** again to read a fresh list. A new check never authorizes delivery.

The [optional status request](../../lib/build/routing-owner-status-api.ts) accepts `includeAttempts: true`. Ordinary reads retain their original contract. The [server](../../lib/build/routing-owner-status.ts) checks the current owner, original author and filing in the same transaction. The attempt order must be contiguous. Each retry must reference the preceding rejection. The service checks the predecessor at the display boundary. It withholds the list if records disagree. This is a bounded check of the displayed evidence. It does not certify the full archive.

The browser receives no discussion ID, worker ID, proof, receipt identifier or message text. No new roles or tables are necessary. Check read permission for the two recorded timestamps before enabling the pilot. The [phone journey](../../app/%28main%29/dearbuild/delivery-history.browser.test.ts) uses 21 local attempts and a confirmation after removal. It checks access loss and verifies that the view changes no data.

## Receipt recovery across visits

1. Open **Saved comments**. Select the **Library page** original and choose **Check delivery**.
2. Check the current filing. A matching Estio or shared feature must have the same ID and revision. If DearBuild cannot confirm the name, it shows **Previously recorded feature**. Use **Review filing** when available.
3. After you confirm, keep the page visible. With receipt recovery available, DearBuild checks the signed archive once, even if the reply was lost. It does not repeat the confirmation. It checks the saved delivery result against the first attempt and the original filing change before showing success.
4. If the result stays uncertain, reopen the original and select **Check delivery**. Choose **Find receipt** for the first attempt. The manual check compares the outcome, attempt number and original filing change with the saved status. If the receipt is unavailable or the records disagree, delivery stays unknown. The check never sends another reference.
5. Select **Show delivery history** when available. Check the filing change number before you act. For a later attempt, use **Refresh delivery** to read its saved status.

On 27 December 2026, the [phone and desktop test](../../app/%28main%29/dearbuild/routing-receipt.browser.test.ts) dropped the response after the receiver queued one reference for **Import video**. On a second phone visit, the owner corrected the filing to **Search sources**. When the archive was online, the first phone recovered the receipt automatically. When the archive was offline, the desktop recovered the receipt for change 1 on a later visit. Change 2 remained current. No second reference or job appeared. An outdated revision and a Substo record could not supply a name.

The automatic recovery run passed 35 focused checks with zero skips. Scoped strict TypeScript passed. Chrome used simulated sign-in, two test discussions, the application handlers and an isolated PostgreSQL receiver. No live discussion received a reference. A production receiver still needs to check the prior run and record the reference atomically. Ordinary T3 chat sends lack that guarantee.

## Server conditions

Apply the additive 20261221160000_dearbuild_routing_dispatch migration with the release. Preserve the binding table in every backup with the inbox, attempts and receipts. The immutable row stores digests, a public-key fingerprint and an expiry. It holds no message, session, raw discussion ID or reusable permission. A previous client can still read its attempt rows. Do not mix writers. An older client cannot validate a new signed receipt. Close the switch before rollback. Keep the table and restore with delivery closed until the complete signed history and grants are reconciled.

The application has no registered live destination. The normal T3 chat send cannot enforce the prior run at acceptance. Do not connect that operation. For a compatible private host, use registerRoutingDestination with three independently authenticated components.

1. Supply current purpose, coverage, ownership, work, receipt and eligibility evidence. Require metadata-only inspection. Expire the one-use choices and confirmations in one minute. Losing the process invalidates them.
2. Authorize the exact owner, project, assignment and confirmed purpose. Require a fresh history proof and a project cap of 1–100 per rolling 24 hours. The receiver must independently verify a send grant, the sender and the exact packet. The inspection grant alone is insufficient. In one atomic operation, consume the proof once, enforce the deadline, budget, current policy, assignment, target, idle state and expected prior run, then persist an immutable terminal result. Reject replay across restores. A read followed by a normal send cannot meet this contract.
3. Keep the receiver's signing key private. Sign routingReceiptBytes over dispatchDigest and the terminal result. For confirmation, return a new run ID. For permanent refusal, return a null run. Retain the public verifier for recovery after rotation. The archive may read a receipt only. A timeout, missing result or changed signature leaves the attempt uncertain. Do not resend.

The separate DEARBUILD_OWNER_ROUTING_WRITE_ENABLED switch defaults off. In the lookup pilot it also requires history, filing, its review key and routing reads. In the normal workspace it requires owner memory. Both require the original author and current owner authority. The exact filing POST uses the x-dearbuild-routing marker with value v1 and a separate strict body. Ordinary filing and preview do not submit a reference. A missing capability keeps existing advice available.

For a remote conditional receiver, the database commit precedes the single delivery call. A process loss before the call can leave a permanently uncertain attempt. This conservative policy prevents an automatic duplicate. Only a signed, matching terminal result can resolve that attempt through the new service. Neither the live deployment nor the Mac grant changed.

## PostgreSQL discussion host · 22 December 2026

A [transactional receiver](../../lib/build/routing-postgres.ts) can now accept a reference on a host that owns the actual discussion in the same PostgreSQL database. The native run, dispatch, attempt, proof consumption and signed result commit together. A rejection rolls back the transaction. An interrupted HTTP response can leave the browser unsure. Use **Find receipt**. Recovery reads the archive and verifies the signature against the original dispatch. A filing correction never transfers an earlier result.

**Availability.** This is an optional host package. The standard Estio migration list does not install it. The pilot has no enrolled discussion host. The Mac T3 send operation cannot participate in this transaction. Keep ordinary T3 sending disconnected.

### Host requirements

1. Apply the routing dispatch migration first. Install the [private schema](../../scripts/postgres/dearbuild-routing-receiver.sql) under a dedicated non-login owner. Use an isolated test database first. Check privileges on every role and schema. The installation refuses inherited default grants to other roles. Keep application roles separate from the database owner.
2. Use the [native PostgreSQL host](#native-library-discussions--28-december-2026) or implement both operations below in the protected dearbuild_host schema. Only the trusted owner of the wrapper functions may invoke them. Never permit untrusted object creation in that schema. Check the original session login. Give the dedicated sender only schema usage and execution of reserve and accept. Give the receipt reader only schema usage and execution of read_result. Do not grant application access to either table.
3. Enroll the operator-selected project, fresh random version 4 UUID generation, Ed25519 public key fingerprint and rolling daily limit. The row starts paused. Use a separate, trusted server process to hold the signing key. Keep past public keys for receipt recovery. Pass the same generation and private key to postgresRoutingReceiver. Pass only public keys to postgresRoutingArchive. Supply both adapters and independent readers to registerRoutingDestination. A host must check real authority before opening its gate.
4. Verify the actual host, revocation, restart, backup and receipt recovery before enabling any sender. Pausing the host blocks new accepts. Removing enrollment leaves past results readable by the authorized reader. Removing the application registration closes the owner route.

The host functions have these signatures.

```sql
dearbuild_host.reserve_reference(sender text, generation uuid, scope text)
  RETURNS TABLE(proof uuid, expires bigint)
dearbuild_host.append_reference(sender text, generation uuid, scope text, packet jsonb, requested_run uuid)
  RETURNS TABLE(run text)
```

Derive the scope with routingPermitDigest from verified facts. It covers the author, note, filing revision, purpose, assignment, policy, environment, worker, project, thread and last run. Check the complete owner and access history. A matching digest alone grants no permission. Reserve only one unconsumed proof for an unsent reference. Its Unix millisecond expiry must be within 60 seconds. Return no row if history is incomplete.

During append, lock the authorization and native discussion. Recheck the proof, scope, complete packet, expiry, current owner, work, policy, eligibility, assignment, idle status and expected previous run. Consume the proof once. Append only the structured reference with the requested new run ID. Return exactly that ID. Do not call a network service or queue a later send. Raise an error on any discrepancy. The server signs the proposed receipt before the database call. The archive exposes it only after commit.

### Native Library discussions · 28 December 2026

The [optional discussion schema](../../scripts/postgres/dearbuild-routing-host.sql) implements both operations. Use it only when PostgreSQL owns the discussion. Never copy a T3 thread into this schema to simulate delivery. A T3 turn can change outside the database transaction.

Apply the schema under the same dedicated owner as the receiver. Both packages start closed. They grant no application access. The sender and receipt reader use the receiver functions only. Keep the host tables and functions private. Reject installations with inherited grants.

The host needs two independent sources of authority.

- The discussion owner controls the current run, author, purpose, assignment, policy, environment, worker, profile and eligibility. All discussion writers must lock the same row. The initial state is busy and ineligible.
- A trusted issuer checks the original owner, session, work and complete unsent history. It records the approved scope digest, original event time, filing revision, thread, generation and sender login. Each permission lasts at most 60 seconds. Set `allowed` only after verification. Withdraw permission in the same transaction as revocation. Withdraw an expired permission before issuing a replacement. Never reset a consumed proof.

The receiver locks the permission and discussion. It recomputes the digest from the approved facts and checks each packet field. A changed destination or predecessor aborts the transaction. The new run contains a structured reference. The comment, goal and purpose text stay out of the run. The signed result and the new discussion head commit together. One event can create only one reference, even with a new permission after acceptance.

On PostgreSQL 17, [three competing confirmations](../../lib/build/routing-postgres.db.test.ts) produced one run. A changed packet with a matching dispatch failed against the original permission. An interruption after append left no attempt or run. [Two polls after restart](../../lib/build/routing-queue.db.test.ts) also produced one run. In [Chrome](../../app/%28main%29/dearbuild/routing-receipt.test.fixture.ts), a lost phone response recovered automatically or on a later desktop visit. A corrected filing retained the first receipt against the earlier revision.

The checks used simulated sign-in, a [test issuer](../../lib/build/test-fixtures/routing-host.test.fixture.ts) and disposable databases. A live host still requires independent authority, restricted roles, enrollment and recovery verification. No real discussion or private Library save ran. Neither edition had a confirmed project rule for this receiver. The [conditional delivery requirements](#server-conditions) remain in effect.

### Restore

Use the [private restore helper](../../scripts/postgres/dearbuild-restore.sh) on an isolated database. It restores the signed results and checks their dispatch bindings. It omits the enrollment and host schema. The host operator must independently restore the native discussion and reconcile all deliveries, including changes after the backup. Retain the old public keys. Verify each signature before accepting a receipt. Use a new generation only after reconciliation. Never infer unsent history from a missing row.

## Reproduction

Use an isolated PostgreSQL installation and local Chrome.

```zsh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 lib/build/routing-*.test.ts lib/build/{owner-lookup,review-note-association-api,review-guidance-http}.db.test.ts 'app/(main)/dearbuild/'{owner-lookup,routing-choice-journey,routing-clarification,review-note-filing}.browser.test.ts
```

The database journey uses simulated sign-in, receiver and issuer evidence. It checks the real private POST, competing confirmations, lost reply, correction, a PostgreSQL restart and dump restoration, invalid signatures, replaced sessions and receipt-only recovery. The browser cases use intercepted replies at phone and desktop widths. The older routing tests cover direct writes, historical attribution and the previous inbox contract. No test sends a live message.

The combined run passed all 209 tests with zero skips. Strict TypeScript passed for the 22 changed TypeScript files and their imports with a private generated client. This check covered the new routing controls, server and migration fixture. It was not a full application build.

### Transactional checks · 22 December 2026

The [PostgreSQL test](../../lib/build/routing-postgres.db.test.ts) uses the real private POST with simulated sign-in, a synthetic authorization source and a local discussion fixture. Three competing confirmations produced one native record. Changing the grant, prior run, policy, assignment, deadline or busy state stopped acceptance. An interruption after insertion rolled back both sides. The owner recovered the result after a restart and correction. The original note and Talk messages stayed unchanged. No job started.

The archive test copied a live test enrollment and one signed result into an isolated backup. The restore helper rejected missing table data. The complete restore retained the signature and original dispatch. A fresh client verified the receipt with the public key. The restored database had no enrollment, native discussion schema or receipt reader grants. The expected negative checks print “Unexpected routing grants” and “Missing DearBuild archive data”.

The combined routing run passed 210 checks at 8c739b18d with zero skips. The subsequent [browser checks](../../app/%28main%29/dearbuild/routing-clarification.browser.test.ts) cover direct receipt lookup, keyboard focus, revocation and an intervening filing change. The 44 browser checks overlap the earlier run. They passed at 390 and 1440 pixels where applicable. These tests use intercepted browser replies. No production service took part.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py lib/build/routing-*.test.ts lib/build/{owner-lookup,review-note-association-api,review-guidance-http}.db.test.ts 'app/(main)/dearbuild/'{owner-lookup,routing-choice-journey,routing-clarification,review-note-filing}.browser.test.ts
```

The final focused TypeScript check covered 213 files plus imports with a private Prisma client. It excluded instrumentation.ts. The separate migration rehearsal passed the empty, populated, repeated and restored cases on PostgreSQL 17.10. This included the existing pilot without an optional destination. Both Prisma clients retained the existing SetNull warning.

## Plan an unmatched request

**Owner workflow.** In Saved comments, open an Estio Library request. Select **Check delivery**, then **Preview routing**. If no discussion fits and planning is available, select **Draft a review plan**. The Home composer shows the confirmed feature. It starts with an empty field. Describe the change in words that T3 may receive. Select **Create plan**. The owner still reviews the plan and model choices before any edits. This action cannot request automatic implementation or a push.

The normal Ask AI draft remains separate. **Discard request** returns to it. After a lost reply, DearBuild looks for the original turn. If that check finds no plan, **Recheck routing** keeps the new wording in this tab. The check cannot submit the text or move it to a corrected filing. Select **Create plan** again only after a successful check.

**Admission.** The enrolled host supplies a private planning reader alongside the existing discussion readers. This is optional. No default enrollment exists. The [server](../../lib/build/routing-plan.ts) requires all these conditions.

- The original owner has an active session and the same membership. The latest filing is a request for the current confirmed feature revision. No delivery attempt exists.
- Independent evidence verifies no prior send and complete coverage with no open discussion. Missing evidence cannot establish an empty inventory. The local discussion and job checks must agree.
- The independent planning permission specifies review mode, an online worker, the current Build policy revision and a cap from 1 through 100. The project must be active. A recent compatible relay heartbeat must advertise task routes.
- No unresolved task for that Estio feature exists. The cap counts all first planning turns for the project over the previous 24 hours, including cancelled plans. It limits this entry point. Other Ask AI entry points keep their own admission rules.

The invitation lasts five minutes on one host. It binds the session, note, feature, filing revision and policy. A restart or replaced enrollment invalidates it. The server repeats admission under the project and ledger locks before queuing the plan. It checks the permission again before commit. An authorization failure leaves no queued turn. The invitation expires independently of the durable task.

The routing request carries the event ID. The chat request carries an opaque single-use invitation. The task record and relay prompt contain neither identifier. No code copies private prose, goals or an unsent Ask AI draft to the new request. T3 can receive the owner's new text and approved guidance for the feature. A new task does not record delivery of the original observation. The task remains independent of later filing changes.

**Verification.** The [390 px Chrome journey](../../app/%28main%29/dearbuild/owner-task-filing.browser.test.ts) uses the real private handlers and disposable PostgreSQL. It checks a changed policy, paused project, missing authority, incomplete coverage, a new discussion, replay, two concurrent requests with different wording, the daily cap and lost response recovery. It also checks that an expired permission keeps the draft and requires a separate submission after renewal. Authentication, enrollment evidence and the Mac relay are simulated. No live discussion or model is involved.

### Check open work from a filing

Use [Check work and releases](../2026-12-22-dearbuild/library-feature-work.md) under **Review filing**. The first page shows the current owner's linked feature tasks. A planning check also accounts for other owners without exposing their tasks. A task waiting for publication blocks another plan for that feature. A release must include its commit before this check clears. The delivery record stays separate.

A confirmed stop of the recorded T3 run clears the hold on a new plan. A request to stop or a reply for a different run still blocks planning. An undelivered first request stays in **Chats**. It leaves the open Product list if it was blocked before dispatch or expired after two minutes without a claim.

A new plan still needs a fresh review and submission. At submission the server waits for any competing Mac claim on a queued first request for the feature. It checks the queue again, even if the new request uses different words. The previous request still counts against the daily limit. See the [Library verification record](../2026-12-22-dearbuild/library-feature-work.md#stopped-and-expired-requests).

## Watch a busy discussion

After choosing a purpose, select **Watch for availability** if the selected discussion is busy. DearBuild checks the discussion every 15 seconds for up to three minutes. A check must finish before the next timer starts. Select **Stop checking** to stop. Hiding the tab or leaving the view stops the timer. Closing the page leaves no background delivery task.

Each check repeats the private comparison for the selected purpose. It uses a single-use choice that expires after 60 seconds. A change to the owner, assignment, confirmed purpose, filing, run or evidence can require a new comparison. A pending question or missing response stops the watch. The check cannot choose a different discussion, turn a busy reply into a delivery receipt or authorize a send.

A ready reply can offer **Confirm and queue reference**. The watch itself grants no delivery permission. The receiver checks the destination again. This foreground watch cannot deliver while the owner is away. No production host is enrolled.

## Queue one reference when free

**Saved comments → Check delivery → Preview routing** can offer two actions for a busy discussion. **Watch for availability** only checks status. **Queue when free** permits one reference to the selected discussion for ten minutes. Leaving the page does not cancel the second action. There is no automatic conversion from watching to queuing.

Use **Check delivery** after reopening the original comment. A waiting instruction shows the filing revision and local deadline. Use **Preview routing** and **Cancel queued reference** to withdraw that instruction. Cancellation and acceptance take the same database lock. A lost response requires another status check. A late cancellation cannot retract a completed delivery or affect a replacement. **Find receipt** checks an actual attempt. A wait alone creates no attempt.

The instruction contains the owner and event identifiers, filing revision, discussion identifier, enrollment generation, deadline and digests of the session, authority and destination. The server signs this record. Neither the browser session token nor the private comment, goal or purpose text enters the queue. The discussion receives only a Library reference. The reference does not approve any work.

### Host requirements

1. Install [the optional queue extension](../../scripts/postgres/dearbuild-routing-queue.sql) after the receiver. Use the same private schema owner. This is separate from application migrations. The script grants no application privileges.
2. Keep the receiver's sender and receipt permissions separate. The trusted queue process needs schema usage and execution of `wait_window`, `waiting`, `wait_once`, `end_wait` and `wait_summary`. Grant no direct access to private destination tables. The ordinary receipt reader does not need these functions.
3. Supply the original PostgreSQL receiver and the matching private signing key in `queue.signing` when calling `registerRoutingDestination`. Supply `queue.active` from an independent, current session authority. Check the original owner ID and the digest from `sessionDigest` on every call. Return false on missing, stale or revoked authority. A running process or a previous login is insufficient. The receiver still needs independent authorization at acceptance.
4. Keep the registered host running. It checks up to 100 instructions every 15 seconds. The sender checks the rolling daily limit for new instructions and again for actual attempts. A busy result leaves the instruction pending. Failed checks stop it. A new enrollment generation ignores old instructions. The filtered database restore preserves signed delivery results and drops pending consent.
5. Check every issuer, role and generation on the intended host before activation. Ordinary T3 sends cannot compare the previous run and append atomically. Production has no active queue enrollment.

The [worker](../../lib/build/routing-queue.ts) rechecks the owner, filing, selection, proof of no earlier delivery, discussion purpose, assignment, policy, budget and current availability. It takes the project and ledger locks before the final comparison. It commits the attempt, reference, signed result and completion together. Errors roll back the transaction. A missed poll or unavailable host cannot extend the signed deadline.

### Local queue checks · 22 December 2026

The [PostgreSQL test](../../lib/build/routing-queue.db.test.ts) exercises the private handlers with a synthetic owner and host. It checks expiry, a mismatched watch token, an earlier immediate confirmation from another tab, withdrawal during inspection, a missing metadata response, pause, purpose replacement and session revocation. A metadata read has five seconds to finish. The timer never races a write. The test reconnects after a database restart and registers the host again. Two simultaneous polls produce one reference. Receipt recovery creates one confirmed record. The original observation remains unchanged. No Build job starts.

A restricted test role can use the queue functions with no direct table privileges. The handler test itself uses the fixture database login. The [restore test](../../lib/build/routing-postgres.db.test.ts) keeps a signed result and removes all queued instructions. The [browser checks](../../app/%28main%29/dearbuild/routing-clarification.browser.test.ts) cover cancellation, lost replies, recovery and access denial with intercepted HTTP. Tests use disposable databases and offline Chrome. No real T3 discussion, production login or live role was tested.
