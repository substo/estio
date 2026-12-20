# DearBuild Review · Durable Library launch reservations

**Disconnected server candidate. Keep Review disabled.** Base `1897d7f3b3e794a525d48cfcc30c821c78dc5979`. The [authority service](../../lib/build/review-authority.ts) has no application caller for these operations. The application POST retains null evidence. The [browser experiment](review-accessible-launch.md) still uses its own synthetic store. No HTTP or middleware registration, UI, browser change, deployment fence, key provisioning or activation is included.

## Service handoff

Preserve the [workspace, Library and session gates](../2026-12-19-dearbuild/review-authority.md). Use one original request per operation. Pass only trusted server dependencies. Never choose a different protocol after a denial. The old GET reader still requires its original exact evidence.

| Operation | Input and committed result |
| --- | --- |
| `beginLibraryReviewLaunch(request, deps)` | Require action `begin` from DearBuild and exactly `library-v1:<C>`. Reserve C once. Return no credential. |
| `cancelLibraryReviewLaunch(request, deps)` | Require action `cancel` and the same wire format. Cancel the matching reservation or pending delivery. An absent C creates a cancellation record before Begin. A committed Collect wins over a later Cancel. |
| `renderLibraryReviewLaunch(page, deps)` | Require the initial unfiltered Library saved-source POST, actual Studio result and exact form `reserved=<C>\r\n`. Only this separate admission accepts absent Sec-Fetch-User. Reject a conflicting value. Consume C and insert the document ticket in one transaction. Return only public D or null. |
| `collectLibraryReviewLaunch(request, deps)` | Require action `collect` from Library and exactly `<D>:<S>`. Match the commitment and D on one pending row. Lock the original document ticket. Commit the transition before releasing the private one-use delivery. Call `.take()` once. |
| `exchangeReservedLibraryReviewDocument(request, reference, read)` | Use the [existing document Issue proof and Exchange request](../2026-12-19-dearbuild/review-document-http.md). The shared Exchange transaction consumes both grants and creates one session. It requires the same publication and generation. The original Exchange cannot redeem a reserved reference. |

Use 32 random bytes for S and 16 for D. Encode both as lowercase hex. C is the lowercase hex SHA-256 digest of UTF-8 `library-v1:` followed by the encoded S. Only the matched receiver gets S over the verified port. Treat C and D as public. A copied ID, session cookie or commitment alone cannot collect. Keep proofs, keys, references, headers, bodies and cookies out of logs, traces and caches. Return only private, no-store responses in any future transport. Discard delayed results. Start fresh after an uncertain reply.

### Evidence and keys

The [reader contract](../../lib/build/review-launch-evidence.ts) receives a frozen server scope. Supply a request-local, read-only closure over verified original ingress and serving state. Return null on doubt. Never read evidence from caller claims. Verify the raw target, method, action, original form, current routing, open generation and immutable rendering artifact independently. Preserve the exact UTC publication string through microseconds. Use a fresh 16-byte lowercase hex generation for each opening. Never reuse a generation after a switch or rollback.

