# Private owner proposal entry

The web process can now supply the [sharing and decision handlers](../../lib/build/review-guidance-runtime.ts) with three separate database clients. Both endpoints stay closed by default. This change contains no live role, credential, migration, deployment or membership change.

## Operator requirements

The normal workspace and the [pilot exception](reported-runtime.md) have different entry permissions. Enabling owner memory in the full workspace affects existing administrator actions. Never change that switch just to try proposals.

1. Rehearse on an isolated restore. Review [the admission requirements](../2026-12-20-dearbuild/guidance-entry.md). Preserve the publication lock through switches and rollback. Provision the restricted logins and row policies separately.
2. Review [the optional SQL](../../scripts/build/guidance-access.sql) as the non-login table owner. It adds three functions in one transaction. It grants no privileges. Only the restricted review login needs execute permission on these three functions. The normal application, sharing and proof logins must have no access to them.
3. Require a direct PostgreSQL connection. All three pools use the server database host and database name. They replace the login and password. Provision separate 32-byte random passwords as lowercase hexadecimal for estio_guidance_share, estio_guidance_review and estio_guidance_proof. Store them in the private runtime secret DEARBUILD_GUIDANCE_KEYS under share, review and proof. Include an independent preview secret in the same format. Provide originals and proofs as separate signing rings. Each ring contains active and verifyOnly. The active key and each verification key have a distinct id and a 32-byte lowercase hex value under hex. Keep old verification keys for historical evidence. Never copy secrets to a public variable, ticket, fixture or build log.
4. Only after a separate rollout decision, the additional server gate is DEARBUILD_GUIDANCE_ENABLED=1. Both modes require the production review environment. Normal mode requires DEARBUILD_OWNER_MEMORY_ENABLED=1. The pilot requires history, filing and owner guidance authorization instead. A mismatched database role, stale artifact, closed admission or changed key configuration prevents use. Rotate keys on drained processes. Disable the gate and replace the web processes to roll back. Preserve the journal and keys.
5. The capability in the page is a display hint. The private POST checks the signed-in original owner and session again. A new submission needs separate confirmation. Accepting a decision requires another explicit confirmation.

## Rehearsal

The application route test installs the helper SQL under an isolated owner. It checks refusal before grants, wrong keys, stale release, lookup mode, revocation and individual receipts. The sharing and decision operations then use the real route exports. The fresh-process fixture requires NODE_ENV=test.

```sh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 lib/build/review-guidance-{http,owner}.db.test.ts
```

All 32 cases passed with no skips. Sign-in, file publication and production traffic were simulated. No live permissions were verified.
