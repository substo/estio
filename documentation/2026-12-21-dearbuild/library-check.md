# Library behavior checks for owners and coding agents

This candidate can attach one dated import check to the approved decision and feedback in an owner chat. It does not import a video, issue a decision, authorize a check or change the Playbook. No production evidence has been issued.

## Owner comparison

In Product, open **Import video** for one edition. Choose **Compare rule and result** beside the approved decision. The same disclosure appears in a matching unsent preview and in a conversation that used the evidence. It shows duplicate imports, human notes and request retries separately. An unspecified preference cannot create a conflict. The release and test identifiers refer to one dated sample.

Use **Refresh overview** to check the current evidence again. A new read after withdrawal, replacement of the rule or a release switch withholds the old observation. The open view does not monitor the deployment. Historical answers retain the sample that applied to that answer.

The private lookup browser requests the optional projection with `x-dearbuild-library-read: v1` for overview and preview only. Existing clients receive the original shape. New clients can read the original shape from an older server. No endpoint receives signing keys from the browser. The reader requires the exact feature, revision, edition, scope, approved text and both citations. The browser independently checks the pair and rejects ambiguous or malformed envelopes.

The [phone and desktop test](../../app/%28main%29/dearbuild/owner-library-sample.browser.test.ts) uses simulated sign-in, a private PostgreSQL database, temporary signing keys and the real owner handlers. It checks advisory preview, explicit selection, preserved drafts, changed publication, delayed replies and sign-out. The database snapshots match before and after the reads. The [handler tests](../../lib/build/library-check.db.test.ts) include replacement at the same Product revision. No live behavior or operator trust is established.

Candidate `1b7c3173d` passed 175 checks with zero skips. They included the owner comparison, older response shapes, phone and desktop lookup, chat tasks, relay recovery and publication history. Focused TypeScript passed for 198 changed files and their imports. Two older browser tests expected no negotiation header. They now check the exact headers on every request, including the unchanged alias and history reads.

## Evidence contract

- Use two independent Ed25519 signers. The owner maps an approved decision to each criterion. A test operator records a separately authorized measurement. Keep both private keys away from the application. Neither signer can supply the other statement.
- An operator selects the public verification keys in DEARBUILD_CRITERIA_PUBLIC_KEY and DEARBUILD_TEST_PUBLIC_KEY. Each value is canonical base64url of the DER SubjectPublicKeyInfo. Use DEARBUILD_LIBRARY_CHECKS_ENABLED=1 only in a verified environment.
- Write the selected bundle to /home/martin/.deploy-state/dearbuild-checks/estio.json or substo.json. Use an atomic replacement, a private directory and a regular read-only file. Keep the application account unable to modify that directory. Archive prior observations outside this read path.
- Follow the [strict field order](../../lib/build/library-proof.ts) and [executable fixture](../../lib/build/library-check.db.test.ts). Each signature covers its own compact UTF-8 JSON statement. Encode signatures as base64url without padding. Use no extra whitespace or newline. The bundle limit is 8 KiB.
- Bind criteria to the exact approved text digest, subject revision, decision, source feedback, project and edition. Use unspecified when the decision does not specify a rule. Never derive owner approval from observed behavior.
- Record the initial import, a second request for the same URL and a repeat of that request key. Use isolated data and check exact source identities, counts, unchanged human notes and retry rows. Exclude customer content, links, screenshots, secrets and personal information. A check on one edition says nothing about another.
- Require the complete publication identity, including slot and publication time. Check freshness within 24 hours. Select the same feature and one current approved decision with the same feedback. Missing evidence leaves behavior unknown.
- A signed statement identifies its issuer. The issuer must independently check the test and serving environment. A file alone cannot prove execution. The measured result applies at the stated time. Do not equate it with continuous behavior.

A separately enrolled [first coding prompt](first-question-evidence.md) can use the same observation when the owner authorizes that exact version. A read of Product or a conversation in Ask AI does not grant this permission.