When the service supplies a transaction, acquire the shared admission lock with that transaction. Hold it through commit. Never retain the transaction or make network calls inside it. The tests use synthetic samples and a fixture row lock. A real [deployment fence](review-delivery-path.md#provenance-and-deployment-before-writes) remains necessary. Repeated samples alone can miss changes that revert between reads.

Supply a dedicated random 32-byte secret as a Node KeyObject. All participating server processes need the same protected key. No default, setting or production key exists. HMAC separates the commitment binding from reference derivation. The binding uses the existing ticket identity, including Clerk session, actor, pilot, membership version, selected Location, Studio access, environment, edition, origin and database identity. It includes the exact publication and generation. A fresh process with that key can reconstruct the reference from the matching binding and D. Neither table stores S, the reference, the key, raw identity or publication. Protect both tables and the key separately. Rotation invalidates outstanding collection. Drain and purge before rotation.

The original Check can verify the session ticket. It cannot certify generation or visibility. The reserved opening digest also binds generation. The publication-only note reader rejects it. Keep note admission closed until a separately reviewed reader verifies generation, the actual live view and the original opening at every required check. Clerk request snapshots and trusted same-origin code retain the [documented limits](review-delivery-path.md).

## Storage, expiry and recovery

The [additive migration](../../prisma/migrations/20261220010000_dearbuild_review_launch/migration.sql) adds one ledger. Existing immutable tickets cannot represent pre-cancellation, pending IDs and replay retention independently of grant redemption. No existing row changes. The table is specific to `library-v1`. Its primary key covers project and C across all sessions. The render ID is unique within the project.

The [storage operations](../../lib/build/review-launch-storage.ts) serialize Begin, Cancel and render quota checks with a transaction advisory lock for this single pilot. Collect and Cancel compete on the exact row. A transaction failure restores both ledger and ticket state. A lost reply leaves committed state in place. A cancelled pending delivery leaves an undisclosed ticket to expire.

- PostgreSQL wall time starts the four-second reservation and 30-second delivery windows. Exclude the upper bound. Recheck after waits and before disclosure. The ticket also has its own 30-second deadline.
- Cap the pilot at 128 ledger rows, including spent and cancelled entries, and 32 live pending deliveries. Each new admission can remove up to 32 unlocked records at least ten minutes old. This is a ten-minute replay window. Never reuse a seed. Idle rows can remain until another admission or authorized maintenance. Bound request time and rate at ingress before opening the pilot.
- PostgreSQL restart preserves the ledger. The existing database identity binding invalidates outstanding tickets and active scope matches after restart. A restored database can contain spent entries from an earlier snapshot. An in-place data rewind can retain database identity.
- Before any rollout, check the migration ledger, backup, lock timing, privileges and previous client. Restrict ledger writes to the required operations and columns. Keep ticket updates unavailable. No runtime grants are added.
- For rollback, disable entry and drain requests. Keep the additive schema. Before reopening any isolated restore or rollback target, discard both ephemeral tables under authorized maintenance. Verify zero rows in both. Preserve notes and memberships. Follow [ticket recovery](../2026-12-19-dearbuild/review-grant.md#binding-and-recovery).

## Local verification

Use the [guarded private archive](../2026-12-19-dearbuild/combined-checks.md) with the staged Git tree or committed candidate. Run the entire scratch script through the local typecheck gate after checking its status. Copy both Prisma packages privately. Extract the base schema above as `pre-launch.prisma` with output `./pre-launch-client`. Include this schema in the guarded generation loop and this output in each link check. Keep EXIT cleanup. After the legacy client export, run these checks inside the archive.

```zsh
export DEARBUILD_TEST_PRE_LAUNCH_CLIENT="$(pwd -P)/pre-launch-client"
echo '{"extends":"./tsconfig.json","include":["lib/build/review-*.ts","lib/build/test-postgres.ts","lib/auth/dearbuild-review-http.ts","app/api/build/review/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
node scripts/test-dearbuild-project-migration.cjs --prepared-clients
node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-launch.db,review-document-binding.db,review-grant.db,review-authority.db,review-host-gate.db,review-endpoint.db,review-page-entry.db,review-note-transaction.db,review-note-storage.db,access,operator-recheck.db,project-access.db}.test.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy,active-location-policy,host-brand,request-origin-policy,tenant-context,estio-public-site-policy}.test.ts \
  lib/studio/{route-context,access-policy}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
```

The [reservation tests](../../lib/build/review-launch.db.test.ts) use simulated Clerk, Next and deployment evidence with disposable socket-only PostgreSQL. They cover contention, cancellation order, crossed attempts, authority changes, one-microsecond republication, generation changes, private delivery, expiry, lost replies, rollback, capacity, bounded cleanup, database restart and custom restore. The fixture uses document Issue, the shared Exchange transaction and Check. Existing endpoint tests include intercepted offline Chrome traffic. No signed-in browser or proxy exercised the new protocol.

The [migration drill](../../scripts/test-dearbuild-project-migration.cjs) covers empty, populated, repeated and restored Build fixtures, forced failure, schema comparison and previous-client ticket operations before and after restore. The restricted prior role cannot read reservations. This excludes the full migration history, production privileges, a full build, shared databases, live services and deployment.

**193 tests passed with zero skips.** Focused strict TypeScript, migration checks and Git whitespace checks passed. The run used Node 26.6.0, Prisma 6.19.2 and PostgreSQL 17.10. All three client generations ran inside the guarded temporary archive.

## Verification with the feature index

The local candidate at `61de551d` includes the reservation service from `c3139d96` and the [feature index](feature-comments.md). All 221 tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed.

Run the local verification above with five private clients. Include the original legacy schema, the pre-association schema from `27174f29`, the pre-inbox schema from `070dc1f5`, the pre-launch schema from `1897d7f3` and the candidate. Validate all generator names and output paths before generation. Add the feature index, owner routing status and inbox database tests. The intercepted Chrome tests used GPU acceleration disabled in the private copy.

The migration drill preserved the empty, populated, repeated and restored fixtures. The pre-launch client could still use tickets before and after restore without access to reservations. All five schemas retained the existing unrelated `SetNull` warning.

The restart case used a private PostgreSQL server. Begin rejected both the spent and canceled commitments after restart. Restoring an earlier pending row did not permit a second collection in this drill. A backup can still predate other requests. Keep the purge procedure above. The browser prototype and database service remain separate. The task checkout stays registered and unpublished for integration. It had no application build output.
