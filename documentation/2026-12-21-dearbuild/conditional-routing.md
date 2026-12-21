# Delivery of one Library request

In Saved comments, open the original, choose **Check delivery**, then **Preview routing**. Choose the intended result. **Confirm and queue reference** authorizes one reference. It does not disclose the comment or goal. It starts no work. **Find receipt** only checks the earlier destination. A correction cannot transfer an earlier receipt to a new filing.

## Server conditions

Apply the additive 20261221160000_dearbuild_routing_dispatch migration with the release. Preserve the binding table in every backup with the inbox, attempts and receipts. The immutable row stores digests, a public-key fingerprint and an expiry. It holds no message, session, raw discussion ID or reusable permission. A previous client can still read its attempt rows. Do not mix writers. An older client cannot validate a new signed receipt. Close the switch before rollback. Keep the table and restore with delivery closed until the complete signed history and grants are reconciled.

The application has no registered live destination. The normal T3 chat send cannot enforce the prior run at acceptance. Do not connect that operation. For a compatible private host, use registerRoutingDestination with three independently authenticated components.

1. Supply current purpose, coverage, ownership, work, receipt and eligibility evidence. Require metadata-only inspection. Expire the one-use choices and confirmations in one minute. Losing the process invalidates them.
2. Authorize the exact owner, project, assignment and confirmed purpose. Require a fresh history proof and a project cap of 1–100 per rolling 24 hours. The receiver must independently verify a send grant, the sender and the exact packet. The inspection grant alone is insufficient. In one atomic operation, consume the proof once, enforce the deadline, budget, current policy, assignment, target, idle state and expected prior run, then persist an immutable terminal result. Reject replay across restores. A read followed by a normal send cannot meet this contract.
3. Keep the receiver's signing key private. Sign routingReceiptBytes over dispatchDigest and the terminal result. For confirmation, return a new run ID. For permanent refusal, return a null run. Retain the public verifier for recovery after rotation. The archive may read a receipt only. A timeout, missing result or changed signature leaves the attempt uncertain. Do not resend.

The separate DEARBUILD_OWNER_ROUTING_WRITE_ENABLED switch defaults off. In the lookup pilot it also requires history, filing, its review key and routing reads. In the normal workspace it requires owner memory. Both require the original author and current owner authority. The exact filing POST uses the x-dearbuild-routing marker with value v1 and a separate strict body. Ordinary filing and preview do not submit a reference. A missing capability keeps existing advice available.

The database commit precedes the single delivery call. A process loss before the call can leave a permanently uncertain attempt. This conservative policy prevents an automatic duplicate. Only a signed, matching terminal result can resolve that attempt through the new service. Neither the live deployment nor the Mac grant changed.

## Reproduction

Use an isolated PostgreSQL installation and local Chrome.

```zsh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 lib/build/routing-*.test.ts lib/build/{owner-lookup,review-note-association-api,review-guidance-http}.db.test.ts 'app/(main)/dearbuild/'{owner-lookup,routing-choice-journey,routing-clarification,review-note-filing}.browser.test.ts
```

The database journey uses simulated sign-in, receiver and issuer evidence. It checks the real private POST, competing confirmations, lost reply, correction, a PostgreSQL restart and dump restoration, invalid signatures, replaced sessions and receipt-only recovery. The browser cases use intercepted replies at phone and desktop widths. The older routing tests cover direct writes, historical attribution and the previous inbox contract. No test sends a live message.

The combined run passed all 209 tests with zero skips. Strict TypeScript passed for the 22 changed TypeScript files and their imports with a private generated client. This check covered the new routing controls, server and migration fixture. It was not a full application build.
