# Library behavior checks for Ask AI

This candidate can attach one dated import check to the approved decision and feedback in an owner chat. It does not import a video, issue a decision, authorize a check or change the Playbook. No production evidence has been issued.

## Evidence contract

- Use two independent Ed25519 signers. The owner maps an approved decision to each criterion. A test operator records a separately authorized measurement. Keep both private keys away from the application. Neither signer can supply the other statement.
- An operator selects the public verification keys in DEARBUILD_CRITERIA_PUBLIC_KEY and DEARBUILD_TEST_PUBLIC_KEY. Each value is canonical base64url of the DER SubjectPublicKeyInfo. Use DEARBUILD_LIBRARY_CHECKS_ENABLED=1 only in a verified environment.
- Write the selected bundle to /home/martin/.deploy-state/dearbuild-checks/estio.json or substo.json. Use an atomic replacement, a private directory and a regular read-only file. Keep the application account unable to modify that directory. Archive prior observations outside this read path.
- Follow the [strict field order](../../lib/build/library-proof.ts) and [executable fixture](../../lib/build/library-check.db.test.ts). Each signature covers its own compact UTF-8 JSON statement. Encode signatures as base64url without padding. Use no extra whitespace or newline. The bundle limit is 8 KiB.
- Bind criteria to the exact approved text digest, subject revision, decision, source feedback, project and edition. Use unspecified when the decision does not specify a rule. Never derive owner approval from observed behavior.
- Record the initial import, a second request for the same URL and a repeat of that request key. Use isolated data and check exact source identities, counts, unchanged human notes and retry rows. Exclude customer content, links, screenshots, secrets and personal information. A check on one edition says nothing about another.
- Require the complete publication identity, including slot and publication time. Check freshness within 24 hours. Select the same feature and one current approved decision with the same feedback. Missing evidence leaves behavior unknown.
- A signed statement identifies its issuer. The issuer must independently check the test and serving environment. A file alone cannot prove execution. The measured result applies at the stated time. Do not equate it with continuous behavior.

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