## Failure and recovery

A difference sends even an autonomous plan to the owner for review. Automatic push stays off. A changed or removed check invalidates a plan that depends on it. Earlier answers keep their dated sample. Remove the active file or withdraw the verification key to stop new use. Test a new issuance after key rotation. Do not replay an old observation after rollback.

The private PostgreSQL rehearsal signs both statements with temporary keys. It tests tampering, expiry, edition isolation, rollback, exact pairing, duplicate submission, owner review and withdrawal. No Studio or T3 operation runs.

## Prepare and verify an observation offline

The [preparation tool](../../scripts/build/library-proof.ts) reads one JSON object from standard input. It emits compact UTF-8 bytes without a newline. It does not sign, publish, activate the feature or contact a service. Keep the inputs on each signer's separate machine. Never give either private key to the tool or the app.

1. Use the [example inputs](../../scripts/build/library-proof.test.ts) to check the required fields. Confirm the exact approved statement, feature revision, edition and source feedback. Use the criteria command on the owner's machine. The tool replaces the approved text with its digest. Review and sign the exact output separately with the owner key.
2. On the operator's machine, use one authorized isolated test location. Confirm its release independently. Start with one source with saved notes. Capture the original after saving the notes. Repeat the URL with a fresh request key. Retry that request with the same key. Calculate SHA-256 digests consistently across these three observations. Include all source identities, note contents and record versions in the ordered row digest. Use no customer data. A local fixture cannot attest a serving release.
3. Use the observation command. Review the derived source count, original identity check, notes result and retry result. Sign those exact bytes with the independent test key. The output excludes all input row digests.
4. Assemble the two public statements and detached base64url signatures. Supply the expected release and edition independently. Set the two public verification keys. Use the assemble command. It verifies both signatures with the same code as the serving reader. Only install a successful output after separate operational authorization. A rejected request emits no bundle.

```sh
umask 077
node --import tsx scripts/build/library-proof.ts criteria < approved.json > criteria.json
node --import tsx scripts/build/library-proof.ts observation < measured.json > observation.json
node --import tsx scripts/build/library-proof.ts assemble < signed.json > candidate.json
```

The [test](../../scripts/build/library-proof.test.ts) uses temporary keys. It checks valid signatures, an incorrect signer, conflicting editions, repeated fields, inconsistent source rows and changed retries.

## Find a difference on Home · 22 December 2026

**Needs you** can show that a dated Library import test differed from an approved rule. Select **Check Estio result** or **Check Substo result**. Product opens the matching feature and edition. It reads the current overview again, even if the same feature was open earlier. Expand **Compare rule and result** to see the individual criteria. A withdrawn or replaced observation can disappear. An absent observation does not establish a match.

The prompt stays in the browser. The shortcut does not submit it. It cannot change a rule, record feedback or start an edit. Return to Home to check for new differences. The dashboard does not monitor the release while idle.

The Home reader uses the same optional header as Product. Other panel views and older callers retain their original responses. The server checks the two signatures, serving publication and exact rule with its feedback citation. It requires the same evidence version after the Product read. It sends at most one shortcut per requested edition. A shortcut contains the feature ID, revision, edition and test date. It contains no feedback, decision text, test payload, signer details or model instructions.

The [Home test](../../app/%28main%29/dearbuild/owner-library-difference.browser.test.ts) runs at 390 and 1440 pixels. It opens a difference by keyboard, returns to Home, changes the publication and opens the same feature again. The previous comparison disappears. The test checks the draft, keyboard focus, revocation and unchanged database records. The [handler test](../../lib/build/library-check.db.test.ts) also checks an agreeing result, a tampered observation, old clients, edition boundaries and replacement of a decision at the same feature revision.

The server needs independently signed evidence and the existing Library checks switch. No live evidence was created. Sign-in, test publications and the two signers were local fixtures.
