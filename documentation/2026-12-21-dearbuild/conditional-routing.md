# Delivery of one Library request

In Saved comments, open the original, choose **Check delivery**, then **Preview routing**. Choose the intended result. **Confirm and queue reference** authorizes one reference. It does not disclose the comment or goal. It starts no work. After a queued request or missing reply, choose **Find receipt** directly. This checks only the original destination. DearBuild reads the current filing and delivery history before displaying confirmation. A correction cannot transfer an earlier receipt to a new filing.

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
2. Implement the two operations below in the protected dearbuild_host schema. Only the trusted owner of the wrapper functions may invoke them. Never permit untrusted object creation in that schema. Check the original session login. Give the dedicated sender only schema usage and execution of reserve and accept. Give the receipt reader only schema usage and execution of read_result. Do not grant application access to either table.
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

The [PostgreSQL test](../../lib/build/routing-postgres.db.test.ts) uses the real private POST with simulated sign-in, a synthetic authorization source and a [local discussion fixture](../../lib/build/test-fixtures/routing-host.sql). Three competing confirmations produced one native record. Changing the grant, prior run, policy, assignment, deadline or busy state stopped acceptance. An interruption after insertion rolled back both sides. The owner recovered the result after a restart and correction. The original note and Talk messages stayed unchanged. No job started.

The archive test copied a live test enrollment and one signed result into an isolated backup. The restore helper rejected missing table data. The complete restore retained the signature and original dispatch. A fresh client verified the receipt with the public key. The restored database had no enrollment, native discussion schema or receipt reader grants. The expected negative checks print “Unexpected routing grants” and “Missing DearBuild archive data”.

The combined routing run passed 210 checks at 8c739b18d with zero skips. The subsequent [browser checks](../../app/%28main%29/dearbuild/routing-clarification.browser.test.ts) cover direct receipt lookup, keyboard focus, revocation and an intervening filing change. The 44 browser checks overlap the earlier run. They passed at 390 and 1440 pixels where applicable. These tests use intercepted browser replies. No production service took part.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py lib/build/routing-*.test.ts lib/build/{owner-lookup,review-note-association-api,review-guidance-http}.db.test.ts 'app/(main)/dearbuild/'{owner-lookup,routing-choice-journey,routing-clarification,review-note-filing}.browser.test.ts
```

The final focused TypeScript check covered 213 files plus imports with a private Prisma client. It excluded instrumentation.ts. The separate migration rehearsal passed the empty, populated, repeated and restored cases on PostgreSQL 17.10. This included the existing pilot without an optional destination. Both Prisma clients retained the existing SetNull warning.
