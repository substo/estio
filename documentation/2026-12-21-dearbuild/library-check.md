# Library behavior checks for Ask AI

This candidate can attach one dated import check to the approved decision and feedback in an owner chat. It does not import a video, issue a decision, authorize a check or change the Playbook. No production evidence has been issued.

## Evidence contract

- Use two independent Ed25519 signers. The owner maps an approved decision to each criterion. A test operator records a separately authorized measurement. Keep both private keys away from the application. Neither signer can supply the other statement.
- An operator selects the public verification keys in DEARBUILD_CRITERIA_PUBLIC_KEY and DEARBUILD_TEST_PUBLIC_KEY. Each value is canonical base64url of the DER SubjectPublicKeyInfo. Use DEARBUILD_LIBRARY_CHECKS_ENABLED=1 only in a verified environment.
- Write the selected bundle to /home/martin/.deploy-state/dearbuild-checks/estio.json or substo.json. Use an atomic replacement, a private directory and a regular read-only file. Keep the application account unable to modify that directory. Archive prior observations outside this read path.
- Follow the [strict field order](../../lib/build/library-check.ts) and [executable fixture](../../lib/build/library-check.db.test.ts). Each signature covers its own compact UTF-8 JSON statement. Encode signatures as base64url without padding. Use no extra whitespace or newline. The bundle limit is 8 KiB.
- Bind criteria to the exact approved text digest, subject revision, decision, source feedback, project and edition. Use unspecified when the decision does not specify a rule. Never derive owner approval from observed behavior.
- Record the initial import, a second request for the same URL and a repeat of that request key. Use isolated data and check exact source identities, counts, unchanged human notes and retry rows. Exclude customer content, links, screenshots, secrets and personal information. A check on one edition says nothing about another.
- Require the complete publication identity, including slot and publication time. Check freshness within 24 hours. Select the same feature and one current approved decision with the same feedback. Missing evidence leaves behavior unknown.
- A signed statement identifies its issuer. The issuer must independently check the test and serving environment. A file alone cannot prove execution. The measured result applies at the stated time. Do not equate it with continuous behavior.

## Failure and recovery

A difference sends even an autonomous plan to the owner for review. Automatic push stays off. A changed or removed check invalidates a plan that depends on it. Earlier answers keep their dated sample. Remove the active file or withdraw the verification key to stop new use. Test a new issuance after key rotation. Do not replay an old observation after rollback.

The private PostgreSQL rehearsal signs both statements with temporary keys. It tests tampering, expiry, edition isolation, rollback, exact pairing, duplicate submission, owner review and withdrawal. No Studio or T3 operation runs.
