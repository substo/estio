# Private owner proposal entry

The web process can now supply the [sharing and decision handlers](../../lib/build/review-guidance-runtime.ts) with three separate database clients. Both endpoints stay closed by default. This change contains no live role, credential, migration, deployment or membership change.

## Operator requirements

The normal workspace and the [pilot exception](reported-runtime.md) have different entry permissions. Enabling owner memory in the full workspace affects existing administrator actions. Never change that switch just to try proposals.

1. Rehearse on an isolated restore. Review [the admission requirements](../2026-12-20-dearbuild/guidance-entry.md). Preserve the publication lock through switches and rollback. Provision the restricted logins and row policies separately.
2. Review [the optional SQL](../../scripts/build/guidance-access.sql) as the non-login table owner. It adds three functions in one transaction. It grants no privileges. Only the restricted review login needs execute permission on these three functions. The normal application, sharing and proof logins must have no access to them.
3. Require a direct PostgreSQL connection. All three pools use the server database host and database name. They replace the login and password. Provision separate 32-byte random passwords as lowercase hexadecimal for estio_guidance_share, estio_guidance_review and estio_guidance_proof. Store them in the private runtime secret DEARBUILD_GUIDANCE_KEYS under share, review and proof. Include an independent preview secret in the same format. Provide originals and proofs as separate signing rings. Each ring contains active and verifyOnly. The active key and each verification key have a distinct id and a 32-byte lowercase hex value under hex. Keep old verification keys for historical evidence. Never copy secrets to a public variable, ticket, fixture or build log.
4. Only after a separate rollout decision, the additional server gate is DEARBUILD_GUIDANCE_ENABLED=1. Both modes require the production review environment. Normal mode requires DEARBUILD_OWNER_MEMORY_ENABLED=1. The pilot requires history, filing and owner guidance authorization instead. A mismatched database role, stale artifact, closed admission or changed key configuration prevents use. Rotate keys on drained processes. Disable the gate and replace the web processes to roll back. Preserve the journal and keys.
5. The capability in the page is a display hint. The private POST checks the signed-in original owner and session again. A new submission needs separate confirmation. Accepting a decision requires another explicit confirmation.

## Row locks for sharing

The local candidate needs the [sharing lock functions](../../scripts/build/guidance-share-locks.sql) in addition to the three approval functions. Keep the routes disabled during installation. The existing migration creates `guidance_evidence.sample_share()`. Its non-login owner must install the optional functions. The script runs in one transaction. It removes default execute permissions. It creates no login and grants no access.

After separate authorization, grant only `estio_guidance_share` permission to execute these three functions. Exclude grant options. Keep the approval, proof and regular application logins separate.

| Function in guidance_evidence | Purpose |
| --- | --- |
| `share_lock_project()` | Hold the Estio project through the filing and graph checks. |
| `share_lock_feature(text,integer)` | Lock the exact Estio or shared feature revision before appending the pair. |
| `share_lock_owner(text,text)` | Lock the administrator, owner membership, origin and edition before commit. |

Each function returns one integer on a match. The application reads the records with its own restricted login. It checks user identity, membership versions and the release again. The functions cannot append feedback, approve a proposal or open admission.

Do not grant direct writes to User, BuildProject, BuildProjectMember, BuildOrigin, BuildEdition or BuildNode. A column-level update grant also disables sharing. The sharing login still needs its separate read, submission and evidence permissions. These functions do not supply them.

After a restore, keep the gate closed. Verify function ownership and remove any default grants before checking the intended permissions. A release observation alone cannot restore access. To withdraw sharing, disable the route, drain requests and revoke the three execute grants. Preserve the journal and prior evidence.

### Restricted login checks · 23 December 2026

Removing the six test-only update columns reproduced seven failures on `1935ed353`. After the change, all 199 focused checks passed. A repeat of 52 of those checks also verified the exact feature lock. A competing transaction could lock an unrelated page while the selected feature stayed locked.

All 68 publication and restore checks passed. A filtered restore can restore default function permissions. The rehearsal removed these before testing access. The restricted login failed until the operator restored the three specific permissions. The normal application still could not take the project lock through these functions.

All six `--reported-guidance` checks passed on a fresh run through both local Next.js slots. The first run stalled while Chrome created the second browser context. We stopped that isolated browser. The tests used simulated sign-in, a local TLS port and disposable PostgreSQL. They did not verify production grants or traffic.

## Rehearsal

The application route test installs the helper SQL under an isolated owner. It checks refusal before grants, wrong keys, stale release, lookup mode, revocation and individual receipts. The sharing and decision operations then use the real route exports. The fresh-process fixture requires NODE_ENV=test.

```sh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 lib/build/review-guidance-{http,owner}.db.test.ts
```

All 32 cases passed with no skips. Sign-in, file publication and production traffic were simulated. No live permissions were verified.
