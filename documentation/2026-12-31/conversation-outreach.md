# Conversation restrictions · 31 December 2026

## Scope and evidence

Phase S uses the edition rules in [Conversations](../conversations-editions.md#dearbuild-sources). Estio can send through connected channels. Substo stays copy-only. The accepted Estio rule is `direct-rule-6e60f174-c3de-445d-b7ea-591d6e4ae1fe` v2. The Substo rule is `direct-rule-2e2ab752-feb1-44c1-b07e-502b4d129b8b` v2. The corresponding original sources are in that document. DearBuild returned no confirmed subject match for either edition.

At `2af6cc13a`, the selector missed “Please stop emailing me. My account is broken.” It treated a refusal of a quote as a general stop. The planner checked five contact tags only when the policy enabled that check. A scheduled review flag did not stop a worker from sending.

## Decisions and limits

- [The parser](../../lib/conversations/outreach.ts) recognizes English phrases. Email, SMS, calls and WhatsApp have separate scopes. A broad stop covers them all. A channel restriction cannot authorize a different channel. The WhatsApp failure fallback checks both channels. Unknown destinations with a restriction require review.
- A request to remove a phone number from an SMS list holds SMS. A request to remove a number without a clear channel stays on hold across channels. The parser distinguishes a narrowly attributed customer quote in a setup question from the sender’s own instruction. A separate direct stop still applies. An existing restriction remains in force even if the original text would now be classified differently.
- A declined quote suppresses quote text and follow-ups whose purpose cannot be verified. Staff can review a separate support request. An explicit channel or broad stop still blocks delivery. The parser cannot determine every intent, language, quotation, forwarded message or attachment. It can miss unusual wording and hold ambiguous requests.
- [The server check](../../lib/conversations/outreach-guard.ts) checks the active conversation and workspace, contact tags, and inbound subjects and bodies. It excludes private evidence, notes, pending drafts and failed messages. It reads all matching history in pages of 200. This can add latency on long threads. The check runs independently of optional writing rules.
- Each check reconciles old and late inbound messages. [The migration](../../prisma/migrations/20261231090000_conversation_outreach_restrictions/migration.sql) adds a record per workspace, contact, source message and scope. Records contain a reason and event time. The table stores no message body. Replays cannot replace a recorded decision. Later messages never grant permission. The migration makes no bulk changes to consent.
- The current schema permits one thread per contact in a workspace at a time. Both inbox purge actions reconcile remaining evidence before deletion. The same transaction checks assignment and deletion eligibility. Records survive thread recreation. Deleting the contact cascades its records. Missing historical data, destructive maintenance outside these actions and unsupported external systems are outside this guarantee.
- This change provides no permission restoration action. Keep holds in place pending an approved review process. Explicit resolution requires an authorized reviewer, evidence and a timestamp. Provider limits and existing contact tags still apply.

## Delivery and recovery

[Scheduled messages](../../lib/conversations/scheduled-messages.ts) support WhatsApp and Android SMS. Direct email uses GHL. Each existing pending job must pass the guard on claim. A restriction changes a schedule to `held` with a review reason. An expired schedule claim also requires review. The handoff state is `queued`. Check the linked message for actual delivery.

WhatsApp rechecks before calling the adapter and after loading credentials or a bridge session. Android SMS checks at worker claim and device polling. The gateway issues a payload once. A missing acknowledgement becomes `delivery_unconfirmed`. A later confirmed result can settle it. A committed provider handoff cannot be recalled. A restriction committed after the final check can race the provider call.

New staff sends carry the operator identity. Older WhatsApp staff jobs and scheduled jobs without a verifiable approver require review. Legacy SMS jobs without a saved user can only verify the current contact, phone, device and restrictions. Check pending legacy work before rollout.

The GHL email logger cannot retry via the send endpoint. The provider outbox disables non-email mirrors without a logging-only endpoint. At baseline that path used an undefined location. The separate legacy WhatsApp sync worker must verify its original message and remote contact before using the send endpoint.

### Release and rollback

1. Deploy the adoption tip only. Its SQL function returns false. The new processes check current messages and tags without writing restriction records. They pause permanent deletion. The preceding release still has its original behaviour during drain. Do not declare protection active yet.
2. Require normal post-drain acceptance. Verify retirement of both previous processes, scheduled dispatch requests, queue consumers and any in-flight device handoffs. Do not clear locks, release uncertain messages or resend them. Defer activation on unknown state. A pre-activation rollback retains the original service behaviour.
3. Deploy the activation migration only after the above checks. Both slots read the database gate on each check without caching. They persist restrictions and recheck before handoff. A failed gate read holds the operation. Only now can guarded deletion resume.
4. After activation, roll traffic back only to the adoption build or a newer guarded revision. Preserve both the function and table. Never revert activation or deploy a pre-adoption sender. If neither guarded slot is healthy, keep dispatch paused and repair forward.

The socket-only PostgreSQL test switches the gate during a WhatsApp credential read. The original process then retries after source removal and reconnect. It also checks a missing gate. All three prohibited calls must stay out of the provider stub.

## Local verification

Run `bash scripts/test-conversation-outreach.sh` with local PostgreSQL tools. It creates a private socket-only cluster and removes it on exit. The test applies the migration to a schema without the new table. It exercises more than 200 messages, an unrelated contact, Substo, permanent deletion, lost assignment, replay after resolution and a fresh database connection.

A fixture trigger adds an opt-out inside the scheduled claim. The Android route test checks concurrent polls, a claimed message, a failed retry and an existing acknowledgement. The WhatsApp test inserts a broad stop during credential lookup. The allowed control reaches a fetch stub once. The blocked attempts reach it zero times.

Run `NODE_ENV=test DATABASE_URL=postgresql://localhost:1/conversations_fixture node_modules/.bin/tsx --test lib/conversations/outreach.test.ts lib/ai/runtime/interactive-routing.test.ts` for direct send, parser, logging fallback and planner checks. Tests use synthetic data. No live provider, paid model, production database or real phone was used.

## Pilot follow-up

A polite mailing-list removal incorrectly recorded a full-contact hold. The parser now evaluates the object of the removal request. New email-only requests leave other channels unchanged. The disposable PostgreSQL test checks all three channels. No stored holds were removed. Review older records individually before any permission change.

A held message can include a separate service request. Next steps now identifies tracking and account issues for internal review while the hold remains in force. It supplies no draft or alternative channel.

Estio recorded `direct-rule-6cd87bb1-2126-4f4c-8606-b4eecbe1bf33` v2 and `direct-original-6cd87bb1-2126-4f4c-8606-b4eecbe1bf33` v1. Substo recorded `direct-rule-a6f71c04-231a-4aef-96d8-2a69bba8eb48` v2 and `direct-original-a6f71c04-231a-4aef-96d8-2a69bba8eb48` v1.

### Multiple channels

Rechecks now include comma-separated channels and a broad request with an example channel. New observations add scopes to existing evidence by source and channel. Existing restrictions remain in place. The database test checks separate email, SMS and WhatsApp holds and allows an unrelated phone check. The independent regrade passed 48 synthetic channel checks.

Estio recorded `direct-rule-35187386-9626-4dd4-9fb1-855085670f8e` v2 and `direct-original-35187386-9626-4dd4-9fb1-855085670f8e` v1. Substo recorded `direct-rule-9c10fd88-640e-440d-a5f4-2a3398b5e485` v2 and `direct-original-9c10fd88-640e-440d-a5f4-2a3398b5e485` v1.

### Activation evidence

The keeper accepted adoption at `0b3e7b0766` after two samples. The previous dispatch processes and clients had retired. No queued dispatch or active handoff remained. Eleven old unconfirmed WhatsApp outcomes stayed untouched. Activation at `d828ed6744` passed two samples with enforcement active and no unfinished migrations. Both signed-in Conversations routes loaded. Preserve the active gate on rollback.

Estio recorded `direct-rule-91456266-8af1-4938-b0fb-afcf13547b93` v2 and `direct-original-91456266-8af1-4938-b0fb-afcf13547b93` v1. Substo recorded `direct-rule-212e323a-a467-4d8c-ab1a-ccd28775f498` v2 and `direct-original-212e323a-a467-4d8c-ab1a-ccd28775f498` v1.
