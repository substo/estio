# DearBuild 3.2k3 · Offline release operator rehearsal

**Keep Review, sharing and approval disconnected.** This is a test of the operator sequence. It grants no release or activation authority. The deployment and restore scripts have no admission hooks. This task inspected them as text only.

## Where a future integration must act

The references below use the reviewed base `30670b9d25f4057b3b72e591c225472f0487963c`. Keep the [canonical release controls](../release-workflow.md#release-procedure) and [publication contract](publication-admission.md).

| Boundary | Existing behavior and required integration |
| --- | --- |
| Ownership | [Deploy lines 95–141](../../deploy-local-build.sh#L95) check the guard checksum, live identity and candidate. The [lease client](../../scripts/deploy-lease-client.py#L120) verifies the canonical tip and local HEAD separately from the heartbeat. [Guard.hold](../../scripts/deploy-server-guard.py#L137) takes the deployment lock, checks the operation drain lock and verifies the expected manifest, link, build and configured port. It binds a token to the holder PID, start ticks and a 15-second heartbeat deadline. [Guard.op](../../scripts/deploy-server-guard.py#L183) supervises remote commands under the shared drain lock. Loss terminates the child group. Never bypass these checks or remove a lock. |
| First change | Under that lease, inhibit entry and stop incompatible writers. Insert closure after the initial input and previous handoff checks, before preparation. [Lines 404–471](../../deploy-local-build.sh#L404) can remove workers, delete an idle web process, replace the inactive directory and upload files. Waiting until the proxy switch is too late. Keep closure through [migration and readiness](../../deploy-local-build.sh#L566). On first adoption, keep entry disabled externally until the gate exists closed. |
| Cutover | [Lines 701–838](../../deploy-local-build.sh#L701) save the rollback config, stage processes, set the traffic flag, change the live link and install and reload Caddy. Keep closure through direct and proxied health checks. Neither check identifies the complete publication. |
| Publication | [Guard.publish](../../scripts/deploy-server-guard.py#L210) checks the predecessor revision, slot, build and fingerprint. History precedes atomic replacement of `current-release.json`. [Lines 876–890](../../deploy-local-build.sh#L876) then set the commit flag, write `.next/estio-published`, mark the old slot draining and schedule retirement. Verify the committed record and marker separately. A history file alone cannot authorize an opening. |
| Interruption | The [exit trap](../../deploy-local-build.sh#L712) restores the saved config, link and Studio worker after an uncommitted traffic change. The [failed soak path](../../deploy-local-build.sh#L838) also restores the upstream, link and worker and can restart the old web process. Keep entry closed across both paths. Inspect the actual manifest after interruption between publication and the shell commit flag. Never infer rollback from exit status. Preserve forward migrations. |
| Acceptance | [Post-cutover errors](../../deploy-local-build.sh#L1453) can follow successful publication. [Delayed retirement](../../scripts/web-slot.py#L149) requires both locks and rechecks the token and idle state. Release the deployment lease normally so retirement and the [two health samples](../release-workflow.md#worker-handoff-and-release-acceptance) can finish. Do not hold it waiting for retirement. Keep entry disabled on any incomplete handoff. A later opening requires an independently authorized, guarded operation with fresh ownership, closure and observations. No such operator command exists today. |

## Operator checklist for a future authorized integration

1. Confirm the approved release, predecessor, lease, backups and recovery evidence. Keep an independent entry stop in effect. Check all writers, including sharing, old processes and rollback versions.
2. Commit `review_admission.close_gate()` on the separate read-committed operator connection. Verify a successful closed sample from another connection. An error is insufficient. Drain remaining requests. Keep the challenge private. Recheck ownership after waits and before each mutation.
3. Keep the gate closed across file, link, routing, soak and publication changes. Verify both destinations and the loaded route. Check the serving slot, build, source fingerprint, exact UTC timestamp, revision, marker and absence of a drain signal. Compare with a fresh uncached request through the intended route. Reject any discrepancy.
4. For rollback or restore, reconcile later writes and preserve notes, filings, memberships, consents, decisions and private proofs. Purge only the two ephemeral tables under authorized maintenance. Verify both are empty. Require a compatible writer and a complete recovery audit.
5. Under verified ownership, use a fresh close challenge and a separate transaction for `open_gate(uuid,text)`. Confirm the committed generation independently before permitting a new Review. Never supply or reuse a generation. Reauthorize the person and require a new launch or pending approval preview.

**Stop on uncertainty.** A lost close reply gives no usable challenge. A lost open reply can leave PostgreSQL open. The database does not detect lease loss or stop unrelated writers. Maintain the independent entry stop. Drain the previous operation and obtain valid ownership before closing again. A new close supersedes the old challenge. Reconcile any uncertain publication against the actual files and route. Require new authorization for a different release, an unapproved repair, restore, purge or activation. Never repeat a decision to discover whether it committed. Reauthorize the original owner and recover only the exact receipt.

## Restore boundary

The [unified exporter](../../scripts/backup-unified-database.sh#L17) requests one unfiltered dump. Verify actual backup privileges, archive coverage and matching key retention separately. The [server restore](../../scripts/postgres/restore.sh#L76) and [isolated drill](../../scripts/drill-unified-restore.sh#L48) select only public and studio without ACLs. The server reapplies broad public DML and selected Studio grants. A migration ledger entry cannot prove that a private schema survived. Check public function execution too. An ACL-free restore can expose the restricted decision function to PUBLIC.

Keep the target isolated. Verify the migration ledger and absence of both private schemas. Recreate [closed admission](publication-admission.md) and then its [guidance reader](guidance-admission.md) under the reviewed owner. Never restore a populated gate. Audit defaults, effective privileges, role separation, row security, dependencies and triggers. Verify the [launch ledger and tickets](launch-reservation.md#storage-expiry-and-recovery) are empty after purge. Expiry alone leaves rows behind.

Restore `guidance_evidence` from the same snapshot as the histories. Check every original, issuance, claim, receipt and approved event with the retained [verification keys](guidance-evidence.md#isolation-and-recovery). Never reconstruct consent or sign an old record. Missing private rows, missing keys, mismatched snapshots or unreconciled writes keep entry closed. The gate alone cannot authenticate restored approval history.

## Reproduce locally

Stage the dedicated test files first. Use the existing Mac dependencies, Node and PostgreSQL 17 tools.

```zsh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 18 python3 tests/dearbuild-publication/run.py
git diff --check
git diff --cached --check
```

The [runner](../../tests/dearbuild-publication/run.py) archives the staged tree, creates an empty home and uses dummy URLs. It privately copies both Prisma packages. Only the current client is needed. It checks the sole generator and resolved inputs and outputs before validation and generation. It runs strict focused TypeScript and serial Node tests with a 90-second timeout and requires zero skips. Node fetch and TCP connections are blocked. Temporary archives, socket clusters and artifacts are disposable.

## What the rehearsal measures

- The [operator fixture](../../tests/dearbuild-publication/operator.fixture.ts) simulates exclusive ownership, revocation and operation drain in one process. It uses real operator and application logins in disposable PostgreSQL. The [web fixture](../../lib/build/serving-review-evidence.test.fixture.ts) runs the real local release reader against private files with a simulated process identity. It groups file publication into one test step. The interruption case changes the link and route separately before publication.
- Two HTTP responders listen on private Unix sockets. A file represents the configured port. An independent destination selects the responder. Each request carries a new random path and forbids caching. Each response must echo that path and forbid storage. The responder hashes its own dummy bytes. Its revision, build and exact publication time are synthetic. It has no access to the expected publication through the request. The operator reads the local identity before and after the request. PostgreSQL compares the submitted projections.
- The [cutover test](../../tests/dearbuild-publication/cutover.test.ts) uses the reserved launch, exchange and note services. The [restore test](../../tests/dearbuild-publication/restore.test.ts) uses the restricted approval and proof logins. Deferred triggers hold the note and decision at commit in separate runs. Each test observes PostgreSQL blocking the operator. Both file and route changes must fail during that wait.
- The restore uses a real custom dump of the disposable Build fixture. It keeps the old database under another name on that socket. It applies the schema filters and omits ACLs in a new database. It compares all selected durable and private rows with the source snapshot. It uses dummy restored launch and session rows and synthetic grants. It keeps verification keys in test memory. The fixture has no full migration ledger or production extensions.

**Limits.** The lease simulation has no SSH, heartbeat, PID checks, kernel locks or process termination. The fixture cannot make lease ownership atomic with a PostgreSQL commit. It does not simulate power failure, real replication, edge caching or a live traffic switch. It reuses exact synthetic timestamps to test the generation fence. A real publication obtains its timestamp after soak. The current [version endpoint](../../app/api/version/route.ts) returns only the build ID and check time. A trustworthy uncached route observation and protected generation handoff still need separate design and authorization.

Clerk, request context, capture and the rollout sequence are simulated. The combined test uses the sharing login and its release check. No live roles, keys, backup, proxy, app, browser or deployment participate. This exercise cannot prove what a user saw, test private key recovery or authorize an older writer. Keep the [serving and capture limits](serving-review-runtime.md#limits) in force.

## Local results

Staged code tree `30caaabb8dd4af423c8475a14bceed41e084571f` passed **68 tests with zero skips**, strict focused TypeScript and Git whitespace checks. Only this report followed. Node 26.6.0 and PostgreSQL 17.10 ran the tests. The private Prisma 6.19.2 client validated and generated with the existing required-field `SetNull` warning.

- Both deferred transactions committed before closure completed. The old note and approved decision survived loss of their replies. The wrong owner could not recover the decision. A renewed owner session recovered the original receipt.
- Lease loss prevented further mutation by the former owner. Loss inside the opening transaction rolled it back. A lost reply after commit left the gate open until another close. A superseded challenge failed.
- The successful sequence checked both slots, switched the link and route, took one simulated soak sample, published and marked the old slot draining. An interrupted switch, stale response, wrong port, wrong responder, changed bytes, wrong marker and one-microsecond mismatch all prevented admission.
- Returning to identical blue files required a new generation and Review. A still-live ticket could not authorize a save under a new generation. Aging session tickets by ten minutes prevented retry. Purging both ephemeral tables preserved the notes.
- The filtered restore retained both ephemeral tables and approved history. It lost both private schemas and exposed the restricted public function through default execution rights. The operator refused reopening with restored tickets or missing private evidence. After repair and same-archive recovery, a stale confirmation failed. The original owner recovered the same receipt on green and blue. Both tests finished closed.

The runner includes the existing publication, serving, reserved note, launch and guidance owner suites. The standalone release evidence suite requires executing guard code. It is outside this static inspection. No migration compatibility drill, full build or deployment ran.

## Combined verification with proposal sharing

The rehearsal from `ef35ef41` and the [submission path](guidance-entry.md) from `89c97eae` first ran together on `49a36054`. The two fixtures both installed the admission schema. The restore test stopped before it could exercise recovery.

At `a9238bd2`, the rehearsal closes the gate that the sharing fixture already created. It installs a new gate only on the filtered restore target. The sharing and approval logins compare the same publication against local serving files. A restore without ACLs gave the test serving role execution rights on `guidance_evidence.sample_share()`. The test revoked these rights and gave the sharing login access to the sample. It checked the closed state before reopening and compared the two readers on green and blue.

All 68 tests passed with zero skips on tree `a33b58b2`. Strict focused TypeScript and Git whitespace checks passed. The test restored only the permissions needed to verify the sharing sample. It did not enable new submissions on the restored database. No live permissions or deployment scripts changed.
