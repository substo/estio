# Durable Library guidance evidence · 3.5f4c4 and 3.5f4c5

Local candidate on `t3/durable-guidance-evidence` from `839823c92ec148b762f5bfaa279467dd82ff105a`. **Keep entry disconnected.** This change provides no application caller, endpoint, live login, key material, switch or production grant.

## Original submission

The [sharing service](../../lib/build/review-guidance.ts) now uses a dedicated client for the existing owner and ledger transaction. The sharing preview binds the original Clerk identity, complete capture and filing prefix. The owner must confirm the same project copy and current comparison under the original authority and admission checks.

Feedback, draft, consent and one private original commit together. The service verifies the retained original before commit and during exact submission receipt lookup. An insert failure or final denial aborts all four writes. A later receipt check cannot create a missing original.

The [migration](../../prisma/migrations/20261220070000_dearbuild_guidance_evidence/migration.sql) adds three append-only tables in `guidance_evidence`. Row security starts with no policies. The migration removes default grants and creates no runtime roles. The application schemas and generated clients stay unchanged.

- `original` references the exact project and consent. It retains the submission UUID and the original feature name, purpose and app. The feedback source contains only a hash of the UUID. The live feature can change.
- A keyed comparison digest covers the complete page and candidate identities, including confirmation history. The signed filing includes the existing comparison digest for inventory, choices, page and directed links.
- A separate HMAC authenticates the comparison digest, owner scope, Clerk identity, exact reviewed copy, capture, complete filing prefix, consent and both original Product events. It includes every original timestamp and position. The service orders object keys, preserves array order and encodes bigint positions as decimal strings.
- No second copy of the observation, goal, filing reasons, outcome, feedback or proposal enters these tables. They contain no raw Clerk ID, session, approval reason or credential. Keep private records, identifiers, commands, proofs and key material out of public responses, search, logs, traces and prompts. The internal review still needs its exact display and selectors. The owner must omit confidential details from all project-visible text.

The [review service](../../lib/build/review-guidance-owner.ts) first authorizes the original owner. It locates consent by project, observation, filing revision, author, edition and draft. It verifies the immutable rows and retained fields against the original seal. It replays the full journal and checks every use of both records. Missing evidence, an unknown signing key or altered history blocks verification. Never infer consent from existing rows. Never sign a historical submission during recovery.

New decisions require the latest filed request, exact original feature and entire current comparison. A correction or removal blocks both outcomes. The original owner can still recover a committed receipt after correction, removal, rename, a session change or fresh admission.

## Single-use review

The [proof service](../../lib/build/review-guidance-evidence.ts) uses its own authenticated Prisma pool. The [approval admission lock](guidance-admission.md) stays on the reviewer transaction. The proof tables take no locks on the open decision or journal.

1. Preview inserts one `issuance` under an independent review UUID. The signed proof covers database time, the original seal, exact display and decision command. A separate signed value binds the session, authority versions and admission generation.
2. Require the owner's explicit confirmation. Check the original again. Match the entire display and current authority. The proof login inserts a signed `claim` from the exact unexpired issuance. A unique event key permits one winner. The database clock permits claims for ten minutes from issuance. Future timestamps fail.
3. Commit the claim independently before the restricted decision operation. Verify the journal, receipt, retained original and claim again before decision commit. A failed decision leaves the claim consumed. Require a fresh preview and explicit confirmation if no committed receipt exists.
4. After an uncertain reply, reauthorize and use `recover` with the original display. Never automatically repeat a confirmation. Recovery verifies the signed issuance and claim, exact committed review, digest and private receipt. It cannot call the decision function or issue another proof. An exact repeated confirmation after commit follows the same read-only path. Return only the review event ID, original database time and saved status.

Supply independent random 32-byte secret keys for sharing references, originals and review proofs. The last two use separate key rings. Give each new key a unique ID. Move previous keys to `verifyOnly` when rotating. Retired proof keys cannot claim pending previews. They can verify exact committed receipts after the claim deadline. Retain original verification keys for the lifetime of the linked evidence. Retain proof verification keys for the recovery window. Removing a key prevents verification. Never reuse IDs or give these secrets to a client. No automatic key provisioning or deletion runs here.

## Isolation and recovery

The [sharing fixture](../../lib/build/review-guidance.test.fixture.ts) and [approval fixture](../../lib/build/review-guidance-admission.test.fixture.ts) grant access only inside disposable PostgreSQL.

| Login | Private evidence access | Other fixture access |
| --- | --- | --- |
| `estio_guidance_share` | Select and insert originals | Read the comparison and owner data. Append Product events and consent. Inert test columns allow row locks. |
| `estio_guidance_review` | Select originals | Use the existing approval reader, owner lock helpers and restricted decision operation. |
| `estio_guidance_proof` | Select and insert issuances and claims | No Product, account, capture or decision access. |

The migration grants none of these rights. Audit actual owners, policies, memberships, grants, default privileges, triggers, signing keys and backup access before any connection. The test logins can read multiple synthetic records. Do not copy fixture privileges or test lock columns into production.

Keep writers drained during rollback or restore. Preserve all three private tables with the same consistent backup as the public histories. A restore filtered to public and studio omits this schema and the release gate. In isolation, check that the private schema is absent. Create the empty schema under its verified owner before restoring its objects and data from the same archive. Restore no open admission state. Recreate the [closed gate and reader](guidance-admission.md). Review every policy and effective grant before restoring any access. Reconcile all submissions, claims and accepted events against trusted evidence. Keep entry closed on any gap. A database rollback can lose committed claims. Require fresh admission and invalidate old pending proofs. Never combine private and public records from different backups.

Follow the [review storage restrictions](guidance-review-storage.md#restore-and-release-conditions). Existing readers can display older unsupported approvals. This change cannot authenticate those records retroactively. A privileged rewrite of the database, compromised keys or a missing backup requires independent reconciliation. Retention, purge, real sign-in, actual backup coverage and production role separation remain unverified. The [private entry tests](guidance-entry.md) now cover sharing admission, pending lookup and receipt recovery. The owner interface remains separate.

## Local checks

Follow the [isolated archive procedure](../2026-12-19-dearbuild/combined-checks.md) and [five-client instructions](guidance-consent-storage.md#local-checks). Check `python3 scripts/local-heavy-work.py status` first. Run the isolated script through `python3 scripts/local-heavy-work.py run typecheck`. Use a staged archive, empty home, blocked fetch, dummy URLs, private Prisma packages and exit cleanup. Check every schema, sole generator, package and output path before each validation and generation.

Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients`. Include the [review storage suites](guidance-review-storage.md#private-verification), [admission suites](publication-admission.md#local-checks), [owner tests](../../lib/build/review-guidance-owner.db.test.ts) and `lib/build/agent-briefing.db.test.ts`. Include `lib/build/review-guidance*.ts` in strict TypeScript with no emit or incremental output. Run offline tests serially with a 90-second timeout and require zero skips.

The [process fixture](../../lib/build/review-guidance-process.test.fixture.ts) runs one request per new Node process. Only the synthetic keys, test socket, session selector, release and request cross the process boundary. It reads no parent snapshots or proof cache. The test simulates Clerk and Next request state. It uses no live credentials, shared database, agent, provider, worker, full build or deployment.

### Results

Staged code tree `e737204e898e91eac1c429256a12179ccaf55902` passed **352 tests with zero failures and zero skips**, strict focused TypeScript and Git whitespace checks. Only this report was added afterward.

- PostgreSQL 17.10 ran on private Unix sockets. All five private Prisma clients passed validation and generation with the pre-existing unrelated `SetNull` warning. The migration drill passed empty, populated, repeated, forced failure, full and filtered restore cases, old client access checks and the Prisma Build schema comparison.
- A failure at each of the four submission inserts left no partial record. The restricted services rejected missing and altered evidence. A valid signed issuance with a simulated age over ten minutes could not claim. Parallel issuance and claim each produced one winner.
- A new process reopened a real submission. A new process could not reuse a claim after decision rollback. Separate processes confirmed the same dismissal concurrently. One discarded its reply. Another recovered the same receipt. A release closure withheld the acceptance reply after commit. A fresh process recovered it under a new authorized session.
- Correction, removal, rename, revocation, key rotation, PostgreSQL restart and filtered restore exercised the recovery boundary. After restoring public and studio alone, even fresh admission could not restore approval access. The matching private archive restored both receipts. Tampering with the original capture, filing prefix, consent, issuance or claim blocked recovery after correction.
- The Estio briefing retained exactly the accepted decision, reason, decision revision 2 and feedback revision 1. It excluded the dismissed rule and private evidence. Substo received neither decision.

## Combined verification

Local candidate `30670b9d` includes the evidence service from `232a6008` and the [two-slot runtime changes](serving-review-runtime.md) from `150310dc`. All 308 tests in the integration selection passed with zero skips. The selection extended the [approval admission suites](guidance-admission.md) with grant, authority, host gate, note storage, association storage, history and the [capture and reopen journey](capture-reopen.md). The runtime suite ran separately and overlaps this selection.

All five private clients passed validation and generation with the existing `SetNull` warning. The migration rehearsal passed on empty, populated, repeated and restored fixtures. The filtered restore excluded the private schema as expected. The owner test recovered both decision receipts after restoring the matching private evidence and reopening admission. The Estio briefing preserved both citations and excluded private evidence. The browser test reopened the original and located the control.

Strict TypeScript passed across 384 DearBuild and Form inputs and their imports. The compiler used a 3 GiB heap limit. Checks used isolated clients, disposable PostgreSQL and simulated authorization. Production permissions, key custody and backup coverage remain unverified.
